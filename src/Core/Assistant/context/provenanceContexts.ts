import { provenanceAttention } from '../../Workspace/Provenance/attention';
import type { PossibleOwnWalletResult } from '../../Workspace/Provenance/possibleOwnWallets';
import { computeProvenance, type ProvenanceResult } from '../../Workspace/Provenance/provenance';
import type { Workspace } from '../../Workspace/workspace';
import {
  ASSISTANT_LABEL_QUESTIONS,
  MAX_PACKET_FINDINGS,
  MAX_PACKET_IOS,
  MAX_PACKET_RELATED,
  type AssistantFinding,
  type AssistantLabelQuestion,
  type AssistantTransactionFacts,
} from '../contextPacket';
import { finishAssistantPacket, AssistantContextError, type AssistantBuiltContext } from './packet';
import { AssistantPlaceholders } from './placeholders';
import { assistantWorkspaceSecrets, type AssistantKnownSecret } from './redactor';
import {
  assistantTierPolicy,
  resolveAssistantChoices,
  type AssistantContextChoices,
  type AssistantProviderPrivacy,
} from './tierPolicy';
import { AssistantFactsBuilder, MAX_RELATED_IOS, MAX_SUBJECT_IOS } from './transactionFacts';

const MAX_QUESTION = 1_900;

/** What every workspace-based builder takes. */
export interface AssistantWorkspaceContextInput {
  workspace: Workspace;
  provider: AssistantProviderPrivacy;
  choices?: AssistantContextChoices;
  /** Text the user typed for this request. */
  question?: string;
  /** The provenance result of this workspace snapshot, when the caller has it. */
  provenance?: ProvenanceResult;
  /** Secrets the caller knows beyond the workspace's own, such as the provider's API key and
   * backend URLs. */
  secrets?: readonly AssistantKnownSecret[];
}

function setup(input: AssistantWorkspaceContextInput) {
  const policy = assistantTierPolicy(input.provider);
  const choices = resolveAssistantChoices(policy, input.choices);
  const placeholders = new AssistantPlaceholders();
  const provenance = input.provenance ?? computeProvenance(input.workspace);
  const facts = new AssistantFactsBuilder(input.workspace, provenance, placeholders, choices);
  const secrets = [...assistantWorkspaceSecrets(input.workspace), ...(input.secrets ?? [])];
  return { policy, choices, placeholders, provenance, facts, secrets };
}

const subject = (facts: AssistantFactsBuilder, txid: string): AssistantTransactionFacts => {
  // Allocated first, so the transaction asked about is always T1.
  const transaction = facts.transaction(txid, Math.min(MAX_SUBJECT_IOS, MAX_PACKET_IOS));
  if (!transaction)
    throw new AssistantContextError('transaction-not-found', 'This transaction is not loaded.');
  return transaction;
};

/** Loaded transactions that funded the inputs of `txid`, in input order. */
function parents(workspace: Workspace, txid: string): string[] {
  const bitcoin = workspace.chainData.transactions[txid];
  const liquid = workspace.chainData.liquid?.transactions[txid];
  const ids = [
    ...(bitcoin?.vin.flatMap((input) => input.txid ?? []) ?? []),
    ...(liquid?.vin.map((input) => input.txid) ?? []),
  ];
  return ids.filter(
    (id) => workspace.chainData.transactions[id] || workspace.chainData.liquid?.transactions[id],
  );
}

/** Loaded transactions that spend outputs of `txid`. */
function children(workspace: Workspace, txid: string): string[] {
  const found: string[] = [];
  for (const transaction of Object.values(workspace.chainData.transactions))
    if (transaction.vin.some((input) => input.txid === txid)) found.push(transaction.txid);
  return found.sort();
}

function related(
  facts: AssistantFactsBuilder,
  txid: string,
  candidates: readonly string[],
): AssistantTransactionFacts[] {
  const seen = new Set([txid]);
  const result: AssistantTransactionFacts[] = [];
  for (const id of candidates) {
    if (seen.has(id) || result.length >= MAX_PACKET_RELATED) continue;
    seen.add(id);
    const transaction = facts.transaction(id, MAX_RELATED_IOS);
    if (transaction) result.push(transaction);
  }
  return result;
}

/** The worklist questions open for a transaction, in the order the worklists ask them. */
export function openLabelQuestions(
  provenance: ProvenanceResult,
  txid: string,
): AssistantLabelQuestion[] {
  const items = provenanceAttention(provenance).byTransaction.get(txid) ?? [];
  return items.flatMap((item) =>
    (ASSISTANT_LABEL_QUESTIONS as readonly string[]).includes(item.reason)
      ? [item.reason as AssistantLabelQuestion]
      : [],
  );
}

export interface LabelSuggestionInput extends AssistantWorkspaceContextInput {
  txid: string;
  /** The worklist question to answer; the transaction's first open one when absent. */
  labelQuestion?: AssistantLabelQuestion;
}

