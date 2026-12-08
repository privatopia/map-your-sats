import { addressToScriptHash, sats } from '../../../../../../Core/Bitcoin';
import { canonicalAddress } from '../../../../../../Core/Workspace/entityReferences';
import { compactAddressOwnership } from './compactAddressOwnership';
import { tradeNames } from '../../../../../../Core/Workspace/Trades/tradeExports';
import { importerById } from '../../../../../../Core/Workspace/Trades/import/registry';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { addressBalanceSats } from '../../../../../../Core/ChainData/observations';
import {
  buildTradeLedger,
  withdrawalAddressQuestions,
} from '../../../../../../Core/Workspace/Trades/ledger';
import type { StatementPath } from '../../../../../../Core/Workspace/Trades/statementPaths';
import type { ProvenanceResult } from '../../../../../../Core/Workspace/Provenance/provenance';
import { ISSUE_TEXT, KIND_NAMES } from '../../../Trades/tradesView';
import type { CompactRecords, GraphLane } from '../explorerContract';

/** Project saved associations only. A reported transaction ID is not a verified trade link. */
export function compactWorkspaceRecords(
  workspace: Workspace,
  lanes: readonly GraphLane[],
  paths: readonly StatementPath[] = [],
  provenance?: ProvenanceResult,
): CompactRecords {
  const nodes: CompactRecords['nodes'] = [];
  const links: CompactRecords['links'] = [];
  const ledger = buildTradeLedger(workspace, provenance);
  const questions = withdrawalAddressQuestions(ledger);
  const rows = new Map(ledger.rows.map((row) => [row.id, row]));
  const palette = ['#1769aa', '#167153', '#7352aa', '#a84748', '#177987', '#985131'];
  const accountColors = new Map(
    workspace.trades?.venueAccounts?.map((account, i) => [
      'record:box:' + account.counterpartyId,
      palette[i % palette.length]!,
    ]),
  );
  const venueColor = (id: string) => {
    if (!accountColors.has(id))
      accountColors.set(id, palette[accountColors.size % palette.length]!);
    return accountColors.get(id)!;
  };
  const names = tradeNames(workspace);
  const parties = new Map(
    workspace.trades?.venueAccounts?.map((a) => [a.id, 'box:' + a.counterpartyId]),
  );
  const ownership = compactAddressOwnership(workspace);
  const scripts = new Map<string, string | undefined>();
  const addressIds = new Map<string, string | undefined>();
  const seen = new Set<string>();
  function add(node: CompactRecords['nodes'][number]) {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    const annotation = node.reference && workspace.annotations.entities[node.reference];
    nodes.push(
      annotation
        ? {
            ...node,
            label: annotation.label || node.label,
            translateLabel: !annotation.label && node.translateLabel,
            note: annotation.note,
            bookmarked: annotation.bookmarked,
          }
        : node,
    );
  }
  for (const lane of lanes) {
    const box = lane.box;
    add({
      id: 'record:' + lane.id,
      kind: box ? 'account' : 'wallet',
      reference: box ? 'party:' + lane.id.slice(4) : 'wallet:' + lane.id,
      label: lane.label,
      detail: box?.incomplete ? box.kindName + ' · partial' : (box?.kindName ?? 'Wallet'),
      color: box ? venueColor('record:' + lane.id) : lane.color,
      sats: lane.box?.balanceSats ?? lane.balanceSats,
      laneId: box ? lane.id : undefined,
    });
  }
  for (const trade of [...(workspace.trades?.entries ?? [])].sort((a, b) =>
    (b.occurredAt ?? '').localeCompare(a.occurredAt ?? ''),
  )) {
    if (trade.kind !== 'deposit' && trade.kind !== 'withdrawal') continue;
    const raw = trade.address;
    if (raw && !scripts.has(raw)) {
      try {
        scripts.set(raw, addressToScriptHash(raw, workspace.network));
      } catch {
        scripts.set(raw, undefined);
      }
    }
    if (!trade.txid && !trade.reportedTxid && !(raw && scripts.get(raw))) continue;
    const id = 'booking:' + trade.id;
    const row = rows.get(trade.id);
    const kind = trade.kind ? KIND_NAMES[trade.kind] : 'Trade';
    const date = trade.occurredAt?.slice(0, 10);
    const account = trade.accountId || (trade.walletId ? undefined : trade.source);
    const accountId =
      account && (parties.has(account) ? 'record:' + parties.get(account) : 'source:' + account);
    add({
      id,
      kind: 'booking',
      venue: {
        id: accountId ?? '',
        section: trade.kind === 'deposit' ? 'in' : 'out',
      },
      reference: id,
      label: kind,
      translateLabel: true,
      occurredAt: row?.occurredAt,
      question: row?.issues.map((issue) => ISSUE_TEXT[issue]).join(' · ') || undefined,
      detail: [trade.source ? 'CSV' : 'Booking', date].filter(Boolean).join(' · '),
      sats: trade.sats,
      bookingId: trade.id,
    });
    if (account && accountId) {
      add({
        id: accountId,
        reference: parties.has(account) ? 'party:' + parties.get(account)!.slice(4) : accountId,
        kind: 'account',
        label: names.account(trade.accountId) || importerById(account)?.label || account,
        detail: 'Statement source',
        color: venueColor(accountId),
      });
      links.push({ from: accountId, to: id, label: 'Booked on account' });
    }
    if (trade.walletId && seen.has('record:' + trade.walletId))
      links.push({ from: id, to: 'record:' + trade.walletId, label: 'Booking wallet' });
    if (trade.txid) links.push({ from: id, to: trade.txid, label: 'Linked transaction' });
    if (!raw) continue;
    if (!addressIds.has(raw)) {
      const script = scripts.get(raw);
      const addressId = script && 'address:' + script;
      addressIds.set(raw, addressId);
      if (addressId && !seen.has(addressId)) {
        const address = canonicalAddress(raw);
        const observations = [
          workspace.chainData.addressBalances?.[address],
          workspace.chainData.addressUtxos?.[address],
        ]
          .filter((o) => o && o.network === workspace.network)
          .sort((a, b) => Date.parse(b!.checkedAt) - Date.parse(a!.checkedAt));
        const balance = observations[0];
        const { imported: _imported, ...owned } = ownership(script!);
        add({
          id: addressId,
          kind: 'address',
          reference: 'addr:' + canonicalAddress(raw),
          label: canonicalAddress(raw),
          ...owned,
          detail: balance ? 'Checked {date}' : 'Balance unchecked',
          detailValues: balance && { date: balance.checkedAt.slice(0, 10) },
          balanceAt: balance?.checkedAt,
          sats: addressBalanceSats(balance),
          question: questions.has(address) ? 'Who owns this withdrawal address?' : undefined,
        });
      }
    }
    const address = addressIds.get(raw);
    if (address)
      links.push({
        from: id,
        to: address,
        label: 'Address on booking',
        bookingFlow:
          trade.kind === 'deposit' ? 'in' : trade.kind === 'withdrawal' ? 'out' : undefined,
      });
  }
  const observed = new Set<string>();
  const pathKeys = new Set<string>();
  for (const path of paths) {
    const from = 'booking:' + path.withdrawal.id,
      to = 'booking:' + path.deposit.id;
    const pathKey = [from, to, ...path.outpoints].join('|');
    if (!seen.has(from) || !seen.has(to) || pathKeys.has(pathKey)) continue;
    pathKeys.add(pathKey);
    observed.add(from + '|' + to);
    links.push({
      from,
      to,
      label: 'Observed spending path between matched statement outputs',
      path: 'chain',
      steps: path.transactions.map((tx, i) => {
        const outpoint = path.outpoints[i];
        const output = tx.vout.find((v) => v.n === Number(outpoint.split(':')[2]));
        return { outpoint, txid: tx.txid, sats: output && sats(output.value) };
      }),
    });
  }
  for (const row of ledger.rows) {
    if (row.kind !== 'withdrawal' || !row.transferPeerId) continue;
    const from = 'booking:' + row.id,
      to = 'booking:' + row.transferPeerId;
    if (seen.has(to) && !observed.has(from + '|' + to))
      links.push({ from, to, label: 'Paired transfer in statements', path: 'statement' });
  }
  return { nodes, links };
}
