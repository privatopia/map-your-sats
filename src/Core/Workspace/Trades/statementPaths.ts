import { addressToScriptHash, outputScriptHash, sats } from '../../Bitcoin';
import { classifyRpcFailure, mapLimit } from '../../ChainData/api';
import type { Transaction } from '../../ChainData';
import type { TransactionFetchScope } from '../../ChainData/transactionScheduler';
import { DEFAULT_SCAN_SETTINGS } from '../ConnectionScan/connectionScan';
import { runConnectionScanInWorker } from '../ConnectionScan/connectionScanRunner';
import { SCAN_LIMITS } from '../ConnectionScan/scanPath';
import type { ChainDataAcquisition } from '../Session/chainDataAcquisition';
import type { Workspace } from '../workspace';
import { isStatementMovement } from './statementAddresses';
import { venueTransferAmounts, type Trade } from './tradeRecords';

export interface StatementPath {
  withdrawal: Trade;
  deposit: Trade;
  /** Directed exact spent outputs, starting at the withdrawal and ending at the deposit. */
  outpoints: string[];
  transactions: Transaction[];
}

type Issue =
  | 'missing-address'
  | 'address'
  | 'amount'
  | 'date'
  | 'ambiguous'
  | 'unmatched'
  | 'history'
  | 'history-unavailable'
  | 'timeout'
  | 'rate-limited'
  | 'unavailable'
  | 'unconfirmed'
  | 'placement'
  | 'blocktime';
export interface StatementPathReport {
  paths: StatementPath[];
  issues: { booking: Trade; reason: Issue; candidateOutput?: string }[];
  traced: boolean;
  partial: boolean;
}
function lookupFailure(error: unknown, stage: 'history-unavailable' | 'unavailable'): Issue {
  const kind = classifyRpcFailure(error);
  if (kind === 'history-limit') return 'history';
  if (kind === 'timeout' || kind === 'rate-limited') return kind;
  return stage;
}

interface Anchor {
  booking: Trade;
  point: string;
  transaction: Transaction;
}
const historyLimit = 100;
const bookingWindow = 72 * 3600 * 1000;

