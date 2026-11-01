import { applyBatchTag, createBatchTag, planBatchTag } from '../Annotations/batchMetadata';
import type { Workspace } from '../workspace';
import { classifyProvenanceTag } from './provenance';

export type ProvenanceClass = 'kyc' | 'noKyc';

const DEFAULT_NAMES: Record<ProvenanceClass, string> = { kyc: 'KYC', noKyc: 'noKYC' };

/** Which classes every one of the records directly carries. */
export function provenanceClassesOf(
  workspace: Pick<Workspace, 'annotations'>,
  ids: readonly string[],
): Record<ProvenanceClass, boolean> {
  const result = { kyc: ids.length > 0, noKyc: ids.length > 0 };
  for (const kind of ['kyc', 'noKyc'] as const) {
    const members = new Set(
      (workspace.annotations.tags ?? [])
        .filter((tag) => classifyProvenanceTag(tag.name) === kind)
        .flatMap((tag) => tag.nodeIds),
    );
    result[kind] &&= ids.every((id) => members.has(id));
  }
  return result;
}

/**
 * Classify records as KYC or noKYC in one update, removing the opposite class from them.
 * `undefined` removes both. Reuses an existing matching tag (`PROVENANCE_TAG_CLASSES`) and
 * creates `KYC` / `noKYC` with the given color only when none exists.
 */
export function setProvenanceClass(
  workspace: Workspace,
  ids: readonly string[],
  kind: ProvenanceClass | undefined,
  colors: Record<ProvenanceClass, string>,
): Workspace {
  let next = workspace;
  for (const tag of workspace.annotations.tags ?? []) {
    const tagKind = classifyProvenanceTag(tag.name);
    if (tagKind && tagKind !== kind && planBatchTag(next, ids, tag.id, false).targets.length)
      next = applyBatchTag(next, ids, tag.id, false);
  }
  if (!kind) return next;
  const existing = (next.annotations.tags ?? []).find(
    (tag) => classifyProvenanceTag(tag.name) === kind,
  );
  if (!existing)
    return createBatchTag(next, { name: DEFAULT_NAMES[kind], color: colors[kind] }, ids);
  return planBatchTag(next, ids, existing.id, true).targets.length
    ? applyBatchTag(next, ids, existing.id, true)
    : next;
}
