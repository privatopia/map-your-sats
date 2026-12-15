import type { BridgeLink, BridgeMedium } from '../Annotations/bridges';
import { confirmedLightningTransfers } from '../Lightning/transfers';
import {
  isTradeTransferSide,
  lightningEntryKey,
  ownLightningAnswer,
  type LightningEntryRef,
} from '../Lightning/lightningRecords';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { liquidTransactionTime } from './liquidSwapTrades';
import { isAssetSwapMedium, lightningPaymentSats } from './taxSources';
import {
  ASSET_SWAP_SOURCE,
  TAX_CONFIRMED_SOURCE,
  isBisqImport,
  isTransactionTrade,
  withTradeRecords,
  type Trade,
  type TradeRecords,
} from './tradeRecords';

/**
 * Round trips through another asset (decision T5, 15 Dec 2026). A round-trip link whose value
 * was Monero or another coin in between (`medium` `monero` or `other-asset`) left bitcoin:
 * German practice treats the way out as a disposal and the way back as a new acquisition. So
 * the link suggests a sale at market price for each outgoing payment and a purchase at market
 * price for each returning one (the holding period starts again), with the source
 * `asset-swap` and the link's `bridgeId`. Only the user's confirmation records them, as for a
 * Liquid swap. Gains or losses while the value was the other asset are outside this app.
 * Ecash and custodial bitcoin stayed bitcoin: no tax event, nor for a swap, a peg, or a link
 * without a medium. Removing the link, a side or the medium takes the source away again
 * when the workspace store publishes the change.
 */

export type AssetSwapWorkspace = Pick<
  Workspace,
  'trades' | 'lightning' | 'chainData' | 'counterparties'
> & {
  annotations: Pick<Workspace['annotations'], 'bridges'>;
};

/** One payment of a round trip: the sale of an outgoing one, or the purchase of a returning
 * one. */
export interface AssetSwapLeg {
  bridgeId: string;
  medium: BridgeMedium;
  mediumName?: string;
  kind: 'sell' | 'buy';
  /** Where the payment is: a Bitcoin or Liquid transaction, or a Lightning ledger entry. */
  chain: 'bitcoin' | 'liquid' | 'lightning';
  /** The transaction, for an on-chain leg. */
  txid?: string;
  /** The ledger entry, for a Lightning leg. */
  entry?: LightningEntryRef;
  /** BTC that left (the linked outputs; for Lightning with its routing fee) or arrived (the
   * own outputs, or the receipt). Absent: unknown, a transaction or entry not loaded or a
   * Liquid amount the wallet cannot see. Unknown is never guessed into a trade. */
  sats?: number;
  /** The payment's time: block time, or the entry's time. Absent while unconfirmed. */
  occurredAt?: string;
  /** The trade that records the leg, if the user confirmed one. */
  tradeId?: string;
  /** A trade confirmed for this leg earlier that lost its source; confirming links it again. */
  unlinkedTradeId?: string;
  /** Why the leg cannot be confirmed: its amount is unknown, or another purchase or sale is
   * recorded on the same transaction or entry. */
  blocked?: 'amount-unknown' | 'has-trade' | 'own-transfer' | 'bisq-import' | 'own-answer';
}

/** Stable key of a leg within the workspace. */
export const assetSwapLegKey = (leg: Pick<AssetSwapLeg, 'chain' | 'txid' | 'entry' | 'kind'>) =>
  `${leg.kind}:` +
  (leg.entry ? `ln:${lightningEntryKey(canonicalRef(leg.entry))}` : `${leg.chain}:${leg.txid}`);

export interface AssetSwapSuggestions {
  /** Outgoing payments of round trips through another asset, not recorded yet. */
  sales: AssetSwapLeg[];
  /** Returning payments, not recorded yet. */
  purchases: AssetSwapLeg[];
  /** Legs whose earlier trade waits to be linked again. */
  relinks: AssetSwapLeg[];
  /** Legs that cannot be recorded: amount unknown, or another trade on the payment. */
  blocked: AssetSwapLeg[];
}

const canonicalRef = (ref: LightningEntryRef): LightningEntryRef => ({
  counterpartyId: ref.counterpartyId.toLowerCase(),
  entryId: ref.entryId,
});

type Provenance = Pick<ProvenanceResult, 'transactions' | 'outputs'>;