/** An exact candidate on the two statements is still only a candidate for the booking. */
export async function searchStatementPaths(
  workspace: Workspace,
  read: Pick<ChainDataAcquisition['read'], 'transaction' | 'addressHistory'>,
  scope: TransactionFetchScope,
  signal: AbortSignal,
  progress: (completed: number, total: number, phase: 'address' | 'path') => void,
  scan = runConnectionScanInWorker,
): Promise<StatementPathReport> {
  signal = AbortSignal.any([scope.signal, signal]);
  signal.throwIfAborted();
  const bookings = workspace.trades?.entries.filter(isStatementMovement) ?? [];
  const report: StatementPathReport = { paths: [], issues: [], traced: false, partial: false };
  const groups = new Map<string, Trade[]>();
  for (const booking of bookings) {
    let script: string;
    try {
      script = addressToScriptHash(booking.address ?? '', workspace.network);
    } catch {
      report.issues.push({
        booking,
        reason: booking.address?.trim() ? 'address' : 'missing-address',
      });
      continue;
    }
    if (
      !booking.sats ||
      (!Number.isFinite(Date.parse(booking.occurredAt ?? '')) &&
        !booking.txid &&
        !booking.reportedTxid)
    ) {
      report.issues.push({ booking, reason: booking.sats ? 'date' : 'amount' });
      continue;
    }
    const group = groups.get(script) ?? [];
    group.push(booking);
    groups.set(script, group);
  }
  const candidates: Anchor[] = [];
  const claims = new Map<string, number>();
  let completed = 0;
  progress(0, groups.size, 'address');
  await mapLimit([...groups], 2, async ([script, group]) => {
    signal.throwIfAborted();
    // Resolve explicit blockchain IDs directly, even on an address with a long history.
    const cache = new Map<string, Promise<Transaction>>();
    const get = (id: string) => {
      let request = cache.get(id);
      if (!request) {
        request = read.transaction(id, signal, 'background', undefined, true);
        cache.set(id, request);
      }
      return request;
    };
    let history: Transaction[] = [];
    const mempoolIds = new Set<string>();
    let problem: Issue | undefined;
    const corroborated = new Map<string, string>();
    if (group.some((b) => !b.txid && !b.reportedTxid)) {
      try {
        const observation = await read.addressHistory(group[0].address!, signal);
        if (observation.truncated || observation.history.length > historyLimit) problem = 'history';
        // Bitcoin.de sometimes uses the blockchain ID as the booking reference.
        // Corroborate it locally before requesting a transaction by that ID.
        const ids = new Set(observation.history.map((entry) => entry.tx_hash));
        for (const booking of group) {
          if (booking.source !== 'bitcoin-de') continue;
          const ref = booking.externalRef?.match(/^(deposit|withdrawal):([a-f\d]{64})$/i);
          if (ref && ref[1] === booking.kind && ids.has(ref[2].toLowerCase()))
            corroborated.set(booking.id, ref[2].toLowerCase());
        }
        const needsHistory = group.some(
          (booking) => !booking.txid && !booking.reportedTxid && !corroborated.has(booking.id),
        );
        const entries = problem || !needsHistory ? [] : observation.history;
        const loaded = await mapLimit(entries, 3, async (entry) => {
          signal.throwIfAborted();
          if (entry.height <= 0) mempoolIds.add(entry.tx_hash);
          try {
            return await get(entry.tx_hash);
          } catch (error) {
            signal.throwIfAborted();
            problem ??= lookupFailure(error, 'unavailable');
            return undefined;
          }
        });
        history = loaded.filter((tx) => tx !== undefined);
      } catch (error) {
        signal.throwIfAborted();
        problem = lookupFailure(error, 'history-unavailable');
      }
    }
    for (const booking of group) {
      signal.throwIfAborted();
      const explicitId = booking.txid ?? booking.reportedTxid;
      const id = explicitId ?? corroborated.get(booking.id);
      if (booking.txid && booking.reportedTxid && booking.txid !== booking.reportedTxid) {
        report.issues.push({ booking, reason: 'ambiguous' });
        continue;
      }
      let transactions = history;
      let reason = id ? undefined : problem;
      if (id) {
        try {
          transactions = [await get(id)];
        } catch (error) {
          signal.throwIfAborted();
          report.issues.push({ booking, reason: lookupFailure(error, 'unavailable') });
          continue;
        }
      }
      const matches: Anchor[] = [];
      const amounts = venueTransferAmounts(booking);
      for (const tx of transactions) {
        if (tx.status?.kind === 'inactive' || (id && tx.txid !== id)) continue;
        const outputs = tx.vout.filter(
          (o) =>
            outputScriptHash(o, workspace.network) === script && amounts.includes(sats(o.value)),
        );
        if (!outputs.length) continue;
        if (tx.status?.kind !== 'confirmed') {
          reason ??=
            tx.status?.kind === 'mempool' || mempoolIds.has(tx.txid) ? 'unconfirmed' : 'placement';
          continue;
        }
        if (!explicitId) {
          if (tx.status.blocktime === undefined) {
            reason ??= 'blocktime';
            continue;
          }
          if (
            Math.abs(tx.status.blocktime * 1000 - Date.parse(booking.occurredAt!)) > bookingWindow
          )
            continue;
        }
        for (const o of outputs) {
          const point = 'out:' + tx.txid + ':' + o.n;
          matches.push({ booking, transaction: tx, point });
          const key = booking.kind + point;
          claims.set(key, (claims.get(key) ?? 0) + 1);
        }
      }
      if (matches.length === 1 && !reason) candidates.push(matches[0]);
      else
        report.issues.push({
          booking,
          reason: matches.length > 1 ? 'ambiguous' : (reason ?? 'unmatched'),
          ...(matches.length === 1 && { candidateOutput: matches[0].point }),
        });
    }
    progress(++completed, groups.size, 'address');
  });
  const anchors = candidates.filter((a) => {
    if (claims.get(a.booking.kind + a.point) === 1) return true;
    report.issues.push({ booking: a.booking, reason: 'ambiguous' });
    return false;
  });
  const outgoing = new Map(
    anchors.filter((a) => a.booking.kind === 'withdrawal').map((a) => [a.point, a]),
  );
  const deposits = anchors.filter((a) => a.booking.kind === 'deposit');
  const evidence = {
    ...workspace.chainData.transactions,
    ...Object.fromEntries(anchors.map((a) => [a.transaction.txid, a.transaction])),
  };
  if (!outgoing.size || !deposits.length) return report;
  progress(0, deposits.length, 'path');
  for (const [index, deposit] of deposits.entries()) {
    signal.throwIfAborted();
    const same = outgoing.get(deposit.point);
    if (same) {
      report.traced = true;
      report.paths.push({
        withdrawal: same.booking,
        deposit: deposit.booking,
        outpoints: [same.point],
        transactions: [same.transaction],
      });
    }
    // Different outputs of a single transaction cannot spend one another.
    const targets = [...outgoing.values()]
      .filter(
        (a) =>
          a.transaction.txid !== deposit.transaction.txid &&
          (a.transaction.status?.blockHeight ?? 0) <=
            (deposit.transaction.status?.blockHeight ?? Infinity),
      )
      .map((a) => a.point);
    for (let start = 0; start < targets.length; start += SCAN_LIMITS.maxTargets) {
      signal.throwIfAborted();
      report.traced = true;
      const outcome = await scan({
        network: workspace.network,
        scope,
        signal,
        transactions: evidence,
        allowNetwork: true,
        request: {
          id: crypto.randomUUID(),
          source: deposit.point,
          targetIds: targets.slice(start, start + SCAN_LIMITS.maxTargets),
          displayedNodeIds: [],
          settings: {
            ...DEFAULT_SCAN_SETTINGS,
            direction: 'upstream',
            targetScope: 'custom',
            maxHops: 6,
            maxTransactions: 200,
            maxMilliseconds: 30000,
          },
        },
      }).catch(() => {
        signal.throwIfAborted();
        return undefined;
      });
      signal.throwIfAborted();
      if (!outcome) {
        report.partial = true;
        continue;
      }
      if (outcome.run.status !== 'complete' || outcome.run.stopReasons.some((r) => r !== 'depth'))
        report.partial = true;
      for (const result of outcome.run.results) {
        if (
          result.kind !== 'connection' ||
          result.relationship !== 'direct' ||
          result.directions.some((d) => d !== 'upstream')
        )
          continue;
        const out = outgoing.get(result.endpoint);
        const points = result.path.filter((p) => p.startsWith('out:')).reverse();
        if (!out || points[0] !== out.point || points.at(-1) !== deposit.point) continue;
        const txs: Transaction[] = [];
        for (const [i, point] of points.entries()) {
          const [, id, vout] = point.split(':');
          const tx = outcome.evidence[id] ?? evidence[id];
          if (
            !tx ||
            tx.status?.kind === 'inactive' ||
            !tx.vout.some((o) => o.n === Number(vout)) ||
            (i > 0 && !tx.vin.some((v) => 'out:' + v.txid + ':' + v.vout === points[i - 1]))
          )
            break;
          txs.push(tx);
        }
        if (txs.length !== points.length) {
          report.partial = true;
          continue;
        }
        report.paths.push({
          withdrawal: out.booking,
          deposit: deposit.booking,
          outpoints: points,
          transactions: txs,
        });
      }
    }
    progress(index + 1, deposits.length, 'path');
  }
  return report;
}
