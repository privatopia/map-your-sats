import { describe, expect, it } from 'vitest';
import type { AssistantProviderConfig } from '../providerConfig';
import {
  ASSISTANT_PROVIDER_GATE_REASONS,
  MAX_SAVED_PROVIDER_MODELS,
  acknowledgeAssistantProvider,
  assistantProviderAcknowledgementSchema,
  assistantProviderCheck,
  assistantProviderCheckSchema,
  assistantProviderEndpoint,
  checkAssistantProviderGates,
  currentAssistantProviderCheck,
} from './gates';

const now = new Date('2026-12-10T12:00:00.000Z');

const local: AssistantProviderConfig = {
  id: 'ollama',
  name: 'Ollama',
  tier: 'local',
  baseUrl: 'http://127.0.0.1:11434/v1',
};

const tee: AssistantProviderConfig = {
  id: 'venice-e2ee',
  name: 'Venice',
  tier: 'tee',
  baseUrl: 'https://api.venice.ai/api/v1',
  model: 'e2ee-glm-5-3-flash',
  e2ee: 'venice-e2ee',
};

const cloud: AssistantProviderConfig = {
  id: 'cloud',
  name: 'Cloud',
  tier: 'cloud',
  baseUrl: 'https://api.example.com/v1',
};

const reason = (result: ReturnType<typeof checkAssistantProviderGates>) =>
  result.ok ? 'ok' : result.reason;

describe('provider gates', () => {
  it('lets a local provider through without an acknowledgement', () => {
    expect(reason(checkAssistantProviderGates({ config: local }))).toBe('ok');
    expect(reason(checkAssistantProviderGates({ config: local, enabled: true }))).toBe('ok');
  });

  it('refuses a disabled provider before anything else is checked', () => {
    for (const config of [local, tee, cloud])
      expect(reason(checkAssistantProviderGates({ config, enabled: false }))).toBe(
        'provider-disabled',
      );
  });

  it('refuses an invalid configuration first', () => {
    const remoteLocal = { ...local, baseUrl: 'http://192.168.1.5:11434/v1' };
    expect(reason(checkAssistantProviderGates({ config: remoteLocal, enabled: false }))).toBe(
      'provider-invalid',
    );
    const plainCloud = { ...cloud, baseUrl: 'http://api.example.com/v1' };
    expect(reason(checkAssistantProviderGates({ config: plainCloud }))).toBe('provider-invalid');
  });

  it('requires an acknowledgement for every off-device tier', () => {
    for (const config of [tee, cloud]) {
      expect(reason(checkAssistantProviderGates({ config }))).toBe('acknowledgement-required');
      const acknowledgement = acknowledgeAssistantProvider(config, now);
      expect(assistantProviderAcknowledgementSchema.parse(acknowledgement)).toEqual(
        acknowledgement,
      );
      expect(reason(checkAssistantProviderGates({ config, acknowledgement }))).toBe('ok');
    }
  });

  it('treats a malformed or foreign acknowledgement as missing or stale', () => {
    const acknowledgement = acknowledgeAssistantProvider(cloud, now);
    expect(
      reason(
        checkAssistantProviderGates({
          config: cloud,
          acknowledgement: { ...acknowledgement, acknowledgedAt: 'yesterday' },
        }),
      ),
    ).toBe('acknowledgement-required');
    expect(
      reason(
        checkAssistantProviderGates({
          config: { ...cloud, id: 'other' },
          acknowledgement,
        }),
      ),
    ).toBe('acknowledgement-stale');
  });

  it('voids the acknowledgement when the address, tier or encryption changes', () => {
    const acknowledgement = acknowledgeAssistantProvider(tee, now);
    const edits: AssistantProviderConfig[] = [
      { ...tee, baseUrl: 'https://api.venice.ai/api/v2' },
      { ...tee, baseUrl: 'https://evil.example/api/v1' },
      { ...tee, baseUrl: 'https://api.venice.ai:8443/api/v1' },
      { ...cloud, id: tee.id, baseUrl: tee.baseUrl },
    ];
    for (const config of edits)
      expect(reason(checkAssistantProviderGates({ config, acknowledgement }))).toBe(
        'acknowledgement-stale',
      );
    const withoutE2ee: AssistantProviderConfig = { ...tee };
    delete withoutE2ee.e2ee;
    expect(reason(checkAssistantProviderGates({ config: withoutE2ee, acknowledgement }))).toBe(
      'acknowledgement-stale',
    );
  });

  it('keeps the acknowledgement across a model or name change and a trailing slash', () => {
    const acknowledgement = acknowledgeAssistantProvider(tee, now);
    for (const config of [
      { ...tee, model: 'e2ee-qwen3-6-35b-a3b' },
      { ...tee, name: 'Venice renamed' },
      { ...tee, baseUrl: `${tee.baseUrl}/` },
    ])
      expect(reason(checkAssistantProviderGates({ config, acknowledgement }))).toBe('ok');
  });

  it('refuses a request prepared for another endpoint', () => {
    const acknowledgement = acknowledgeAssistantProvider(cloud, now);
    const expected = assistantProviderEndpoint(cloud);
    expect(reason(checkAssistantProviderGates({ config: cloud, acknowledgement }, expected))).toBe(
      'ok',
    );
    const moved = { ...cloud, baseUrl: 'https://other.example/v1' };
    const movedAck = acknowledgeAssistantProvider(moved, now);
    expect(
      reason(checkAssistantProviderGates({ config: moved, acknowledgement: movedAck }, expected)),
    ).toBe('provider-changed');
    expect(
      reason(
        checkAssistantProviderGates(
          { config: local },
          assistantProviderEndpoint({ ...local, baseUrl: 'http://127.0.0.1:1234/v1' }),
        ),
      ),
    ).toBe('provider-changed');
  });

  it('lists its reasons in gate order', () => {
    expect(ASSISTANT_PROVIDER_GATE_REASONS).toEqual([
      'provider-invalid',
      'provider-disabled',
      'acknowledgement-required',
      'acknowledgement-stale',
      'provider-changed',
    ]);
  });
});

describe('last provider check', () => {
  it('belongs to the address it was made at', () => {
    const check = assistantProviderCheck(cloud, { models: ['a', 'b'] }, now);
    expect(assistantProviderCheckSchema.parse(check)).toEqual(check);
    expect(currentAssistantProviderCheck(check, cloud)).toBe(check);
    expect(currentAssistantProviderCheck(check, { ...cloud, baseUrl: `${cloud.baseUrl}/` })).toBe(
      check,
    );
    expect(
      currentAssistantProviderCheck(check, { ...cloud, baseUrl: 'https://other.example/v1' }),
    ).toBeUndefined();
    expect(currentAssistantProviderCheck(check, { ...cloud, id: 'other' })).toBeUndefined();
    expect(currentAssistantProviderCheck(undefined, cloud)).toBeUndefined();
  });

  it('caps the saved model list and keeps an error code', () => {
    const models = Array.from({ length: MAX_SAVED_PROVIDER_MODELS + 5 }, (_, i) => `m${i}`);
    const check = assistantProviderCheck(cloud, { models, error: 'unauthorized' }, now);
    expect(check.models).toHaveLength(MAX_SAVED_PROVIDER_MODELS);
    expect(check.error).toBe('unauthorized');
    expect(
      assistantProviderCheckSchema.safeParse({ ...check, error: 'Bad key sk-123' }).success,
    ).toBe(false);
  });
});