/** The link key a trade is recorded on, in the form of `linkKeyOfLeg`. */
function linkKeyOfTrade(trade: Trade): string | undefined {
  if (trade.lightningEntry) return 'ln:' + lightningEntryKey(canonicalRef(trade.lightningEntry));
  if (trade.liquidTxid) return 'liquid:' + trade.liquidTxid;
  if (trade.txid && isTransactionTrade(trade)) return 'bitcoin:' + trade.txid;
  return undefined;
}

const linkKeyOfLeg = (leg: Pick<AssetSwapLeg, 'chain' | 'txid' | 'entry'>) =>
  leg.entry ? 'ln:' + lightningEntryKey(canonicalRef(leg.entry)) : `${leg.chain}:${leg.txid}`;

/** The legs a link holds, on chain and Lightning, without trade state. */
function bridgeLegs(
  workspace: AssetSwapWorkspace,
  bridge: BridgeLink,
  provenance: Provenance | undefined,
): AssetSwapLeg[] {
  const base = {
    bridgeId: bridge.id,
    medium: bridge.medium!,
    ...(bridge.mediumName && { mediumName: bridge.mediumName }),
  };
  const entries = new Map(
    (workspace.lightning?.ledgers ?? []).flatMap((ledger) =>
      ledger.entries.map(
        (entry) =>
          [
            lightningEntryKey(
              canonicalRef({ counterpartyId: ledger.counterpartyId, entryId: entry.id }),
            ),
            entry,
          ] as const,
      ),
    ),
  );
  const timeOf = (chain: 'bitcoin' | 'liquid', txid: string) => {
    if (chain === 'liquid') return liquidTransactionTime(workspace, txid);
    const blocktime = workspace.chainData.transactions[txid]?.status?.blocktime;
    return blocktime === undefined ? undefined : new Date(blocktime * 1000).toISOString();
  };
  const legs: AssetSwapLeg[] = [];
  const outflowChain = bridge.outflowChain ?? 'bitcoin';
  const outputsByTx = new Map<string, string[]>();
  for (const id of bridge.outflowOutputIds) {
    const txid = id.slice(4, 68);
    outputsByTx.set(txid, [...(outputsByTx.get(txid) ?? []), id]);
  }
  for (const [txid, ids] of outputsByTx) {
    const transaction = provenance?.transactions.get(txid);
    let sats: number | undefined = 0;
    for (const id of ids) {
      const output = transaction?.externalOutputs.find((entry) => entry.outputId === id);
      if (!output || output.valueUnknown) {
        sats = undefined;
        break;
      }
      sats += output.valueSats;
    }
    const occurredAt = timeOf(outflowChain, txid);
    legs.push({
      ...base,
      kind: 'sell',
      chain: outflowChain,
      txid,
      ...(sats ? { sats } : {}),
      ...(occurredAt && { occurredAt }),
    });
  }
  for (const ref of bridge.outflowEntries ?? []) {
    const entry = entries.get(lightningEntryKey(canonicalRef(ref)));
    const sats = entry && entry.msat < 0 ? lightningPaymentSats(entry) : undefined;
    legs.push({
      ...base,
      kind: 'sell',
      chain: 'lightning',
      entry: canonicalRef(ref),
      ...(sats ? { sats } : {}),
      ...(entry && { occurredAt: entry.time }),
    });
  }
  const inflowChain = bridge.inflowChain ?? 'bitcoin';
  for (const txid of bridge.inflowTransactionIds) {
    const transaction = provenance?.transactions.get(txid);
    const known = transaction && !transaction.unknownOwnOutputCount;
    const sats = known
      ? transaction.ownOutputIds.reduce(
          (sum, id) => sum + (provenance!.outputs.get(id)?.valueSats ?? 0),
          0,
        )
      : undefined;
    const occurredAt = timeOf(inflowChain, txid);
    legs.push({
      ...base,
      kind: 'buy',
      chain: inflowChain,
      txid,
      ...(sats ? { sats } : {}),
      ...(occurredAt && { occurredAt }),
    });
  }
  for (const ref of bridge.inflowEntries ?? []) {
    const entry = entries.get(lightningEntryKey(canonicalRef(ref)));
    const sats = entry && entry.msat > 0 ? Math.round(entry.msat / 1000) : undefined;
    legs.push({
      ...base,
      kind: 'buy',
      chain: 'lightning',
      entry: canonicalRef(ref),
      ...(sats ? { sats } : {}),
      ...(entry && { occurredAt: entry.time }),
    });
  }
  return legs;
}

/**
 * Every leg of every round trip through another asset, with the trade that records it, in
 * time order (undated last). Pass the provenance of the loaded transactions for the on-chain
 * amounts; without it on-chain legs have no amount. A transaction whose outgoing outputs are
 * split over several such links is one sale of all of them (a transaction carries one trade):
 * its leg sums their amounts and names the first of the links.
 */
