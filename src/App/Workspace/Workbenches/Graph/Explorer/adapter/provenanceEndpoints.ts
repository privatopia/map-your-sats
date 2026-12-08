import type {
  ProvenanceResult,
  ProvenanceStatus,
} from '../../../../../../Core/Workspace/Provenance/provenance';
import type { PossibleOwnWalletResult } from '../../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import { BRIDGE_PROVIDER_NAMES } from '../../../../../../Core/Workspace/Annotations/bridges';
import { t } from '../../../../../i18n';
import { outpointReference } from '../../../../../../Core/Workspace/entityReferences';
import { provenanceStatusColor } from '../../../../../Controls/Display/provenanceStatus';
import { ownWalletConfidence } from '../../../ownWalletSuggestions';
import type { ColorTheme } from '../../../../../colorTheme';
import type {
  GraphEndpoint,
  GraphEndpoints,
  GraphOpenEnd,
  GraphOwnPorts,
  GraphTx,
  ProvenanceEdgeClass,
} from '../explorerContract';
import { classifyOutput, combineClassifications, edgeClassOf } from './outputClassification';

/** How Flow names a suggested own wallet at either end. */
export const POSSIBLE_OWN_WALLET = 'Possibly your wallet';

interface EndpointContext {
  theme: ColorTheme;
  /** Colour of coins outside the wallets, or of unknown class. */
  outside: string;
  possible?: PossibleOwnWalletResult;
  /** Own accounts drawn as lanes, and the transactions that pay into or out of one. */
  boxes?: {
    ids: ReadonlySet<string>;
    deposits: ReadonlySet<string>;
    withdrawals: ReadonlySet<string>;
  };
}

function classColor(status: ProvenanceStatus | undefined, ctx: EndpointContext) {
  return status ? provenanceStatusColor(status, ctx.theme) : ctx.outside;
}

const edgeClass = (status: ProvenanceStatus | undefined): ProvenanceEdgeClass =>
  status ? edgeClassOf(status) : 'outside';

/** A counterparty's name, marked for privacy mode, or the generic copy when it has none. */
const nameOrCopy = (name: string | undefined, copy: string) =>
  name !== undefined ? { label: name, named: true } : { label: copy };

/** Split `total` over `n` parts that add up exactly. */
const split = (total: number, n: number, i: number) =>
  Math.floor(total / n) + (i < total % n ? 1 : 0);

/**
 * Sources and destinations of every wallet transaction, for the In and Out bands, from one
 * provenance snapshot. Sources are an inflow's senders; destinations are an outflow's payable
 * outputs to the outside. A confirmed link (Boltz, SideSwap) becomes a swap link between the
 * outflow and the inflow; a suggested own wallet is an unknown end with its suggestion;
 * CoinJoin participants' outputs share one destination.
 */
