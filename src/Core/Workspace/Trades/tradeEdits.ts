import { venueStatementMatches, venueTransferChoices } from './venueTransferMatching';
import { isBtcCredit } from './tradeKinds';
import { isTradeDate } from '../Annotations/fiat';
import { germanDate } from './lots';
import { counterpartyReference } from '../annotationReferences';
import { saveCounterparty } from '../Counterparties/counterparties';
import { assignOwnAccountTransaction } from '../Counterparties/ownAccounts';
import { counterpartyClass, setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { setProvenanceClass, type ProvenanceClass } from '../Provenance/provenanceTags';
import type { Workspace } from '../workspace';
import {
  MAX_PAYMENT_ACCOUNTS,
  MAX_VENUE_ACCOUNTS,
  isTransactionTrade,
  hasSourcedEurValue,
  sameTrade,
  withCurrentEurSource,
  withTradeRecords,
  type FiatAmountSource,
  type CostBasisMethod,
  type PaymentAccount,
  type Trade,
  type TradeRecords,
} from './tradeRecords';
import { bankMatchedTradeIds, withRestoredBankMatch, withoutLinkedSource } from './taxSources';

/**
 * Edits of the trade records. Each is one undoable update of the workspace document; the
 * caller passes the returned workspace to the session's `edit`.
 */
type WithTrades = Pick<Workspace, 'trades'>;

const recordsOf = (workspace: WithTrades): TradeRecords => workspace.trades ?? { entries: [] };

/** Drop fields that are `undefined` so a saved trade never carries empty keys. */
function compact(trade: Trade): Trade {
  return Object.fromEntries(
    Object.entries(trade).filter(([, value]) => value !== undefined && value !== ''),
  ) as unknown as Trade;
}

/** Add a trade or replace the one with the same ID. Validates the whole record set. */
export function saveTrade<T extends WithTrades>(workspace: T, trade: Trade): T {
  return saveTradeAs(workspace, trade);
}

/** `saveTrade`, keeping the EUR value's source while it describes `effective`, the trade as
 * the user saw it, instead of the stored record. */
function saveTradeAs<T extends WithTrades>(workspace: T, trade: Trade, effective?: Trade): T {
  const records = recordsOf(workspace);
  const index = records.entries.findIndex((entry) => entry.id === trade.id);
  const previous = records.entries[index];
  const next = withCurrentEurSource(effective ?? previous, compact(trade));
  if (
    previous?.pairedTransferId &&
    (previous.accountId !== next.accountId ||
      previous.sats !== next.sats ||
      previous.address !== next.address ||
      previous.source !== next.source ||
      previous.occurredAt !== next.occurredAt ||
      previous.externalRef !== next.externalRef ||
      previous.reportedTxid !== next.reportedTxid ||
      previous.feeCurrency !== next.feeCurrency ||
      previous.feeAmount !== next.feeAmount)
  )
    throw new Error('Unlink the venue transfer before changing its booking details.');
  if (index >= 0 && sameTrade(records.entries[index], next)) return workspace;
  const entries =
    index >= 0
      ? records.entries.map((entry, position) => (position === index ? next : entry))
      : [...records.entries, next];
  return withTradeRecords(workspace, { ...records, entries });
}

export function pairVenueTransfers<
  T extends WithTrades & Pick<Workspace, 'network' | 'wallets' | 'annotations'>,
>(workspace: T, first: string, second: string): T {
  const records = recordsOf(workspace);
  const a = records.entries.find((trade) => trade.id === first);
  const b = records.entries.find((trade) => trade.id === second);
  if (!a || !b || !venueTransferChoices(workspace, a).some((choice) => choice.entry.id === b.id))
    throw new Error('Choose an available matching transfer on another venue account.');
  return withTradeRecords(workspace, {
    ...records,
    entries: records.entries.map((trade) =>
      trade === a
        ? { ...trade, pairedTransferId: b.id }
        : trade === b
          ? { ...trade, pairedTransferId: a.id }
          : trade,
    ),
  });
}

function withoutTransferPair(trade: Trade): Trade {
  const { pairedTransferId: _removed, ...rest } = trade;
  return rest;
}

export function unpairVenueTransfer<
  T extends WithTrades & Pick<Workspace, 'network' | 'wallets' | 'annotations'>,
>(workspace: T, id: string): T {
  const records = recordsOf(workspace);
  const otherId = records.entries.find((trade) => trade.id === id)?.pairedTransferId;
  if (!otherId) return workspace;
  const entries = records.entries.map((trade) =>
    trade.id === id || trade.id === otherId ? withoutTransferPair(trade) : trade,
  );
  const { automatic } = venueStatementMatches({ ...workspace, trades: { ...records, entries } });
  return withTradeRecords(workspace, {
    ...records,
    entries: automatic.has(id)
      ? entries.map((trade) =>
          trade.id === id ? { ...trade, skipAutomaticTransfer: true } : trade,
        )
      : entries,
  });
}

/** Record whether a withdrawal was sent to someone else (true) or stayed the user's (false).
 * For tax a withdrawal sent to someone else is a disposal at the market price. Either answer
 * wins over a decision about its address. */
export function setSentToSomeoneElse<T extends WithTrades>(
  workspace: T,
  tradeId: string,
  sent: boolean,
): T {
  const records = recordsOf(workspace);
  const trade = records.entries.find((entry) => entry.id === tradeId);
  if (trade?.kind !== 'withdrawal') throw new Error('Choose a withdrawal.');
  if (trade.sentToSomeoneElse === sent) return workspace;
  const next: Trade = { ...trade, sentToSomeoneElse: sent };
  return withTradeRecords(workspace, {
    ...records,
    entries: records.entries.map((entry) => (entry === trade ? next : entry)),
  });
}

/** The user's answer to a missing EUR value: the market price of the day or an entered amount. */
export interface EurValueAnswer {
  tradeId: string;
  /** EUR excluding fees; for a BTC credit, the acquisition basis of the gross credit. */
  eur: number;
  source: FiatAmountSource;
  /** The BTC the answer values (`EurValueQuestion.sats`). For a BTC credit it is stored with
   * the basis, so the question returns when the gross receipt changes. */
  sats?: number;
}

/**
 * Store answers to missing EUR values as one undoable edit. The value is frozen on the trade
 * (`fiatAmount` in EUR, or `creditBasisEur` on a BTC credit with the gross sats it covers)
 * with its source, so a later change of the price series does not change the tax record. A
 * trade that has a EUR value by now keeps it, unless it is a credit basis answered for
 * another gross amount than the answer's.
 */
export function answerEurValues<T extends WithTrades>(
  workspace: T,
  answers: readonly EurValueAnswer[],
): T {
  const records = recordsOf(workspace);
  const byId = new Map(answers.map((answer) => [answer.tradeId, answer]));
  let changed = false;
  const entries = records.entries.map((trade) => {
    const answer = byId.get(trade.id);
    if (!answer) return trade;
    const credit = isBtcCredit(trade.kind);
    // An amount in another currency stays on the trade; its EUR value is stored beside it.
    const foreign = trade.fiatAmount !== undefined && (trade.fiatCurrency ?? 'EUR') !== 'EUR';
    const stale =
      credit &&
      trade.creditBasisSats !== undefined &&
      answer.sats !== undefined &&
      trade.creditBasisSats !== answer.sats;
    if (credit ? trade.creditBasisEur !== undefined && !stale : hasSourcedEurValue(trade))
      return trade;
    if (!credit && trade.kind !== undefined && trade.kind !== 'buy' && trade.kind !== 'sell')
      throw new Error('Choose a buy, sale or BTC credit.');
    changed = true;
    const eur = Math.round(answer.eur * 100) / 100;
    const { creditBasisSats: _covered, ...rest } = trade;
    const next: Trade = credit
      ? {
          ...rest,
          creditBasisEur: eur,
          fiatAmountSource: answer.source,
          ...(answer.sats !== undefined && { creditBasisSats: answer.sats }),
        }
      : foreign
        ? { ...trade, eurValue: eur, fiatAmountSource: answer.source }
        : { ...trade, fiatAmount: eur, fiatCurrency: 'EUR', fiatAmountSource: answer.source };
    if (!hasSourcedEurValue(next)) throw new Error('Enter an amount in EUR.');
    return next;
  });
  return changed ? withTradeRecords(workspace, { ...records, entries }) : workspace;
}

/** Accept purchase cost 0, within one year, for `sats` BTC a disposal sold beyond the
 * recorded purchases (`UncoveredSale.sats`). The acceptance covers that quantity only: when the
 * disposal later needs more, the question returns. One undoable edit. */
export function acknowledgeUncoveredSale<T extends WithTrades>(
  workspace: T,
  tradeId: string,
  sats: number,
): T {
  const records = recordsOf(workspace);
  const trade = records.entries.find((entry) => entry.id === tradeId);
  if (!trade) throw new Error('Choose a sale.');
  if (!Number.isSafeInteger(sats) || sats <= 0) throw new Error('Choose a sale.');
  if (trade.uncoveredAcknowledged && trade.uncoveredAcknowledgedSats === sats) return workspace;
  return withTradeRecords(workspace, {
    ...records,
    entries: records.entries.map((entry) =>
      entry === trade
        ? { ...entry, uncoveredAcknowledged: true, uncoveredAcknowledgedSats: sats }
        : entry,
    ),
  });
}

/** A purchase the user enters for BTC a sale needed beyond the recorded purchases. */
export interface CoveringPurchase {
  id: string;
  /** The sale it covers and that sale's date. */
  saleId: string;
  saleAt: string;
  /** `YYYY-MM-DD`, on or before the sale's German day. */
  occurredAt: string;
  sats: number;
  /** Total EUR cost of these BTC. */
  eur: number;
  note?: string;
}

/**
 * Add the purchase as a manual buy (`source: 'manual'`, no link needed). It enters the FIFO
 * pool like any buy, so its date sets the holding period. One undoable edit.
 */
export function enterCoveringPurchase<T extends WithTrades>(
  workspace: T,
  purchase: CoveringPurchase,
): T {
  const records = recordsOf(workspace);
  if (!records.entries.some((entry) => entry.id === purchase.saleId))
    throw new Error('Choose a sale.');
  if (!isTradeDate(purchase.occurredAt)) throw new Error('Enter the purchase date.');
  if (purchase.occurredAt > germanDate(purchase.saleAt))
    throw new Error('The purchase must be on or before the sale date.');
  return saveTrade(workspace, {
    id: purchase.id,
    kind: 'buy',
    occurredAt: purchase.occurredAt,
    sats: purchase.sats,
    fiatAmount: purchase.eur,
    fiatCurrency: 'EUR',
    source: 'manual',
    coversSaleId: purchase.saleId,
    ...(purchase.note && { note: purchase.note }),
  });
}

export function removeTrade<T extends WithTrades>(workspace: T, tradeId: string): T {
  const records = recordsOf(workspace);
  const entries = records.entries
    .filter((entry) => entry.id !== tradeId)
    .map((entry) => (entry.pairedTransferId === tradeId ? withoutTransferPair(entry) : entry));
  return entries.length === records.entries.length
    ? workspace
    : withTradeRecords(workspace, { ...records, entries });
}

/**
 * Link a trade to an on-chain transaction the user confirmed. A withdrawal from a venue
 * account also names the account as the sender of the inflow, and a deposit names it as the
 * recipient of the payment, so provenance pools the movement through the account's
 * own-account counterparty exactly as a sender or recipient chosen in the worklists would.
 */
export function linkTradeToTransaction(
  workspace: Workspace,
  tradeId: string,
  txid: string,
): Workspace {
  const trade = recordsOf(workspace).entries.find((entry) => entry.id === tradeId);
  if (!trade) throw new Error('That trade is no longer part of this workspace.');
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error('Choose a transaction to link.');
  // `txid` names a Bitcoin transaction; a Liquid one is recorded only through `liquidTxid`.
  if (workspace.chainData.liquid?.transactions[txid] && !workspace.chainData.transactions[txid])
    throw new Error('That is a Liquid transaction, not a Bitcoin one.');
  // A trade matched to an outside payment counts for tax again once linked (decision T1).
  const linked = withRestoredBankMatch(
    { ...trade, txid },
    bankMatchedTradeIds(recordsOf(workspace)),
  );
  if (
    isTransactionTrade(linked) &&
    recordsOf(workspace).entries.some(
      (entry) => entry.id !== tradeId && entry.txid === txid && isTransactionTrade(entry),
    )
  )
    throw new Error('That transaction already has a purchase or sale.');
  let next = saveTrade(workspace, linked);
  const account = trade.accountId
    ? workspace.trades?.venueAccounts?.find((entry) => entry.id === trade.accountId)
    : undefined;
  const direction =
    trade.kind === 'withdrawal' ? 'received' : trade.kind === 'deposit' ? 'sent' : undefined;
  if (
    account &&
    direction &&
    workspace.counterparties?.definitions.some((party) => party.id === account.counterpartyId)
  )
    next = assignOwnAccountTransaction(next, account.counterpartyId, txid, direction);
  return next;
}

/**
 * Remove a trade's transaction link. Values the trade took from the transaction (its kind,
 * BTC amount and date) are kept on the trade, so nothing it showed is lost. A source that
 * counts only with the link (`isLinkedTaxSource`: a matched outside payment, a trade counted
 * with one click, a confirmed suggestion) goes with it: the trade is entered by hand again.
 */
export function unlinkTrade<T extends WithTrades>(
  workspace: T,
  tradeId: string,
  derived: Pick<Trade, 'kind' | 'sats' | 'occurredAt'> = {},
): T {
  const trade = recordsOf(workspace).entries.find((entry) => entry.id === tradeId);
  if (!trade?.txid) return workspace;
  const { txid: _removed, ...rest } = trade;
  const kept = {
    kind: trade.kind ?? derived.kind ?? 'buy',
    sats: trade.sats ?? derived.sats,
    occurredAt: trade.occurredAt ?? derived.occurredAt,
  };
  // The kept values are those the EUR value was confirmed for, so it stays with its source.
  return saveTradeAs(
    workspace,
    withoutLinkedSource({ ...rest, ...kept }),
    compact({ ...trade, ...kept }),
  );
}

/**
 * Trades after the transactions `removed` reports leave the workspace. A transaction's fiat
 * record (a trade with no kind of its own) goes with it, as before trades existed; any other
 * trade stays and loses its link, so the ledger asks for it again, and a source that counts
 * only with the link (`isLinkedTaxSource`), so it leaves the tax pool until linked again.
 */
export function tradesAfterTransactionRemoval(
  workspace: WithTrades,
  removed: (txid: string) => boolean,
): WithTrades {
  const records = workspace.trades;
  if (!records?.entries.some((trade) => trade.txid && removed(trade.txid))) return {};
  const entries = records.entries.flatMap((trade) => {
    if (!trade.txid || !removed(trade.txid)) return [trade];
    if (trade.kind === undefined) return [];
    const { txid: _removed, ...rest } = trade;
    return [withoutLinkedSource(rest)];
  });
  return { trades: withTradeRecords({ trades: records }, { ...records, entries }).trades };
}

/**
 * Open a venue account. With `counterpartyId` the account belongs to that counterparty, which
 * becomes an own account; otherwise a new own-account counterparty is created with `name`.
 * `kycClass` classifies the venue, which every withdrawal then inherits.
 */
export function createVenueAccount(
  workspace: Workspace,
  input: {
    id: string;
    counterpartyId: string;
    name?: string;
    kycClass?: ProvenanceClass;
    colors: Record<ProvenanceClass, string>;
  },
): Workspace {
  const records = recordsOf(workspace);
  if ((records.venueAccounts?.length ?? 0) >= MAX_VENUE_ACCOUNTS)
    throw new Error(`A workspace keeps at most ${MAX_VENUE_ACCOUNTS} venue accounts.`);
  if (records.venueAccounts?.some((account) => account.counterpartyId === input.counterpartyId))
    throw new Error('That counterparty already has an account.');
  let next = workspace;
  const existing = next.counterparties?.definitions.find(
    (party) => party.id === input.counterpartyId,
  );
  if (!existing) {
    if (!input.name?.trim()) throw new Error('Name the account.');
    next = saveCounterparty(next, { id: input.counterpartyId, name: input.name.trim() });
  }
  next = setCounterpartyRamp(next, input.counterpartyId, { rampKind: 'own-account' }, input.colors);
  if (input.kycClass && counterpartyClass(next, input.counterpartyId) !== input.kycClass)
    next = setProvenanceClass(
      next,
      [counterpartyReference(input.counterpartyId)],
      input.kycClass,
      input.colors,
    );
  return withTradeRecords(next, {
    ...recordsOf(next),
    venueAccounts: [
      ...(records.venueAccounts ?? []),
      { id: input.id, counterpartyId: input.counterpartyId },
    ],
  });
}

/** Close a venue account. Its trades stay and lose only the account, so they ask again. */
export function removeVenueAccount<T extends WithTrades>(workspace: T, accountId: string): T {
  const records = recordsOf(workspace);
  if (!records.venueAccounts?.some((account) => account.id === accountId)) return workspace;
  const counterpartIds = new Set(
    records.entries
      .filter((trade) => trade.accountId === accountId)
      .map((trade) => trade.pairedTransferId),
  );
  return withTradeRecords(workspace, {
    ...records,
    venueAccounts: records.venueAccounts.filter((account) => account.id !== accountId),
    entries: records.entries.map((trade) => {
      if (trade.accountId !== accountId)
        return counterpartIds.has(trade.id) ? withoutTransferPair(trade) : trade;
      const { accountId: _removed, ...rest } = withoutTransferPair(trade);
      return rest;
    }),
  });
}

/** Add or rename a payment account. Only the last four IBAN characters are kept. */
export function savePaymentAccount<T extends WithTrades>(workspace: T, account: PaymentAccount): T {
  const records = recordsOf(workspace);
  const ibanLast4 = account.ibanLast4?.replace(/\s/g, '').toUpperCase().slice(-4);
  const next: PaymentAccount = {
    id: account.id,
    name: account.name.trim(),
    type: account.type,
    ...(ibanLast4 ? { ibanLast4 } : {}),
  };
  const list = records.paymentAccounts ?? [];
  const exists = list.some((entry) => entry.id === account.id);
  if (!exists && list.length >= MAX_PAYMENT_ACCOUNTS)
    throw new Error(`A workspace keeps at most ${MAX_PAYMENT_ACCOUNTS} payment accounts.`);
  return withTradeRecords(workspace, {
    ...records,
    paymentAccounts: exists
      ? list.map((entry) => (entry.id === account.id ? next : entry))
      : [...list, next],
  });
}

/** Remove a payment account; trades that used it keep everything else. */
export function removePaymentAccount<T extends WithTrades>(workspace: T, accountId: string): T {
  const records = recordsOf(workspace);
  if (!records.paymentAccounts?.some((account) => account.id === accountId)) return workspace;
  return withTradeRecords(workspace, {
    ...records,
    paymentAccounts: records.paymentAccounts.filter((account) => account.id !== accountId),
    entries: records.entries.map((trade) => {
      if (trade.paymentAccountId !== accountId) return trade;
      const { paymentAccountId: _removed, ...rest } = trade;
      return rest;
    }),
  });
}

/** Turn lot calculation on with a method, or off with `undefined` (the default). */
export function setCostBasisMethod<T extends WithTrades>(
  workspace: T,
  method: CostBasisMethod | undefined,
): T {
  const records = recordsOf(workspace);
  if (records.settings?.costBasis === method) return workspace;
  return withTradeRecords(workspace, { ...records, settings: method ? { costBasis: method } : {} });
}