export function assetSwapLegs(
  workspace: AssetSwapWorkspace,
  provenance: Provenance | undefined,
): AssetSwapLeg[] {
  const bridges = (workspace.annotations.bridges ?? []).filter((bridge) =>
    isAssetSwapMedium(bridge.medium),
  );
  if (!bridges.length) return [];
  const own = new Set(
    confirmedLightningTransfers(workspace).flatMap(({ from, to }) =>
      [from.side, to.side].flatMap((side) =>
        isTradeTransferSide(side) ? [] : [lightningEntryKey(canonicalRef(side))],
      ),
    ),
  );
  const answers = new Map(
    workspace.lightning?.explanations?.map((answer) => [
      lightningEntryKey(canonicalRef(answer)),
      answer,
    ]),
  );
  const accounts = new Set(
    workspace.counterparties?.definitions
      .filter((party) => party.rampKind === 'own-account')
      .map((party) => party.id.toLowerCase()),
  );
  const reported = new Set<string>();
  const matched = new Set(workspace.trades?.fiatPayments?.map((payment) => payment.tradeId));
  const trades = new Map<string, Trade>();
  for (const trade of workspace.trades?.entries ?? []) {
    if (isBisqImport(trade) && trade.reportedTxid) reported.add(trade.reportedTxid);
    const key = linkKeyOfTrade(trade);
    if (key) trades.set(key, trade);
  }
  // One leg per payment and direction, with every link that holds it.
  const merged = new Map<string, { leg: AssetSwapLeg; bridgeIds: Set<string> }>();
  for (const bridge of [...bridges].sort((a, b) => a.id.localeCompare(b.id)))
    for (const leg of bridgeLegs(workspace, bridge, provenance)) {
      const key = assetSwapLegKey(leg);
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, { leg, bridgeIds: new Set([leg.bridgeId.toLowerCase()]) });
        continue;
      }
      seen.bridgeIds.add(leg.bridgeId.toLowerCase());
      const { sats: _sats, ...rest } = seen.leg;
      seen.leg =
        seen.leg.sats !== undefined && leg.sats !== undefined
          ? { ...rest, sats: seen.leg.sats + leg.sats }
          : rest;
    }
  const legs: AssetSwapLeg[] = [];
  for (const { leg, bridgeIds } of merged.values()) {
    const trade = trades.get(linkKeyOfLeg(leg));
    if (leg.chain === 'bitcoin' && leg.txid && reported.has(leg.txid)) {
      legs.push({ ...leg, blocked: 'bisq-import' });
      continue;
    }
    if (
      leg.entry &&
      ownLightningAnswer(answers.get(lightningEntryKey(leg.entry)), leg.kind === 'buy', accounts)
    ) {
      legs.push({ ...leg, blocked: 'own-answer' });
      continue;
    }
    if (leg.entry && own.has(lightningEntryKey(leg.entry))) {
      legs.push({ ...leg, blocked: 'own-transfer' });
      continue;
    }
    if (
      trade?.source === ASSET_SWAP_SOURCE &&
      trade.bridgeId !== undefined &&
      bridgeIds.has(trade.bridgeId.toLowerCase())
    ) {
      legs.push({ ...leg, tradeId: trade.id });
      continue;
    }
    // A trade this round trip recorded earlier, without its source now, of the same kind. It
    // takes the leg's amount when linked again, so an unknown amount blocks it.
    const earlier =
      trade &&
      !trade.source &&
      !matched.has(trade.id) &&
      trade.kind === leg.kind &&
      (trade.bridgeId !== undefined ||
        (leg.chain === 'bitcoin' && trade.taxEvidence?.source === TAX_CONFIRMED_SOURCE) ||
        (leg.entry &&
          leg.kind === 'sell' &&
          (!trade.taxEvidence || trade.taxEvidence.source === 'lightning-payment')));
    if (earlier && leg.sats !== undefined) legs.push({ ...leg, unlinkedTradeId: trade.id });
    else if (trade && !earlier) legs.push({ ...leg, blocked: 'has-trade' });
    else if (leg.sats === undefined) legs.push({ ...leg, blocked: 'amount-unknown' });
    else legs.push(leg);
  }
  const time = (leg: AssetSwapLeg) =>
    leg.occurredAt ? Date.parse(leg.occurredAt) : Number.POSITIVE_INFINITY;
  return legs.sort(
    (a, b) => time(a) - time(b) || assetSwapLegKey(a).localeCompare(assetSwapLegKey(b)),
  );
}

