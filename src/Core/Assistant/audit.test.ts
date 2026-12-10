import { describe, expect, it } from 'vitest';
import {
  MAX_AUDIT_ENTRIES,
  MAX_AUDIT_PAYLOADS,
  MAX_AUDIT_PAYLOAD_LENGTH,
  appendAssistantAuditEntry,
  assistantAuditEntrySchema,
  assistantAuditLogSchema,
  assistantReceipt,
  type AssistantAuditEntry,
} from './audit';

const entry = (index: number, payload?: string): AssistantAuditEntry => ({
  id: `entry-${index}`,
  time: '2026-12-10T12:00:00Z',
  providerName: 'Enclave provider',
  providerHost: 'api.example.com',
  tier: 'tee',
  model: 'e2ee-model',
  feature: 'label-suggestion',
  categories: ['transaction-structure', 'placeholders'],
  notices: ['onchain-identifiable'],
  attestation: 'report-bound',
  bytesSent: 1200,
  outcome: 'answered',
  suggestions: 1,
  ...(payload === undefined ? {} : { payload }),
});

describe('assistant audit log', () => {
  it('accepts an entry and names the provider by host only', () => {
    expect(assistantAuditEntrySchema.parse(entry(1, '{"messages":[]}'))).toEqual(
      entry(1, '{"messages":[]}'),
    );
    for (const providerHost of ['api.example.com/v1', 'https://api.example.com', 'host?key=1'])
      expect(assistantAuditEntrySchema.safeParse({ ...entry(1), providerHost }).success).toBe(
        false,
      );
    expect(
      assistantAuditEntrySchema.safeParse({ ...entry(1), providerHost: '127.0.0.1:11434' }).success,
    ).toBe(true);
  });

  it('keeps the payload of the newest entries only', () => {
    let log: AssistantAuditEntry[] = [];
    for (let index = 0; index < MAX_AUDIT_PAYLOADS + 10; index += 1)
      log = appendAssistantAuditEntry(log, entry(index, `payload ${index}`));
    expect(log).toHaveLength(MAX_AUDIT_PAYLOADS + 10);
    expect(log.slice(0, 10).every((item) => item.payload === undefined)).toBe(true);
    expect(log.slice(10).every((item) => item.payload !== undefined)).toBe(true);
    expect(log.at(-1)?.payload).toBe(`payload ${MAX_AUDIT_PAYLOADS + 9}`);
    expect(assistantAuditLogSchema.safeParse(log).success).toBe(true);
  });

  it('drops the oldest entries beyond the bound', () => {
    const full = Array.from({ length: MAX_AUDIT_ENTRIES }, (_, index) => entry(index));
    const log = appendAssistantAuditEntry(full, entry(MAX_AUDIT_ENTRIES));
    expect(log).toHaveLength(MAX_AUDIT_ENTRIES);
    expect(log[0].id).toBe('entry-1');
    expect(log.at(-1)?.id).toBe(`entry-${MAX_AUDIT_ENTRIES}`);
    expect(full).toHaveLength(MAX_AUDIT_ENTRIES);
  });

  it('does not keep an oversized payload', () => {
    const log = appendAssistantAuditEntry([], entry(1, 'x'.repeat(MAX_AUDIT_PAYLOAD_LENGTH + 1)));
    expect(log[0].payload).toBeUndefined();
    expect(log[0].bytesSent).toBe(1200);
  });

  it('rejects a saved log with more payloads than the bound', () => {
    const log = Array.from({ length: MAX_AUDIT_PAYLOADS + 1 }, (_, index) => entry(index, 'p'));
    expect(assistantAuditLogSchema.safeParse(log).success).toBe(false);
  });

  it('derives the receipt without the payload', () => {
    const receipt = assistantReceipt(entry(1, 'secret-free payload'));
    expect(receipt).toEqual({
      providerName: 'Enclave provider',
      tier: 'tee',
      model: 'e2ee-model',
      attestation: 'report-bound',
      categories: ['transaction-structure', 'placeholders'],
      notices: ['onchain-identifiable'],
      bytesSent: 1200,
    });
  });
});
