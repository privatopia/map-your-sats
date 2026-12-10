import { describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_IN_TXID,
  PEG_PAYMENT_OUTPUT,
  PEG_PAYMENT_TXID,
  SWAP_TXID,
} from '../../../../tests/fixtures/liquidPegSwapWorkspace';
import { linkInflowToOutflows } from '../Annotations/bridges';
import { computeProvenance } from './provenance';
import { exportInheritedLabels } from './provenanceLabels';

describe('BIP-329 export with Liquid data', () => {
  it('labels Bitcoin outputs only, even when Liquid outputs inherit linked provenance', () => {
    const workspace = linkInflowToOutflows(liquidPegSwapWorkspace(), {
      id: '72000000-0000-4000-8000-000000000020',
      inflowTransactionId: PEG_IN_TXID,
      outflowOutputIds: [PEG_PAYMENT_OUTPUT],
      provider: 'peg',
      outflowChain: 'bitcoin',
      inflowChain: 'liquid',
    });
    const result = computeProvenance(workspace);
    // Liquid outputs are part of the provenance result ...
    expect([...result.outputs.values()].some((output) => output.chain === 'liquid')).toBe(true);
    // ... but never reach the label file.
    const refs = exportInheritedLabels(result)
      .content.split('\n')
      .filter(Boolean)
      .map((line) => (JSON.parse(line) as { ref: string }).ref);
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.every((ref) => !ref.startsWith(PEG_IN_TXID) && !ref.startsWith(SWAP_TXID))).toBe(
      true,
    );
    expect(refs.some((ref) => ref.startsWith(PEG_PAYMENT_TXID))).toBe(true);
  });
});
