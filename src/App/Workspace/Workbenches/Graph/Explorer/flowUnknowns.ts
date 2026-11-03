import type { ProvenanceResult } from '../../../../../Core/Workspace/Provenance/provenance';
import { provenanceAttention } from '../../../../../Core/Workspace/Provenance/attention';
import type { PossibleOwnWalletResult } from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';

/**
 * What Flow asks the user about, in time order: transactions with a question, and the ends of
 * undecided possible own wallets. Both are worked through with Next unknown.
 */
export function flowUnknowns(
  result: ProvenanceResult,
  possible: PossibleOwnWalletResult | undefined,
): string[] {
  const asked = new Set(provenanceAttention(result).questions);
  for (const txid of possible?.byTransaction.keys() ?? []) asked.add(txid);
  const order = [...result.transactions.keys()];
  return [
    ...order.filter((txid) => asked.has(txid)),
    ...[...asked].filter((txid) => !result.transactions.has(txid)).sort(),
  ];
}

/**
 * The unknown after (or before, with `step` -1) `current`, wrapping around. A `current` that
 * needs nothing any more continues from its place in time; without one it starts at the first
 * (or last) unknown.
 */
export function adjacentUnknown(
  result: ProvenanceResult,
  unknowns: readonly string[],
  current: string | undefined,
  step: 1 | -1,
): string | undefined {
  if (!unknowns.length) return undefined;
  const index = current ? unknowns.indexOf(current) : -1;
  if (index >= 0) return unknowns[(index + step + unknowns.length) % unknowns.length];
  const order = [...result.transactions.keys()];
  const position = current ? order.indexOf(current) : -1;
  if (position < 0) return step === 1 ? unknowns[0] : unknowns.at(-1);
  const rank = new Map(order.map((txid, i) => [txid, i]));
  const at = (txid: string) => rank.get(txid) ?? Number.POSITIVE_INFINITY;
  return step === 1
    ? (unknowns.find((txid) => at(txid) > position) ?? unknowns[0])
    : ([...unknowns].reverse().find((txid) => at(txid) < position) ?? unknowns.at(-1));
}
