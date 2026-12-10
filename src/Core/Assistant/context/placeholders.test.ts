import { describe, expect, it } from 'vitest';
import { ASSISTANT_PLACEHOLDER_PATTERN } from '../contextPacket';
import {
  AssistantPlaceholders,
  assistantTextSegments,
  resolveAssistantPlaceholder,
  restoreAssistantPlaceholders,
  substituteIdentifiers,
} from './placeholders';
import { assistantTierPolicy, formatAssistantTime, resolveAssistantChoices } from './tierPolicy';

const TX_A = 'aa'.repeat(32);
const TX_B = 'bb'.repeat(32);
const UNKNOWN = 'cc'.repeat(32);
const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';

describe('assistant placeholders', () => {
  it('gives each value one placeholder and maps it back exactly', () => {
    const placeholders = new AssistantPlaceholders();
    expect(placeholders.transaction(TX_A)).toBe('T1');
    expect(placeholders.output(TX_B, 3)).toBe('T2:3');
    expect(placeholders.transaction(TX_B)).toBe('T2');
    expect(placeholders.address(ADDRESS.toUpperCase())).toBe('A1');
    expect(placeholders.address(ADDRESS)).toBe('A1');
    expect(placeholders.counterparty('7E570000-0000-4000-8000-000000000001')).toBe('C1');
    const map = placeholders.map();
    expect([...map.keys()]).toEqual(['T1', 'T2', 'T2:3', 'A1', 'C1']);
    for (const ref of map.keys()) expect(ref).toMatch(ASSISTANT_PLACEHOLDER_PATTERN);
    expect(resolveAssistantPlaceholder(map, 'T2:3')).toEqual({
      kind: 'output',
      value: `${TX_B}:3`,
    });
    expect(resolveAssistantPlaceholder(map, 'A1')).toEqual({ kind: 'address', value: ADDRESS });
    expect(resolveAssistantPlaceholder(map, 'C1')).toEqual({
      kind: 'counterparty',
      value: '7e570000-0000-4000-8000-000000000001',
    });
    expect(resolveAssistantPlaceholder(map, 'T9')).toBeUndefined();
    expect(placeholders.map(new Set(['T1'])).size).toBe(1);
  });

  it('replaces known txids, outpoints and addresses in free text and restores them', () => {
    const placeholders = new AssistantPlaceholders();
    const known = (txid: string) => txid === TX_A || txid === TX_B;
    const text = `Refund of ${TX_A}:1 after ${TX_B}, sent to ${ADDRESS}; ref ${UNKNOWN}`;
    const substituted = substituteIdentifiers(text, placeholders, known);
    expect(substituted).toBe(`Refund of T1:1 after T2, sent to A1; ref ${UNKNOWN}`);
    expect(restoreAssistantPlaceholders(placeholders.map(), substituted)).toBe(text);
  });

  it('splits an answer into text and the placeholders this packet sent', () => {
    const placeholders = new AssistantPlaceholders();
    placeholders.transaction(TX_A);
    placeholders.address(ADDRESS);
    const segments = assistantTextSegments(placeholders.map(), 'T1 paid A1, not T7 or XT1.');
    expect(segments).toEqual([
      { text: 'T1', ref: 'T1', target: { kind: 'transaction', value: TX_A } },
      { text: ' paid ' },
      { text: 'A1', ref: 'A1', target: { kind: 'address', value: ADDRESS } },
      { text: ', not T7 or XT1.' },
    ]);
  });
});

describe('assistant tier table', () => {
  it('sends exact values locally and to end-to-end encrypted enclaves', () => {
    for (const provider of [
      { tier: 'local' as const },
      { tier: 'tee' as const, e2ee: 'venice-e2ee' as const },
    ]) {
      const choices = resolveAssistantChoices(assistantTierPolicy(provider));
      expect(choices).toMatchObject({
        precision: { amounts: 'exact', times: 'exact' },
        csvSamples: true,
      });
      expect(choices.localData).toBe(provider.tier === 'local');
      expect(choices.csvRows).toBe(provider.tier === 'local');
    }
  });

  it('sends labels by default only locally; an end-to-end encrypted enclave gets them on request', () => {
    expect(resolveAssistantChoices(assistantTierPolicy({ tier: 'local' })).labels).toBe(true);
    const tee = assistantTierPolicy({ tier: 'tee', e2ee: 'venice-e2ee' });
    expect(tee.labels).toBe('opt-in');
    expect(resolveAssistantChoices(tee).labels).toBe(false);
    expect(resolveAssistantChoices(tee, { labels: true }).labels).toBe(true);
  });

  it('treats the cloud and enclaves without end-to-end encryption alike', () => {
    for (const provider of [{ tier: 'cloud' as const }, { tier: 'tee' as const }]) {
      const policy = assistantTierPolicy(provider);
      expect(policy.providerSeesContent).toBe(true);
      expect(policy.tier).toBe(provider.tier);
      expect(resolveAssistantChoices(policy)).toEqual({
        tier: provider.tier,
        localData: false,
        labels: false,
        precision: { amounts: 'rounded', times: 'day' },
        csvSamples: false,
        csvRows: false,
      });
      expect(
        resolveAssistantChoices(policy, {
          labels: true,
          amounts: 'exact',
          times: 'exact',
          csvSamples: true,
          csvRows: true,
        }),
      ).toMatchObject({ labels: true, csvSamples: true, csvRows: false, localData: false });
    }
  });

  it('only remembers consent on this device', () => {
    expect(assistantTierPolicy({ tier: 'local' }).mayRememberConsent).toBe(true);
    expect(assistantTierPolicy({ tier: 'tee', e2ee: 'venice-e2ee' }).mayRememberConsent).toBe(
      false,
    );
    expect(assistantTierPolicy({ tier: 'cloud' }).mayRememberConsent).toBe(false);
  });

  it('rounds times to a day or month', () => {
    const seconds = Date.UTC(2026, 2, 14, 10, 5, 9) / 1000;
    expect(formatAssistantTime(seconds, 'exact')).toBe('2026-03-14T10:05:09Z');
    expect(formatAssistantTime(seconds, 'day')).toBe('2026-03-14');
    expect(formatAssistantTime(seconds, 'month')).toBe('2026-03');
  });
});