export function createEndpointIndex(
  result: ProvenanceResult,
  ctx: EndpointContext,
): (txid: string) => GraphEndpoints | undefined {
  // Linked outflow outputs and the inflow each one came back through
  const linkedInflow = new Map<string, string>();
  for (const bridge of result.bridges.values())
    if (bridge.kind === 'link')
      for (const outputId of bridge.fundingOutputIds)
        linkedInflow.set(outputId, bridge.transactionId);
  const linkOf = (inflowTxid: string) => {
    const bridge = result.bridges.get(inflowTxid)!;
    return {
      id: bridge.bridgeId ?? `link:${inflowTxid}`,
      kind: 'swap' as const,
      label: t(BRIDGE_PROVIDER_NAMES[bridge.provider ?? 'other']),
    };
  };
  const cache = new Map<string, GraphEndpoints | undefined>();

  const compute = (txid: string): GraphEndpoints | undefined => {
    const transaction = result.transactions.get(txid);
    if (!transaction) return undefined;
    const cluster = ctx.possible?.byTransaction.get(txid);
    const suggestion = cluster && {
      suggestion: { id: cluster.id, confidence: ownWalletConfidence(cluster.score) },
      link: { id: `own:${cluster.id}`, kind: 'own-wallet' as const, label: POSSIBLE_OWN_WALLET },
    };
    const sources: GraphEndpoint[] = [];
    const destinations: GraphEndpoint[] = [];

    if (transaction.kind === 'inflow') {
      const own = transaction.ownOutputIds.flatMap((id) => result.outputs.get(id) ?? []);
      const total = own.reduce((sum, output) => sum + output.valueSats, 0);
      const status = own.length
        ? combineClassifications(own.map((output) => classifyOutput(result, txid, output.vout)))
            .status
        : undefined;
      const base = { status: edgeClass(status), color: classColor(status, ctx) };
      const bridge = result.bridges.get(txid);
      const named = transaction.senderSourceIds.flatMap((id) => {
        const source = result.sources.get(id);
        return source?.kind === 'label' ? [source] : [];
      });
      const endsHere = cluster?.paths.some((path) => path.transactionIds.at(-1) === txid);
      if (bridge?.kind === 'link') {
        const link = linkOf(txid);
        sources.push({
          id: `${txid}:link`,
          label: link.label,
          ...base,
          amountSats: total,
          unknown: false,
          link,
        });
      } else if (transaction.assignedSenderIds.length) {
        const ids = transaction.assignedSenderIds;
        ids.forEach((partyId, i) =>
          sources.push({
            id: `${txid}:party:${partyId}`,
            ...nameOrCopy(result.sources.get(`party:${partyId}`)?.name, t('Sender')),
            ...base,
            amountSats: split(total, ids.length, i),
            unknown: false,
            counterpartyId: partyId,
          }),
        );
      } else if (named.length) {
        named.forEach((source, i) =>
          sources.push({
            id: `${txid}:${source.id}`,
            label: source.name,
            named: true,
            ...base,
            amountSats: split(total, named.length, i),
            unknown: false,
          }),
        );
      } else if (transaction.coinbase) {
        sources.push({
          id: `${txid}:coinbase`,
          label: t('New coins (coinbase)'),
          ...base,
          amountSats: total,
          unknown: false,
        });
      } else {
        sources.push({
          id: `${txid}:unknown`,
          label: '',
          ...base,
          amountSats: total,
          unknown: true,
          ...(endsHere ? suggestion : {}),
        });
      }
    }

    if (transaction.ownInputIds.length) {
      // The output a suggested own wallet received, when this transaction starts its path
      const suggestedVouts = new Set(
        (cluster?.paths ?? []).flatMap((path) =>
          path.transactionIds[0] === txid && path.hops[0]?.fundingTxid === txid
            ? [path.hops[0].vout]
            : [],
        ),
      );
      let coinJoin: GraphEndpoint | undefined;
      let participants = 0;
      for (const output of transaction.externalOutputs) {
        if (!output.payable) continue;
        const status = classifyOutput(result, txid, output.vout).status;
        const base = { status: edgeClass(status), color: classColor(status, ctx) };
        const inflow = output.bridged === 'link' ? linkedInflow.get(output.outputId) : undefined;
        if (inflow) {
          const link = linkOf(inflow);
          destinations.push({
            id: output.outputId,
            label: link.label,
            ...base,
            amountSats: output.valueSats,
            unknown: false,
            link,
          });
        } else if (output.recipientIds.length) {
          output.recipientIds.forEach((partyId, i) =>
            destinations.push({
              id: `${output.outputId}:${partyId}`,
              ...nameOrCopy(
                (result.recipients.get(partyId) ?? result.deposits.get(partyId))?.name,
                t('Recipient'),
              ),
              ...base,
              amountSats: split(output.valueSats, output.recipientIds.length, i),
              unknown: false,
              counterpartyId: partyId,
            }),
          );
        } else if (transaction.likelyCoinJoin) {
          // Other participants' outputs: one chip, not a row of unknowns
          participants++;
          if (coinJoin) coinJoin.amountSats += output.valueSats;
          else {
            coinJoin = {
              id: `${txid}:coinjoin`,
              label: '',
              ...base,
              amountSats: output.valueSats,
              unknown: false,
            };
            destinations.push(coinJoin);
          }
          coinJoin.label = t('CoinJoin participants ({count})', { count: participants });
        } else {
          destinations.push({
            id: output.outputId,
            label: '',
            ...base,
            amountSats: output.valueSats,
            unknown: true,
            ...(suggestedVouts.has(output.vout) ? suggestion : {}),
          });
        }
      }
    }
    // An end that is a box lane connects to the lane instead of showing a chip
    const boxes = ctx.boxes;
    const inBox = (endpoint: GraphEndpoint) =>
      endpoint.link?.kind === 'swap' ||
      (endpoint.counterpartyId !== undefined && !!boxes?.ids.has(endpoint.counterpartyId));
    if (boxes?.withdrawals.has(txid))
      sources.splice(0, sources.length, ...sources.filter((e) => !inBox(e)));
    if (boxes?.deposits.has(txid))
      destinations.splice(0, destinations.length, ...destinations.filter((e) => !inBox(e)));
    return sources.length || destinations.length ? { sources, destinations } : undefined;
  };

  return (txid) => {
    const id = txid.toLowerCase();
    if (!cache.has(id)) cache.set(id, compute(id));
    return cache.get(id);
  };
}

/** Own outputs with positive evidence of being unspent (a coin check), per transaction. */
export function createOpenEndIndex(
  result: ProvenanceResult,
  theme: ColorTheme,
): (txid: string) => readonly GraphOpenEnd[] | undefined {
  const byTx = new Map<string, GraphOpenEnd[]>();
  for (const coin of result.coins) {
    if (coin.spendState !== 'unspent-at-check') continue;
    const list = byTx.get(coin.transactionId) ?? [];
    list.push({
      vout: coin.vout,
      amountSats: coin.valueSats,
      color: provenanceStatusColor(coin.status, theme),
    });
    byTx.set(coin.transactionId, list);
  }
  return (txid) => byTx.get(txid.toLowerCase());
}

/**
 * A wallet's current balance, only when every one of its coins has positive evidence of being
 * unspent; a coin with an unknown spend status makes the balance unknown.
 */
export function walletBalances(result: ProvenanceResult): Map<string, number | undefined> {
  const balances = new Map<string, number | undefined>();
  for (const coin of result.coins)
    for (const walletId of coin.walletIds) {
      if (balances.has(walletId) && balances.get(walletId) === undefined) continue;
      balances.set(
        walletId,
        coin.spendState === 'unspent-at-check'
          ? (balances.get(walletId) ?? 0) + coin.valueSats
          : undefined,
      );
    }
  return balances;
}

/** The user's own inputs and outputs of a transaction. */
export function provenanceOwnPorts(
  result: ProvenanceResult,
  txid: string,
  tx: GraphTx,
): GraphOwnPorts | undefined {
  const id = txid.toLowerCase();
  if (!result.transactions.has(id)) return undefined;
  const inputs = tx.vin.flatMap((vin, i) =>
    !vin.is_coinbase && result.outputs.has(outpointReference(vin.txid.toLowerCase(), vin.vout))
      ? [i]
      : [],
  );
  const outputs = tx.vout.flatMap((_, i) =>
    result.outputs.has(outpointReference(id, i)) ? [i] : [],
  );
  return { inputs, outputs };
}
