import { describe, expect, it } from 'vitest';
import type { OutputProvenance, ProvenanceCoin, ProvenanceSource } from './provenance';
import { exportInheritedLabels, inheritedLabelText } from './provenanceLabels';

const txid = (n: number) => n.toString(16).padStart(64, '0');
const source = (id: string, kind: ProvenanceSource['kind'], name: string): ProvenanceSource => ({
  id,
  kind,
  name,
  tags: [],
  reachedRecipientIds: [],
  depositedOwnAccountIds: [],
  unassignedOutflowCount: 0,
});
const sources = new Map(
  [
    source('party:1', 'counterparty', 'Coinbase'),
    source('party:2', 'counterparty', 'Joe'),
    source('label:gift', 'label', 'Gift'),
    source(`unlabeled:${txid(7)}:0`, 'unlabeled-inflow', 'Unlabeled inflow 7'),
    source(`unlabeled:${txid(8)}:0`, 'unlabeled-inflow', 'Unlabeled inflow 8'),
    source(`outside:${txid(9)}`, 'outside-inputs', 'Outside inputs 9'),
    source('missing', 'missing-data', 'Unknown (missing data)'),
  ].map((entry) => [entry.id, entry]),
);
const output = (
  n: number,
  status: OutputProvenance['status'],
  sourceIds: string[],
): OutputProvenance => ({
  outputId: `out:${txid(n)}:1`,
  transactionId: txid(n),
  vout: 1,
  walletIds: ['w'],
  valueSats: 1000,
  sourceIds,
  tags: [],
  status,
  kyc: status.startsWith('kyc') || status === 'mixed',
  noKyc: status.startsWith('nokyc') || status === 'mixed',
  unclassified: status.includes('unknown'),
  incomplete: false,
});

describe('inherited BIP329 labels', () => {
  it('formats status and named sources, summarizing pseudo-sources', () => {
    expect(inheritedLabelText(output(1, 'mixed', ['party:1', 'party:2']), sources)).toBe(
      '[MIXED] Coinbase, Joe',
    );
    expect(
      inheritedLabelText(
        output(1, 'kyc+unknown', [
          'party:1',
          `unlabeled:${txid(7)}:0`,
          `unlabeled:${txid(8)}:0`,
          `outside:${txid(9)}`,
          'missing',
        ]),
        sources,
      ),
    ).toBe('[KYC +unknown] Coinbase, 2 unlabelled inflows, outside inputs, missing data');
    expect(inheritedLabelText(output(1, 'unknown', []), sources)).toBe('[UNKNOWN]');
  });

  it('keeps labels within 255 characters and says how many sources were left out', () => {
    const many = new Map(sources);
    const ids = Array.from({ length: 40 }, (_, index) => {
      const id = `party:x${index}`;
      many.set(id, source(id, 'counterparty', `Counterparty number ${index}`));
      return id;
    });
    const text = inheritedLabelText(output(1, 'nokyc', ids), many);
    expect(text.length).toBeLessThanOrEqual(255);
    expect(text).toMatch(/^\[noKYC\] Counterparty number 0, .* \+\d+ more$/);
    const shown = text.split(', ').length;
    expect(text.endsWith(`+${40 - shown} more`)).toBe(true);
  });

  it('exports output records with current coins first, within the record limit', () => {
    const spent = output(1, 'kyc', ['party:1']);
    const coin = output(2, 'nokyc', ['label:gift']);
    const outputs = new Map([spent, coin].map((entry) => [entry.outputId, entry]));
    const coins = [{ ...coin, spendState: 'unknown' } as ProvenanceCoin];
    const exported = exportInheritedLabels({ outputs, coins, sources });
    expect(exported.content.split('\n').map((line) => JSON.parse(line))).toEqual([
      { type: 'output', ref: `${txid(2)}:1`, label: '[noKYC] Gift' },
      { type: 'output', ref: `${txid(1)}:1`, label: '[KYC] Coinbase' },
    ]);
    expect(exported).toMatchObject({ recordCount: 2, omitted: 0 });
    expect(exportInheritedLabels({ outputs, coins, sources }, 1)).toMatchObject({
      recordCount: 1,
      omitted: 1,
    });
  });
});
