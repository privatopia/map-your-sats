import { describe, expect, it } from 'vitest';
import {
  AssistantContractError,
  assistantApiKey,
  assistantProviderConfigSchema,
  assistantProviderHost,
  isLoopbackHost,
} from './providerConfig';
import { isRemoteTier } from './vocabulary';

const local = {
  id: 'ollama',
  name: 'Ollama on this computer',
  tier: 'local',
  baseUrl: 'http://127.0.0.1:11434/v1/',
};

describe('assistant provider configuration', () => {
  it('accepts a loopback provider as local and normalizes its address', () => {
    const parsed = assistantProviderConfigSchema.parse(local);
    expect(parsed).toEqual({ ...local, baseUrl: 'http://127.0.0.1:11434/v1' });
    expect(isRemoteTier(parsed.tier)).toBe(false);
  });

  it('never infers a tier', () => {
    const { tier: _tier, ...withoutTier } = local;
    expect(assistantProviderConfigSchema.safeParse(withoutTier).success).toBe(false);
  });

  it('accepts an enclave tier only as declared, on a remote or a loopback host', () => {
    const remote = assistantProviderConfigSchema.parse({
      id: 'enclave',
      name: 'Enclave provider',
      tier: 'tee',
      baseUrl: 'https://api.example.com/v1',
      model: 'e2ee-model',
      e2ee: 'venice-e2ee',
    });
    expect(remote.tier).toBe('tee');
    expect(isRemoteTier(remote.tier)).toBe(true);
    const proxy = {
      id: 'proxy',
      name: 'Local proxy',
      tier: 'tee',
      baseUrl: 'http://localhost:8080',
    };
    expect(assistantProviderConfigSchema.parse(proxy).tier).toBe('tee');
  });

  it('refuses to call a remote host local', () => {
    const result = assistantProviderConfigSchema.safeParse({
      ...local,
      baseUrl: 'https://api.example.com/v1',
    });
    expect(result.success).toBe(false);
  });

  it('requires https for remote hosts and rejects credentials, queries and fragments', () => {
    for (const baseUrl of [
      'http://api.example.com/v1',
      'https://user:pass@api.example.com/v1',
      'https://api.example.com/v1?key=abc',
      'https://api.example.com/v1#key',
      'ftp://api.example.com',
      'not a url',
    ])
      expect(
        assistantProviderConfigSchema.safeParse({ ...local, tier: 'cloud', baseUrl }).success,
      ).toBe(false);
  });

  it('allows end-to-end encryption only on the enclave tier', () => {
    expect(
      assistantProviderConfigSchema.safeParse({
        ...local,
        tier: 'cloud',
        baseUrl: 'https://api.example.com/v1',
        e2ee: 'venice-e2ee',
      }).success,
    ).toBe(false);
  });

  it('drops a key pasted into the configuration', () => {
    const parsed = assistantProviderConfigSchema.parse({ ...local, apiKey: 'sk-synthetic-key' });
    expect(JSON.stringify(parsed)).not.toContain('sk-synthetic-key');
  });

  it('names the provider by host and port only', () => {
    expect(assistantProviderHost({ baseUrl: 'https://api.example.com:8443/v1' })).toBe(
      'api.example.com:8443',
    );
  });

  it('recognizes loopback hosts', () => {
    for (const host of ['localhost', '127.0.0.1', '127.255.0.1', '[::1]'])
      expect(isLoopbackHost(host)).toBe(true);
    for (const host of ['128.0.0.1', 'example.com', '127.0.0.1.example.com', '127.0.0.256'])
      expect(isLoopbackHost(host)).toBe(false);
  });
});

describe('assistant API key', () => {
  it('trims and accepts a printable key', () => {
    expect(assistantApiKey('  sk-synthetic-key \n')).toBe('sk-synthetic-key');
  });

  it('rejects an invalid key without repeating it', () => {
    for (const value of ['', 'sk synthetic-secret', `sk-${'a'.repeat(600)}`, 'sk-é-secret']) {
      try {
        assistantApiKey(value);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(AssistantContractError);
        expect((error as AssistantContractError).code).toBe('invalid-api-key');
        expect((error as Error).message).not.toContain('secret');
      }
    }
  });
});
