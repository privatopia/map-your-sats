import { counterpartyReference } from '../annotationReferences';
import { assignCounterparty, saveCounterparty } from '../Counterparties/counterparties';
import { counterpartyClass, setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import { setProvenanceClass, type ProvenanceClass } from '../Provenance/provenanceTags';
import type { Workspace } from '../workspace';
import {
  MAX_PAYMENT_ACCOUNTS,
  MAX_VENUE_ACCOUNTS,
  isTransactionTrade,
  sameTrade,
  withTradeRecords,
  type CostBasisMethod,
  type PaymentAccount,
  type Trade,
  type TradeRecords,
} from './tradeRecords';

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
  const records = recordsOf(workspace);
  const next = compact(trade);
  const index = records.entries.findIndex((entry) => entry.id === trade.id);
  if (index >= 0 && sameTrade(records.entries[index], next)) return workspace;
  const entries =
    index >= 0
      ? records.entries.map((entry, position) => (position === index ? next : entry))
      : [...records.entries, next];
  return withTradeRecords(workspace, { ...records, entries });
}

export function removeTrade<T extends WithTrades>(workspace: T, tradeId: string): T {
  const records = recordsOf(workspace);
  const entries = records.entries.filter((entry) => entry.id !== tradeId);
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
  const linked = { ...trade, txid };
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
    for (const wallet of workspace.wallets.definitions) {
      const subject = walletTransactionCounterpartySubject(next, wallet, txid, direction);
      if (subject) next = assignCounterparty(next, account.counterpartyId, subject);
    }
  return next;
}

/**
 * Remove a trade's transaction link. Values the trade took from the transaction (its kind,
 * BTC amount and date) are kept on the trade, so nothing it showed is lost.
 */
export function unlinkTrade<T extends WithTrades>(
  workspace: T,
  tradeId: string,
  derived: Pick<Trade, 'kind' | 'sats' | 'occurredAt'> = {},
): T {
  const trade = recordsOf(workspace).entries.find((entry) => entry.id === tradeId);
  if (!trade?.txid) return workspace;
  const { txid: _removed, ...rest } = trade;
  return saveTrade(workspace, {
    ...rest,
    kind: trade.kind ?? derived.kind ?? 'buy',
    sats: trade.sats ?? derived.sats,
    occurredAt: trade.occurredAt ?? derived.occurredAt,
  });
}

/**
 * Trades after the transactions `removed` reports leave the workspace. A transaction's fiat
 * record (a trade with no kind of its own) goes with it, as before trades existed; any other
 * trade stays and loses only its link, so the ledger asks for it again.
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
    return [rest];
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
  return withTradeRecords(workspace, {
    ...records,
    venueAccounts: records.venueAccounts.filter((account) => account.id !== accountId),
    entries: records.entries.map((trade) => {
      if (trade.accountId !== accountId) return trade;
      const { accountId: _removed, ...rest } = trade;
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
