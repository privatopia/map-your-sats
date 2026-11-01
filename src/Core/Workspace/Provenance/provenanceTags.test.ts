import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { provenanceClassesOf, setProvenanceClass } from './provenanceTags';

const txid = 'a'.repeat(64);
const ids = [`tx:${txid}`];
const colors = { kyc: '#5d83d4', noKyc: '#a4c977' };

describe('KYC classification tags', () => {
  it('creates the class tag once, switches classes exclusively and removes them', () => {
    const workspace = createWorkspace('Tags', 'mainnet');
    const kyc = setProvenanceClass(workspace, ids, 'kyc', colors);
    expect(kyc.annotations.tags?.map((tag) => [tag.name, tag.nodeIds])).toEqual([['KYC', ids]]);
    expect(provenanceClassesOf(kyc, ids)).toEqual({ kyc: true, noKyc: false });

    const noKyc = setProvenanceClass(kyc, ids, 'noKyc', colors);
    expect(noKyc.annotations.tags?.map((tag) => [tag.name, tag.nodeIds])).toEqual([
      ['KYC', []],
      ['noKYC', ids],
    ]);
    expect(provenanceClassesOf(noKyc, ids)).toEqual({ kyc: false, noKyc: true });

    const cleared = setProvenanceClass(noKyc, ids, undefined, colors);
    expect(provenanceClassesOf(cleared, ids)).toEqual({ kyc: false, noKyc: false });
    expect(cleared.annotations.tags).toHaveLength(2);
  });

  it('reuses an existing tag that matches the class under another spelling', () => {
    const workspace = createWorkspace('Tags', 'mainnet');
    workspace.annotations.tags = [
      { id: '10000000-0000-4000-8000-000000000001', name: 'non-kyc', color: '#000', nodeIds: [] },
    ];
    const next = setProvenanceClass(workspace, ids, 'noKyc', colors);
    expect(next.annotations.tags?.map((tag) => [tag.name, tag.nodeIds])).toEqual([
      ['non-kyc', ids],
    ]);
  });
});