/**
 * Context for a label or source suggestion on a Provenance worklist item: the transaction,
 * the transactions that funded it (or, for a payment, those that spent its outputs), the
 * bridge payments an own-account or linked inflow came from, and the user's counterparties.
 */
export function buildLabelSuggestionContext(
  input: LabelSuggestionInput,
): AssistantBuiltContext<'label-suggestion'> {
  const { policy, choices, placeholders, provenance, facts, secrets } = setup(input);
  const open = openLabelQuestions(provenance, input.txid);
  const question = input.labelQuestion ?? open[0];
  if (!question || !open.includes(question))
    throw new AssistantContextError(
      'no-open-question',
      'This transaction has no open question of this kind.',
    );
  const transaction = subject(facts, input.txid);
  const bridge = provenance.bridges.get(input.txid);
  const neighbours =
    question === 'outflow-recipient'
      ? children(input.workspace, input.txid)
      : [...(bridge?.fundingTransactionIds ?? []), ...parents(input.workspace, input.txid)];
  const relatedFacts = related(facts, input.txid, neighbours);
  const userQuestion = facts.text(input.question, MAX_QUESTION);
  return finishAssistantPacket({
    policy,
    choices,
    placeholders,
    secrets,
    precision: true,
    question: userQuestion,
    context: {
      feature: 'label-suggestion',
      question,
      transaction,
      related: relatedFacts,
      counterparties: facts.counterparties(),
    },
  });
}

/** Output placeholders for `out:<txid>:<vout>` IDs, within the packet bound. */
const outputRefs = (placeholders: AssistantPlaceholders, ids: readonly string[]) =>
  ids.slice(0, MAX_PACKET_IOS).flatMap((id) => {
    const match = /^out:([0-9a-f]{64}):(\d+)$/.exec(id);
    return match ? [placeholders.output(match[1], Number(match[2]))] : [];
  });

export interface UnknownSourceInput extends AssistantWorkspaceContextInput {
  txid: string;
  /** Possible own wallets of this workspace snapshot, when the caller has them. */
  possibleOwnWallets?: PossibleOwnWalletResult;
}

/**
 * Context for explaining what the app derived about one wallet transaction: co-spent
 * outside inputs, a possible own wallet, a CoinJoin shape, missing history, a linked payment
 * that is not loaded, or an inflow without a sender.
 */
export function buildUnknownSourceContext(
  input: UnknownSourceInput,
): AssistantBuiltContext<'unknown-source'> {
  const { policy, choices, placeholders, provenance, facts, secrets } = setup(input);
  const derived = provenance.transactions.get(input.txid);
  if (!derived)
    throw new AssistantContextError(
      'transaction-not-found',
      'This transaction does not touch a wallet of this workspace.',
    );
  const transaction = subject(facts, input.txid);
  const self = transaction.ref;
  const bridge = provenance.bridges.get(input.txid);
  const findings: AssistantFinding[] = [];
  if (derived.ownInputIds.length && derived.foreignInputIds.length)
    findings.push({
      kind: 'co-spent-outside-inputs',
      refs: outputRefs(placeholders, derived.foreignInputIds),
      count: derived.foreignInputIds.length,
    });
  const ownWallet = input.possibleOwnWallets?.byTransaction.get(input.txid);
  if (ownWallet)
    findings.push({
      kind: 'possible-own-wallet',
      refs: ownWallet.addresses
        .slice(0, MAX_PACKET_IOS)
        .map((address) => placeholders.address(address)),
      count: ownWallet.addresses.length,
    });
  if (derived.likelyCoinJoin) findings.push({ kind: 'coinjoin-shape', refs: [self] });
  if (derived.unknownInputCount > 0 || derived.incomplete)
    findings.push({
      kind: 'missing-history',
      refs: [self],
      ...(derived.unknownInputCount > 0 && { count: derived.unknownInputCount }),
    });
  if (bridge?.kind === 'link' && bridge.incomplete)
    findings.push({
      kind: 'linked-payment-missing',
      refs: outputRefs(placeholders, bridge.fundingOutputIds),
      count: bridge.fundingOutputIds.length,
    });
  if (
    provenance.worklists.inflows.some(
      (row) => row.transactionId === input.txid && row.missingSender,
    )
  )
    findings.push({ kind: 'no-sender', refs: [self] });
  const relatedFacts = related(facts, input.txid, [
    ...(bridge?.fundingTransactionIds ?? []),
    ...parents(input.workspace, input.txid),
    ...(ownWallet?.transactionIds ?? []),
  ]);
  // Assigned senders lead the counterparty list.
  for (const id of derived.assignedSenderIds) facts.counterpartyRef(id);
  return finishAssistantPacket({
    policy,
    choices,
    placeholders,
    secrets,
    precision: true,
    question: facts.text(input.question, MAX_QUESTION),
    context: {
      feature: 'unknown-source',
      transaction,
      related: relatedFacts,
      findings: findings.slice(0, MAX_PACKET_FINDINGS),
      counterparties: facts.counterparties(),
    },
  });
}
