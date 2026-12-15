import { counterpartyReference } from '../annotationReferences';
import type { Workspace } from '../workspace';
import {
  MAX_LIGHTNING_EXPLANATIONS,
  lightningEntryKey,
  lightningExplanationSchema,
  validateLightningRecords,
  type LightningEntryRef,
  type LightningExplanation,
  type LightningRecords,
} from './lightningRecords';

/**
 * The user's answers for single Lightning entries (version 11): who sent a receipt, and where
 * a payment went. Provenance reads them (`Provenance/lightningPools.ts`): a named sender is a
 * source of the account, a sender or recipient that is an own account is a transfer between
 * the two, and a recipient is reached by what the account held. "Sent to someone else" is for
 * tax (a disposal suggestion, W10). Each edit is one undoable workspace update.
 */

export type LightningAnswer =
  { senderId: string } | { recipientId?: string; sentToSomeoneElse?: boolean };

/** Version 11 records that outlive the last ledger: the threshold, answers and transfers. */
export const keepsLightningRecords = (
  lightning: Pick<LightningRecords, 'settings' | 'explanations' | 'transfers'>,
): boolean =>
  lightning.settings?.ignoreBelowEur !== undefined ||
  !!lightning.explanations?.length ||
  !!lightning.transfers?.length;

const canonical = (ref: LightningEntryRef): LightningEntryRef => ({
  counterpartyId: counterpartyReference(ref.counterpartyId).slice(6),
  entryId: ref.entryId,
});

function withExplanations(workspace: Workspace, explanations: LightningExplanation[]): Workspace {
  if (explanations.length > MAX_LIGHTNING_EXPLANATIONS)
    throw new Error(
      `A workspace keeps at most ${MAX_LIGHTNING_EXPLANATIONS.toLocaleString('en-US')} Lightning answers.`,
    );
  const { explanations: _previous, ...rest } = workspace.lightning ?? { ledgers: [] };
  const lightning: LightningRecords = explanations.length ? { ...rest, explanations } : rest;
  const ids = new Set((workspace.counterparties?.definitions ?? []).map((party) => party.id));
  validateLightningRecords(lightning, ids);
  return { ...workspace, lightning };
}

/**
 * Answer one or more entries the same way ("all from this sender"), replacing earlier answers
 * for them. Every entry must exist; a sender fits only receipts, a recipient or "someone else"
 * only payments; named counterparties must be part of the workspace.
 */
export function explainLightningEntries(
  workspace: Workspace,
  refs: readonly LightningEntryRef[],
  answer: LightningAnswer,
): Workspace {
  if (!refs.length) return workspace;
  const parties = new Set((workspace.counterparties?.definitions ?? []).map((party) => party.id));
  const named =
    'senderId' in answer ? [answer.senderId] : answer.recipientId ? [answer.recipientId] : [];
  for (const id of named)
    if (!parties.has(counterpartyReference(id).slice(6)))
      throw new Error('That counterparty is no longer part of this workspace.');
  const entries = new Map<string, number>();
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries)
      entries.set(
        lightningEntryKey({ counterpartyId: ledger.counterpartyId, entryId: entry.id }),
        entry.msat,
      );
  const answers = new Map(
    (workspace.lightning?.explanations ?? []).map((item) => [lightningEntryKey(item), item]),
  );
  for (const original of refs) {
    const ref = canonical(original);
    const msat = entries.get(lightningEntryKey(ref));
    if (msat === undefined) throw new Error('That Lightning entry is no longer in its ledger.');
    const explanation = lightningExplanationSchema.parse({
      ...ref,
      ...('senderId' in answer
        ? { senderId: answer.senderId }
        : {
            ...(answer.recipientId !== undefined ? { recipientId: answer.recipientId } : {}),
            ...(answer.sentToSomeoneElse !== undefined
              ? { sentToSomeoneElse: answer.sentToSomeoneElse }
              : {}),
          }),
    }) as LightningExplanation;
    if (explanation.senderId !== undefined ? msat <= 0 : msat >= 0)
      throw new Error(
        explanation.senderId !== undefined
          ? 'Only a receipt has a sender.'
          : 'Only a payment has a recipient.',
      );
    answers.set(lightningEntryKey(ref), explanation);
  }
  return withExplanations(workspace, [...answers.values()]);
}

/** Answer one entry; see `explainLightningEntries`. */
export const explainLightningEntry = (
  workspace: Workspace,
  ref: LightningEntryRef,
  answer: LightningAnswer,
): Workspace => explainLightningEntries(workspace, [ref], answer);

/** Remove the answers for these entries: they ask again unless small. */
export function clearLightningExplanations(
  workspace: Workspace,
  refs: readonly LightningEntryRef[],
): Workspace {
  const keys = new Set(refs.map((ref) => lightningEntryKey(canonical(ref))));
  const current = workspace.lightning?.explanations ?? [];
  const next = current.filter((item) => !keys.has(lightningEntryKey(item)));
  return next.length === current.length ? workspace : withExplanations(workspace, next);
}
