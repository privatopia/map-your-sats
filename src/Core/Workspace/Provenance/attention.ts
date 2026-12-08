import type { ProvenanceResult } from './provenance';

/**
 * What a transaction still needs from the user, derived from one provenance result. A question
 * is missing information the user can supply by labelling (a sender, a recipient, a class); a
 * warning is something that happened to the coins and cannot be labelled away.
 */
export type AttentionKind = 'question' | 'warning';

export type AttentionReason =
  /** An inflow without a sender (it may also lack a class). */
  | 'inflow-sender'
  /** An inflow with a sender but no KYC or noKYC class. */
  | 'inflow-class'
  /** A withdrawal from an own account before anything was paid into it, with no class. */
  | 'empty-pool'
  /** A linked inflow whose linked payment is not loaded, left without a class. */
  | 'unresolved-link'
  /** An outflow paying an outside address without a recipient. */
  | 'outflow-recipient'
  /** KYC and noKYC coins combined for the first time. */
  | 'contamination'
  /** noKYC coins paid to a KYC venue. */
  | 'disclosure';

export interface AttentionItem {
  kind: AttentionKind;
  reason: AttentionReason;
  /** Accessible name of the marker, e.g. "Needs information: who sent this?". */
  label: string;
  /** Counterparty names the label mentions, so a caller can rebuild it with `attentionLabel`. */
  counterparties: readonly string[];
}

export interface ProvenanceAttention {
  /** Items per txid; questions first. Transactions needing nothing are absent. */
  byTransaction: ReadonlyMap<string, readonly AttentionItem[]>;
  /** Transactions with a question, in time order (the result's processing order). */
  questions: readonly string[];
}

const INFLOW_REASONS: ReadonlySet<AttentionReason> = new Set([
  'inflow-sender',
  'inflow-class',
  'empty-pool',
  'unresolved-link',
]);

/** Whether a question asks where coins came from (an inflow) rather than where they went. */
export function isInflowReason(reason: AttentionReason): boolean {
  return INFLOW_REASONS.has(reason);
}

function counterpartyNames(result: ProvenanceResult, ids: readonly string[]): string[] {
  return ids.flatMap((id) => result.sources.get(`party:${id}`)?.name ?? []);
}

/**
 * The marker's accessible name with its counterparty names passed through `formatName`, for
 * example to hide them on screen. Other items keep their fixed label.
 */
export function attentionLabel(
  item: Pick<AttentionItem, 'reason' | 'label' | 'counterparties'>,
  formatName: (name: string) => string = (name) => name,
): string {
  const names = item.counterparties.length
    ? item.counterparties.map(formatName).join(', ')
    : 'the account';
  if (item.reason === 'empty-pool')
    return `Needs information: nothing was paid into ${names} before this withdrawal. Was it KYC or noKYC?`;
  if (item.reason === 'disclosure')
    return `Warning: noKYC coins were sent to ${names}, a KYC service`;
  return item.label;
}

const named = (
  kind: AttentionKind,
  reason: AttentionReason,
  counterparties: readonly string[],
): AttentionItem => {
  const item = { kind, reason, label: '', counterparties };
  return { ...item, label: attentionLabel(item) };
};

const cache = new WeakMap<ProvenanceResult, ProvenanceAttention>();

/** Attention items for every wallet transaction of `result`. Memoized per result. */
export function provenanceAttention(result: ProvenanceResult): ProvenanceAttention {
  const cached = cache.get(result);
  if (cached) return cached;
  const items = new Map<string, AttentionItem[]>();
  const add = (txid: string, item: AttentionItem) => {
    const list = items.get(txid) ?? [];
    if (!list.some((existing) => existing.reason === item.reason)) list.push(item);
    items.set(txid, list);
  };
  for (const row of result.worklists.inflows) {
    const bridge = result.bridges.get(row.transactionId);
    if (row.missingSender)
      add(row.transactionId, {
        kind: 'question',
        reason: 'inflow-sender',
        label: 'Needs information: who sent this?',
        counterparties: [],
      });
    else if (bridge?.kind === 'link')
      add(row.transactionId, {
        kind: 'question',
        reason: 'unresolved-link',
        label: 'Needs information: the linked payment is not loaded. Was this KYC or noKYC?',
        counterparties: [],
      });
    else if (bridge?.emptyPoolIds.length)
      add(
        row.transactionId,
        named('question', 'empty-pool', counterpartyNames(result, bridge.emptyPoolIds)),
      );
    else if (row.missingClassification)
      add(row.transactionId, {
        kind: 'question',
        reason: 'inflow-class',
        label: 'Needs information: was this KYC or noKYC?',
        counterparties: [],
      });
  }
  for (const row of result.worklists.outflows)
    add(row.transactionId, {
      kind: 'question',
      reason: 'outflow-recipient',
      label: 'Needs information: who received this?',
      counterparties: [],
    });
  for (const event of result.contaminationEvents)
    add(event.transactionId, {
      kind: 'warning',
      reason: 'contamination',
      label: 'Warning: KYC and noKYC coins were combined here',
      counterparties: [],
    });
  for (const event of result.disclosureEvents)
    add(
      event.transactionId,
      named('warning', 'disclosure', counterpartyNames(result, event.counterpartyIds)),
    );
  const byTransaction = new Map<string, readonly AttentionItem[]>();
  const questions: string[] = [];
  // Processing order is time order; transactions outside it (none today) go last.
  const ordered = [
    ...[...result.transactions.keys()].filter((txid) => items.has(txid)),
    ...[...items.keys()].filter((txid) => !result.transactions.has(txid)).sort(),
  ];
  for (const txid of ordered) {
    const list = items
      .get(txid)!
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'question' ? -1 : 1));
    byTransaction.set(txid, list);
    if (list[0]?.kind === 'question') questions.push(txid);
  }
  const attention = { byTransaction, questions };
  cache.set(result, attention);
  return attention;
}

/**
 * The question to visit after (or before, with `step` -1) `current` in time order, wrapping
 * around. A labelled `current` continues from its place in time; without one it starts at the
 * first (or last) question.
 */
export function adjacentQuestion(
  result: ProvenanceResult,
  current: string | undefined,
  step: 1 | -1,
): string | undefined {
  const { questions } = provenanceAttention(result);
  if (!questions.length) return undefined;
  const index = current ? questions.indexOf(current) : -1;
  if (index >= 0) return questions[(index + step + questions.length) % questions.length];
  const order = [...result.transactions.keys()];
  const position = current ? order.indexOf(current) : -1;
  if (position < 0) return step === 1 ? questions[0] : questions.at(-1);
  const rank = new Map(order.map((txid, i) => [txid, i]));
  const at = (txid: string) => rank.get(txid) ?? Number.POSITIVE_INFINITY;
  return step === 1
    ? (questions.find((txid) => at(txid) > position) ?? questions[0])
    : ([...questions].reverse().find((txid) => at(txid) < position) ?? questions.at(-1));
}
