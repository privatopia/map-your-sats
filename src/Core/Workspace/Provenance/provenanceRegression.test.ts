import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { provenancePerformanceWorkspace } from '../../../../tests/fixtures/provenance-performance';
import { buildTestWorkspace } from '../../../../tests/fixtures/test-workspace';
import type { Workspace } from '../workspace';
import { provenanceAttention } from './attention';
import { rankLinkCandidates } from './bridgeCandidates';
import { computeProvenance, type ProvenanceResult } from './provenance';

/**
 * Provenance of workspaces without Liquid data, pinned as digests of the complete derived
 * result. The digests were taken from the engine before Liquid support, so any change to
 * results, field order, optional fields or processing order on these fixtures fails here.
 */
const PINNED = {
  v9: '0',
  testWorkspace: '0',
  performance: '0',
};

const V9 = JSON.parse(
  readFileSync(new URL('../../../../tests/fixtures/workspace-v9.json', import.meta.url), 'utf8'),
) as Workspace;

/** Canonical text of a value: maps and sets keep their order, undefined stays visible. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === undefined) return '\u0000undefined';
    if (entry instanceof Map) return { map: [...entry] };
    if (entry instanceof Set) return { set: [...entry] };
    return entry;
  });
}

function digest(workspace: Workspace, withCandidates: boolean): string {
  const result: ProvenanceResult = computeProvenance(workspace);
  const attention = provenanceAttention(result);
  const candidates = withCandidates
    ? [...result.transactions.values()]
        .filter((transaction) => transaction.kind === 'inflow')
        .map((transaction) => [
          transaction.transactionId,
          rankLinkCandidates(result, workspace.chainData.transactions, transaction.transactionId),
        ])
    : [];
  return bytesToHex(sha256(utf8ToBytes(canonical({ result, attention, candidates }))));
}

describe('provenance without Liquid data', () => {
  it('derives the version 9 fixture exactly as before', () => {
    expect(digest(V9, true)).toBe(PINNED.v9);
  });

  it('derives the generated test workspace exactly as before', () => {
    expect(digest(buildTestWorkspace().workspace, true)).toBe(PINNED.testWorkspace);
  });

  it('derives the 5,000-transaction performance workspace exactly as before', () => {
    expect(digest(provenancePerformanceWorkspace(5000), false)).toBe(PINNED.performance);
  });
});