/** Suggested sales and purchases of round trips through another asset no trade records yet,
 * legs whose earlier trade waits to be linked again, and legs that cannot be recorded. */
export function assetSwapSuggestions(
  workspace: AssetSwapWorkspace,
  provenance: Provenance | undefined,
): AssetSwapSuggestions {
  const open = assetSwapLegs(workspace, provenance).filter((leg) => !leg.tradeId);
  const fresh = open.filter((leg) => !leg.unlinkedTradeId && !leg.blocked);
  return {
    sales: fresh.filter((leg) => leg.kind === 'sell'),
    purchases: fresh.filter((leg) => leg.kind === 'buy'),
    relinks: open.filter((leg) => leg.unlinkedTradeId),
    blocked: open.filter((leg) => leg.blocked),
  };
}

/** An earlier trade of a leg, linked again: the leg's current amount and time. An amount that
 * changed drops the EUR value answered for the old one, so the ledger asks again. */
function relinked(trade: Trade, leg: AssetSwapLeg): Trade {
  const originalSats = trade.sats ?? trade.taxEvidence?.sats ?? trade.taxEvidence?.observedSats;
  const base: Trade =
    originalSats === leg.sats
      ? trade
      : (() => {
          const {
            fiatAmount: _amount,
            fiatCurrency: _currency,
            eurValue: _eur,
            fiatAmountSource: _answer,
            ...rest
          } = trade;
          return rest;
        })();
  const { taxEvidence: _previous, ...confirmed } = base;
  return {
    ...confirmed,
    sats: leg.sats,
    ...(leg.occurredAt && { occurredAt: leg.occurredAt }),
    source: ASSET_SWAP_SOURCE,
    bridgeId: leg.bridgeId,
  };
}

/**
 * Record the suggested trades of round-trip legs, as the user confirmed them, in one undoable
 * edit: for each leg (`assetSwapLegKey`) a sale of what left or a purchase of what arrived,
 * at the payment's time, linked to its transaction or entry, source `asset-swap`, with the
 * link's `bridgeId`. It carries no EUR value, so the ledger asks for one and German FIFO values
 * it at the market price until the user answers. A leg whose earlier trade lost its source
 * links that trade again, at the leg's current amount. `ids` gives the new trades' IDs in order (default: random). Throws
 * when a leg is gone, already recorded, or blocked.
 */
export function confirmAssetSwapTrades<T extends AssetSwapWorkspace>(
  workspace: T,
  provenance: Provenance | undefined,
  legKeys: readonly string[],
  ids: readonly string[] = [],
): T {
  const legs = new Map(
    assetSwapLegs(workspace, provenance).map((leg) => [assetSwapLegKey(leg), leg]),
  );
  const records: TradeRecords = workspace.trades ?? { entries: [] };
  let entries = records.entries;
  let next = 0;
  for (const key of legKeys) {
    const leg = legs.get(key);
    if (!leg)
      throw new Error('This payment is no longer part of a round trip through another asset.');
    if (leg.tradeId) throw new Error('This payment of the round trip is already recorded.');
    if (leg.unlinkedTradeId) {
      entries = entries.map((trade) =>
        trade.id === leg.unlinkedTradeId ? relinked(trade, leg) : trade,
      );
      continue;
    }
    if (leg.blocked === 'bisq-import')
      throw new Error('An imported Bisq trade already lists this transaction.');
    if (leg.blocked === 'own-answer')
      throw new Error('You marked this payment as your own. Review the Lightning entry first.');
    if (leg.blocked === 'own-transfer')
      throw new Error('This payment is a transfer between your accounts.');
    if (leg.blocked === 'has-trade')
      throw new Error('This transaction already has a purchase or sale.');
    if (leg.blocked || leg.sats === undefined)
      throw new Error('The amount of this payment is not known.');
    const trade: Trade = {
      id: ids[next++] ?? crypto.randomUUID(),
      kind: leg.kind,
      sats: leg.sats,
      ...(leg.occurredAt && { occurredAt: leg.occurredAt }),
      ...(leg.chain === 'bitcoin'
        ? { txid: leg.txid }
        : leg.chain === 'liquid'
          ? { liquidTxid: leg.txid }
          : { lightningEntry: leg.entry }),
      source: ASSET_SWAP_SOURCE,
      bridgeId: leg.bridgeId,
    };
    entries = [...entries, trade];
  }
  return entries === records.entries
    ? workspace
    : withTradeRecords(workspace, { ...records, entries });
}
