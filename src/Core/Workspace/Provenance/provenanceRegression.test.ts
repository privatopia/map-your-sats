import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { provenancePerformanceWorkspace } from '../../../../tests/fixtures/provenance-performance';
import { buildTestWorkspace } from '../../../../tests/fixtures/test-workspace';
import { parseWorkspace } from '../Persistence';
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
  v9: '0b59e97be42fadfef73bdd16ac8f463bef32028c0338fa400c932bb8bef1c928',
  testWorkspace: '36d9087a01e27b3410c82c82973a9ecb34b126e39c299795608761b23aa2d536',
  performance: '2578a22782298f99617fa82cb8e046eccda0029feb02e76f971a52473f28029f',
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

  it('derives the generated test workspace exactly as before', { timeout: 30_000 }, () => {
    expect(digest(buildTestWorkspace().workspace, true)).toBe(PINNED.testWorkspace);
  });

  it(
    'derives the 5,000-transaction performance workspace exactly as before',
    { timeout: 30_000 },
    () => {
      expect(digest(provenancePerformanceWorkspace(5000), false)).toBe(PINNED.performance);
    },
  );
});

it('opens the v10 fixture without Bisq with identical provenance across the upgrade', () => {
  const legacy = JSON.parse(
    readFileSync(new URL('../../../../tests/fixtures/workspace-v10.json', import.meta.url), 'utf8'),
  );
  expect(legacy.version).toBe(10);
  const opened = parseWorkspace(legacy);
  expect(opened.trades?.entries.some((trade) => trade.source === 'bisq')).toBe(false);
  // This fixture has no exchange-side Lightning transfers either. Its trades must have
  // no effect on any link, coin, source, worklist, or candidate.
  const baseline = digest({ ...legacy, trades: undefined }, true);
  expect(digest(opened, true)).toBe(baseline);
});
