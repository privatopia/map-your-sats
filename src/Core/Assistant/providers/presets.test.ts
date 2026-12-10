import { describe, expect, it } from 'vitest';
import { assistantProviderConfigSchema, isLoopbackHost } from '../providerConfig';
import {
  ASSISTANT_PROVIDER_PRESETS,
  AssistantPresetError,
  VENICE_BASE_URL,
  VENICE_E2EE_PRESET_PROTECTION,
  assistantProviderConfigFromPreset,
  assistantProviderPreset,
} from './presets';

const configOf = (id: string, model?: string) =>
  assistantProviderConfigFromPreset(id, {
    model,
    ...(assistantProviderPreset(id)?.baseUrl ? {} : { baseUrl: 'http://127.0.0.1:9000/v1' }),
  });

describe('provider presets match the tier rules', () => {
  it('has unique IDs and only http(s) addresses, so no command-line agent', () => {
    const ids = ASSISTANT_PROVIDER_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of ASSISTANT_PROVIDER_PRESETS)
      if (preset.baseUrl) expect(new URL(preset.baseUrl).protocol).toMatch(/^https?:$/);
  });

  it('keeps every local preset on this computer', () => {
    const local = ASSISTANT_PROVIDER_PRESETS.filter((preset) => preset.tier === 'local');
    expect(local.map((preset) => preset.id)).toEqual([
      'ollama',
      'lm-studio',
      'llama-cpp',
      'local-openai-compatible',
    ]);
    for (const preset of local) {
      if (preset.baseUrl) expect(isLoopbackHost(new URL(preset.baseUrl).hostname)).toBe(true);
      expect('e2ee' in preset).toBe(false);
    }
    expect(() =>
      assistantProviderConfigFromPreset('local-openai-compatible', {
        baseUrl: 'https://api.example.com/v1',
      }),
    ).toThrow(AssistantPresetError);
    expect(() =>
      assistantProviderConfigFromPreset('ollama', { baseUrl: 'http://192.168.1.5:11434/v1' }),
    ).toThrow(AssistantPresetError);
  });

  it('declares the enclave tier only for Venice end-to-end encrypted models', () => {
    const tee = ASSISTANT_PROVIDER_PRESETS.filter((preset) => preset.tier === 'tee');
    expect(tee.map((preset) => preset.id)).toEqual(['venice-e2ee']);
    const [venice] = tee;
    if (venice.tier !== 'tee') throw new Error('unreachable');
    expect(venice.e2ee).toBe('venice-e2ee');
    expect(venice.protection).toEqual({ requestProtected: true, answerProtected: false });
    expect(venice.protection).toBe(VENICE_E2EE_PRESET_PROTECTION);
    expect(Object.isFrozen(venice.protection)).toBe(true);
    expect(venice.baseUrlEditable).toBe(false);
    expect(venice.acceptsModel('e2ee-qwen3-6-35b-a3b')).toBe(true);
    expect(venice.acceptsModel('tee-qwen3-6-35b-a3b')).toBe(false);
    expect(venice.acceptsModel('llama-3.3-70b')).toBe(false);
    expect(venice.notices).not.toContain('provider-sees-content');
  });

  it('marks Venice models without end-to-end encryption and generic providers as cloud with a warning', () => {
    const cloud = ASSISTANT_PROVIDER_PRESETS.filter((preset) => preset.tier === 'cloud');
    expect(cloud.map((preset) => preset.id)).toEqual(['venice', 'openai-compatible']);
    for (const preset of cloud) {
      if (preset.tier !== 'cloud') throw new Error('unreachable');
      expect(preset.notices).toContain('provider-sees-content');
      expect('e2ee' in preset).toBe(false);
    }
    const venice = assistantProviderPreset('venice')!;
    expect(venice.acceptsModel('tee-qwen3-6-35b-a3b')).toBe(true);
    expect(venice.acceptsModel('e2ee-qwen3-6-35b-a3b')).toBe(false);
  });

  it('turns every preset into a valid configuration with the preset tier and encryption', () => {
    for (const preset of ASSISTANT_PROVIDER_PRESETS) {
      const config = configOf(preset.id);
      expect(assistantProviderConfigSchema.parse(config)).toEqual(config);
      expect(config.tier).toBe(preset.tier);
      expect(config.e2ee).toBe(preset.tier === 'tee' ? preset.e2ee : undefined);
    }
    expect(configOf('venice-e2ee', 'e2ee-glm-5-3-flash')).toEqual({
      id: 'venice-e2ee',
      name: 'Venice (end-to-end encrypted models)',
      tier: 'tee',
      baseUrl: VENICE_BASE_URL,
      model: 'e2ee-glm-5-3-flash',
      e2ee: 'venice-e2ee',
    });
  });

  it('refuses a fixed address, a missing address, a foreign model or an unknown preset', () => {
    const code = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return error instanceof AssistantPresetError ? error.code : 'other';
      }
      return 'none';
    };
    expect(
      code(() =>
        assistantProviderConfigFromPreset('venice-e2ee', { baseUrl: 'https://evil.example/v1' }),
      ),
    ).toBe('address-fixed');
    expect(code(() => assistantProviderConfigFromPreset('openai-compatible'))).toBe(
      'address-required',
    );
    expect(code(() => assistantProviderConfigFromPreset('venice-e2ee', { model: 'llama' }))).toBe(
      'model-not-allowed',
    );
    expect(code(() => assistantProviderConfigFromPreset('venice', { model: 'e2ee-x' }))).toBe(
      'model-not-allowed',
    );
    expect(code(() => assistantProviderConfigFromPreset('codex'))).toBe('unknown-preset');
    expect(
      code(() =>
        assistantProviderConfigFromPreset('openai-compatible', { baseUrl: 'http://api.example' }),
      ),
    ).toBe('invalid-config');
  });

  it('never repeats the rejected address in an error', () => {
    try {
      assistantProviderConfigFromPreset('openai-compatible', {
        baseUrl: 'http://secret-host.example/v1',
      });
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('secret-host');
      return;
    }
    throw new Error('expected a refusal');
  });
});
