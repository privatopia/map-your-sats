import { collectMatchCandidates, type MatchCandidate } from '../FiatPayments/matching';
import { platformProfilesFor } from '../FiatPayments/platformProfiles';
import { confirmedLightningTransfers } from '../Lightning/transfers';
import {
  isTradeTransferSide,
  lightningEntryKey,
  type LightningEntryRef,
} from '../Lightning/lightningRecords';
import { computeProvenance, type ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { assetSwapLegKey, assetSwapLegs, type AssetSwapLeg } from './assetSwapTrades';
import { paidSats, receivedSats } from './ledger';
import { MATCH_AMOUNT_TOLERANCE } from './tradeMatching';
import { isAssetSwapMedium, lightningPaymentAnswer, lightningPaymentSats } from './taxSources';
import {
  ASSET_SWAP_SOURCE,
  BANK_MATCH_SOURCE,
  BISQ_SOURCE,
  LIGHTNING_PAYMENT_SOURCE,
  TAX_CONFIRMED_SOURCE,
  type Trade,
  type TaxEvidence,
} from './tradeRecords';

const keyOf = (ref: LightningEntryRef) =>
  lightningEntryKey({ counterpartyId: ref.counterpartyId.toLowerCase(), entryId: ref.entryId });

const linkOf = (trade: Trade) =>
  trade.lightningEntry
    ? 'ln:' + keyOf(trade.lightningEntry)
    : trade.txid
      ? 'bitcoin:' + trade.txid
      : trade.liquidTxid
        ? 'liquid:' + trade.liquidTxid
        : '';

const matches = (amount: number | undefined, expected: number | undefined) =>
  !!amount &&
  (expected === undefined || Math.abs(amount - expected) <= expected * MATCH_AMOUNT_TOLERANCE);

/** Both ledger sides, including transfers whose other endpoint is an exchange booking. */
export function ownLightningEntries(workspace: Pick<Workspace, 'lightning' | 'trades'>) {
  return new Set(
    confirmedLightningTransfers(workspace).flatMap(({ from, to }) =>
      [from.side, to.side].flatMap((side) => (isTradeTransferSide(side) ? [] : [keyOf(side)])),
    ),
  );
}

/**
 * Project confirmations onto the evidence in this document alone. A suspended confirmation
 * stays with its trade, never with a reusable entry ID alone. Ordinary imports and hand-entered
 * rows are untouched. The previous document only skips work for presentation-only changes.
 */
export function withCurrentTaxSources(workspace: Workspace, previous?: Workspace): Workspace {
  const records = workspace.trades;
  if (
    !records?.entries.length ||
    (previous &&
      previous.trades === records &&
      previous.lightning === workspace.lightning &&
      previous.chainData === workspace.chainData &&
      previous.annotations === workspace.annotations &&
      previous.wallets === workspace.wallets &&
      previous.counterparties === workspace.counterparties)
  )
    return workspace;
  const payments = new Map(
    records.fiatPayments?.flatMap((payment) =>
      payment.status === 'matched' && payment.tradeId ? [[payment.tradeId, payment] as const] : [],
    ),
  );
  if (!records.entries.some((t) => t.taxEvidence || payments.has(t.id) || isSource(t.source)))
    return workspace;

  // Check occupancy in both import orders. A row is allowed to name its own transaction.
  const claims = new Map<string, Set<string>>();
  for (const trade of records.entries) {
    for (const txid of [trade.txid, trade.liquidTxid, trade.reportedTxid]) {
      if (!txid) continue;
      const owners = claims.get(txid) ?? new Set<string>();
      owners.add(trade.id);
      claims.set(txid, owners);
    }
  }
  const parties = workspace.counterparties?.definitions ?? [];
  const own = new Set(parties.filter((p) => p.rampKind === 'own-account').map((p) => p.id));
  const links = workspace.annotations.bridges ?? [];
  const byId = new Map(links.map((link) => [link.id, link]));
  const bridged = new Set(
    links.flatMap((link) =>
      [...(link.outflowEntries ?? []), ...(link.inflowEntries ?? [])].map(keyOf),
    ),
  );
  const entries = new Map(
    workspace.lightning?.ledgers.flatMap((ledger) =>
      ledger.entries.map(
        (entry) =>
          [keyOf({ counterpartyId: ledger.counterpartyId, entryId: entry.id }), entry] as const,
      ),
    ),
  );
  const answers = new Map(
    workspace.lightning?.explanations?.map((answer) => [keyOf(answer), answer]),
  );
  let transfers: Set<string> | undefined;
  let provenance: ProvenanceResult | undefined;
  const chain = () => (provenance ??= computeProvenance(workspace));
  let candidates: Map<string, MatchCandidate> | undefined;
  let legs: Map<string, AssetSwapLeg> | undefined;

  function bankCandidate(trade: Trade) {
    // Candidate collection normally hides recorded payments. Claims are checked separately
    // so the match's own row cannot hide it.
    candidates ??= new Map(
      collectMatchCandidates(
        { network: workspace.network, chainData: workspace.chainData },
        chain(),
      ).map((candidate) => [candidate.key, candidate]),
    );
    return candidates.get(trade.txid ? 'btc:' + trade.txid : 'liquid:' + trade.liquidTxid);
  }

  // An implicit amount belongs to the original confirmation, even when wallet membership
  // changes later. Older Bisq matches kept only the net amount, so recover the gross amount
  // once, only for a split within the platform's deposit limits.
  function withObservedAmount(trade: Trade, evidence: TaxEvidence): TaxEvidence {
    if (
      evidence.observedSats ||
      evidence.matchedSats ||
      !trade.txid ||
      evidence.link !== linkOf(trade)
    )
      return evidence;
    let observedSats: number | undefined;
    if (evidence.source === TAX_CONFIRMED_SOURCE && !evidence.sats) {
      const result = chain();
      const tx = result.transactions.get(trade.txid);
      if (tx && !tx.unknownOwnOutputCount)
        observedSats = evidence.kind === 'buy' ? receivedSats(result, tx) : paidSats(tx);
    }
    if (evidence.source === BANK_MATCH_SOURCE) {
      const candidate = bankCandidate(trade);
      const net = evidence.sats;
      // The wallet can still be absent on first open. Freeze the first compatible
      // observation, including plain payments with no deposit, once it becomes visible.
      if (candidate && matches(candidate.sats, net)) observedSats = net ?? candidate.sats;
      else if (candidate && net && candidate.sats > net) {
        const payment = payments.get(trade.id);
        const platform =
          payment?.platform ?? parties.find((p) => p.id === payment?.counterpartyId)?.platform;
        const deposit = candidate.sats - net;
        if (
          platformProfilesFor(platform).some((profile) =>
            profile.variants.some(
              ({ deposit: rule }) =>
                rule &&
                deposit >= Math.max(rule.minSats, Math.round((net * rule.minPercent) / 100)) &&
                deposit <= Math.max(rule.minSats, Math.round((net * rule.maxPercent) / 100)),
            ),
          )
        )
          observedSats = candidate.sats;
      }
    }
    return observedSats ? { ...evidence, observedSats } : evidence;
  }

  function holds(trade: Trade, evidence: TaxEvidence): boolean {
    const { source, kind } = evidence;
    const buy = kind === 'buy';
    if (
      trade.kind !== kind ||
      trade.sats !== evidence.sats ||
      trade.matchedSats !== evidence.matchedSats ||
      trade.bridgeId !== evidence.bridgeId
    )
      return false;
    // The Bisq history row is itself the evidence. Its optional escrow payment includes a
    // deposit, and a reported txid is only a suggestion until the user links it.
    if (source === BISQ_SOURCE)
      return (
        !!trade.sats &&
        !!trade.occurredAt &&
        !!trade.externalRef &&
        evidence.link === trade.externalRef &&
        !trade.lightningEntry &&
        !trade.liquidTxid &&
        (!trade.txid ||
          ((!trade.reportedTxid || trade.txid === trade.reportedTxid) &&
            !!workspace.chainData.transactions[trade.txid]))
      );
    if (!evidence.link || linkOf(trade) !== evidence.link) return false;
    const match = payments.get(trade.id);
    if (source === BANK_MATCH_SOURCE) {
      if (
        !match ||
        match.direction !== (buy ? 'paid' : 'received') ||
        match.amount !== trade.fiatAmount ||
        match.currency !== trade.fiatCurrency
      )
        return false;
    } else if (match) return false;
    if (source !== ASSET_SWAP_SOURCE && trade.bridgeId) return false;
    const bridge = trade.bridgeId && byId.get(trade.bridgeId);
    if (source === ASSET_SWAP_SOURCE && (!bridge || !isAssetSwapMedium(bridge.medium)))
      return false;

    if (trade.lightningEntry) {
      const key = keyOf(trade.lightningEntry);
      const entry = entries.get(key);
      if (
        !entry ||
        entry.kind !== (buy ? 'receipt' : 'payment') ||
        (buy ? entry.msat <= 0 : entry.msat >= 0) ||
        (evidence.paymentHash && entry.paymentHash !== evidence.paymentHash) ||
        (trade.occurredAt && Date.parse(trade.occurredAt) !== Date.parse(entry.time))
      )
        return false;
      transfers ??= ownLightningEntries(workspace);
      if (transfers.has(key)) return false;
      const answer = answers.get(key);
      const party = buy ? answer?.senderId : answer?.recipientId;
      if ((party && own.has(party)) || (!buy && answer?.sentToSomeoneElse === false)) return false;
      if (source === ASSET_SWAP_SOURCE && bridge) {
        const members = buy ? bridge.inflowEntries : bridge.outflowEntries;
        if (!members?.some((ref) => keyOf(ref) === key)) return false;
      } else if (bridged.has(key)) return false;
      if (source === BANK_MATCH_SOURCE)
        return (
          (!party || party === match?.counterpartyId) &&
          Math.round(Math.abs(entry.msat) / 1000) === (trade.matchedSats ?? trade.sats)
        );
      if (
        source === LIGHTNING_PAYMENT_SOURCE &&
        (buy || lightningPaymentAnswer(answer, parties) !== 'someone-else')
      )
        return false;
      return (
        (source === LIGHTNING_PAYMENT_SOURCE || source === ASSET_SWAP_SOURCE) &&
        trade.sats === (buy ? Math.round(entry.msat / 1000) : lightningPaymentSats(entry))
      );
    }

    const txid = trade.txid ?? trade.liquidTxid;
    if (!txid || source === LIGHTNING_PAYMENT_SOURCE) return false;
    const result = chain();
    const tx = result.transactions.get(txid);
    if (!tx || (tx.chain === 'liquid') !== !!trade.liquidTxid) return false;
    if (source === ASSET_SWAP_SOURCE && bridge) {
      if (
        buy
          ? !bridge.inflowTransactionIds.includes(txid)
          : !bridge.outflowOutputIds.some((id) => id.slice(4, 68) === txid)
      )
        return false;
      legs ??= new Map(assetSwapLegs(workspace, result).map((leg) => [assetSwapLegKey(leg), leg]));
      const leg = legs.get(kind + ':' + evidence.link);
      return !!leg?.sats && leg.sats === trade.sats;
    }
    if ((claims.get(txid)?.size ?? 0) > 1) return false;
    const expected = evidence.observedSats ?? trade.matchedSats ?? trade.sats;
    if (source === BANK_MATCH_SOURCE) {
      const candidate = bankCandidate(trade);
      return (
        candidate?.direction === (buy ? 'in' : 'out') &&
        candidate.counterpartyIds.every((id) => id === match?.counterpartyId && !own.has(id)) &&
        matches(candidate.sats, expected)
      );
    }
    if (!trade.txid || result.bridges.has(txid) || tx.likelyCoinJoin) return false;
    if (buy)
      return (
        (tx.kind === 'inflow' || tx.kind === 'mixed') &&
        !tx.unknownOwnOutputCount &&
        matches(receivedSats(result, tx), expected)
      );
    return (
      (tx.kind === 'outflow' || tx.kind === 'mixed') &&
      !tx.externalOutputs.some(
        (output) =>
          output.bridged || output.swappedTo || output.recipientIds.some((id) => own.has(id)),
      ) &&
      matches(paidSats(tx), expected)
    );
  }

  let changed = false;
  const next = records.entries.map((trade) => {
    const source =
      trade.source ??
      trade.taxEvidence?.source ??
      (payments.has(trade.id) ? BANK_MATCH_SOURCE : undefined);
    if (!isSource(source)) return trade;
    const { source: _active, ...rest } = trade;
    if (trade.kind !== 'buy' && trade.kind !== 'sell') {
      if (!trade.source) return trade;
      changed = true;
      return rest;
    }
    const hash = trade.lightningEntry && entries.get(keyOf(trade.lightningEntry))?.paymentHash;
    const evidence = withObservedAmount(
      trade,
      trade.taxEvidence ?? {
        source,
        kind: trade.kind,
        link: source === BISQ_SOURCE ? (trade.externalRef ?? '') : linkOf(trade),
        ...(trade.sats && { sats: trade.sats }),
        ...(trade.matchedSats && { matchedSats: trade.matchedSats }),
        ...(trade.bridgeId && { bridgeId: trade.bridgeId }),
        ...(hash && { paymentHash: hash }),
      },
    );
    const effective = holds(trade, evidence) ? evidence.source : undefined;
    if (trade.taxEvidence === evidence && trade.source === effective) return trade;
    changed = true;
    return { ...rest, taxEvidence: evidence, ...(effective && { source: effective }) };
  });
  return changed ? { ...workspace, trades: { ...records, entries: next } } : workspace;
}

function isSource(source: string | undefined): source is TaxEvidence['source'] {
  return (
    source === BANK_MATCH_SOURCE ||
    source === TAX_CONFIRMED_SOURCE ||
    source === LIGHTNING_PAYMENT_SOURCE ||
    source === ASSET_SWAP_SOURCE ||
    source === BISQ_SOURCE
  );
}
