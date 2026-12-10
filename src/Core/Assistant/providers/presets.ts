// Built-in provider presets (adapted from Kassiber's `providers/defaults.json`: HTTP presets
// only, each with a declared tier; Kassiber's CLI agent presets have no counterpart in a
// browser). A preset fixes the tier and the encryption; the user picks the model from the
// provider's list at run time.
import {
  assistantProviderConfigSchema,
  type AssistantE2eeScheme,
  type AssistantProviderConfig,
} from '../providerConfig';
import type { AssistantNotice } from '../vocabulary';

/**
 * What an encryption scheme protects from the provider's own servers. Same shape and values
 * as the enclave adapter's protection; Venice end-to-end encryption seals the request only,
 * the answer is neither confidential nor authenticated.
 */
export interface AssistantPresetProtection {
  readonly requestProtected: boolean;
  readonly answerProtected: boolean;
}

export const VENICE_E2EE_PRESET_PROTECTION: AssistantPresetProtection = Object.freeze({
  requestProtected: true,
  answerProtected: false,
});

/**
 * The local server setting that must allow the app's origin before the browser may read its
 * answers. Wording belongs to the UI.
 * - `ollama-origins`: set `OLLAMA_ORIGINS` to the app's origin.
 * - `lm-studio-cors`: switch on CORS in LM Studio's server settings.
 * - `server-cors`: allow the app's origin in the server's CORS setting.
 * - `none`: the server allows any origin by default (llama.cpp's `llama-server`).
 */
export const ASSISTANT_LOCAL_CORS_SETUPS = [
  'ollama-origins',
  'lm-studio-cors',
  'server-cors',
  'none',
] as const;
export type AssistantLocalCorsSetup = (typeof ASSISTANT_LOCAL_CORS_SETUPS)[number];

interface PresetBase {
  /** Stable preset ID; also the default provider ID. */
  readonly id: string;
  /** Name the user sees. */
  readonly name: string;
  /** Default address; `undefined` when the user must enter one. */
  readonly baseUrl?: string;
  /** Whether the user may change the address. */
  readonly baseUrlEditable: boolean;
  /** Whether the provider needs an API key. */
  readonly apiKey: 'none' | 'optional' | 'required';
  /** Which model IDs from the provider's list this preset may use. */
  acceptsModel(model: string): boolean;
}

export interface AssistantLocalPreset extends PresetBase {
  readonly tier: 'local';
  readonly corsSetup: AssistantLocalCorsSetup;
}

export interface AssistantTeePreset extends PresetBase {
  readonly tier: 'tee';
  readonly e2ee: AssistantE2eeScheme;
  readonly protection: AssistantPresetProtection;
  /** Shown with the receipt: what the provider can still read. */
  readonly notices: readonly AssistantNotice[];
}

export interface AssistantCloudPreset extends PresetBase {
  readonly tier: 'cloud';
  /** Every cloud preset warns before first use that the provider reads everything sent. */
  readonly notices: readonly AssistantNotice[];
}

export type AssistantProviderPreset =
  AssistantLocalPreset | AssistantTeePreset | AssistantCloudPreset;

const anyModel = () => true;
const isVeniceE2eeModel = (model: string) => model.startsWith('e2ee-');

/** Venice's OpenAI-compatible API. */
export const VENICE_BASE_URL = 'https://api.venice.ai/api/v1';

const presets: readonly AssistantProviderPreset[] = [
  {
    id: 'ollama',
    name: 'Ollama',
    tier: 'local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    baseUrlEditable: true,
    apiKey: 'none',
    corsSetup: 'ollama-origins',
    acceptsModel: anyModel,
  },
  {
    id: 'lm-studio',
    name: 'LM Studio',
    tier: 'local',
    baseUrl: 'http://127.0.0.1:1234/v1',
    baseUrlEditable: true,
    apiKey: 'none',
    corsSetup: 'lm-studio-cors',
    acceptsModel: anyModel,
  },
  {
    id: 'llama-cpp',
    name: 'llama.cpp server',
    tier: 'local',
    baseUrl: 'http://127.0.0.1:8080/v1',
    baseUrlEditable: true,
    apiKey: 'optional',
    corsSetup: 'none',
    acceptsModel: anyModel,
  },
  {
    id: 'local-openai-compatible',
    name: 'Other server on this computer',
    tier: 'local',
    baseUrlEditable: true,
    apiKey: 'optional',
    corsSetup: 'server-cors',
    acceptsModel: anyModel,
  },
  {
    id: 'venice-e2ee',
    name: 'Venice (end-to-end encrypted models)',
    tier: 'tee',
    baseUrl: VENICE_BASE_URL,
    baseUrlEditable: false,
    apiKey: 'required',
    e2ee: 'venice-e2ee',
    protection: VENICE_E2EE_PRESET_PROTECTION,
    // The request is sealed to the enclave; the answer comes back readable to Venice.
    notices: ['onchain-identifiable'],
    acceptsModel: isVeniceE2eeModel,
  },
  {
    id: 'venice',
    name: 'Venice (other models)',
    tier: 'cloud',
    baseUrl: VENICE_BASE_URL,
    baseUrlEditable: false,
    apiKey: 'required',
    notices: ['provider-sees-content', 'onchain-identifiable'],
    acceptsModel: (model) => !isVeniceE2eeModel(model),
  },
  {
    id: 'openai-compatible',
    name: 'Other OpenAI-compatible provider',
    tier: 'cloud',
    baseUrlEditable: true,
    apiKey: 'optional',
    notices: ['provider-sees-content', 'onchain-identifiable'],
    acceptsModel: anyModel,
  },
];

/** Every built-in preset, local first. No preset runs a command-line agent. */
export const ASSISTANT_PROVIDER_PRESETS: readonly AssistantProviderPreset[] = Object.freeze(
  presets.map((preset) => Object.freeze(preset)),
);

export function assistantProviderPreset(id: string): AssistantProviderPreset | undefined {
  return ASSISTANT_PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export type AssistantPresetErrorCode =
  'unknown-preset' | 'address-required' | 'address-fixed' | 'model-not-allowed' | 'invalid-config';

/** Thrown when a configuration cannot be made from a preset. Never repeats the input. */
export class AssistantPresetError extends Error {
  readonly code: AssistantPresetErrorCode;

  constructor(code: AssistantPresetErrorCode, message: string) {
    super(message);
    this.name = 'AssistantPresetError';
    this.code = code;
  }
}

export interface AssistantPresetChoices {
  /** Provider ID; defaults to the preset ID. */
  id?: string;
  /** Name the user sees; defaults to the preset name. */
  name?: string;
  /** Address, where the preset lets the user change it. */
  baseUrl?: string;
  model?: string;
}

/**
 * A provider configuration from a preset. The tier and the encryption come from the preset
 * and cannot be chosen; the result passes the provider schema, so a local preset only ever
 * points at this computer.
 */
export function assistantProviderConfigFromPreset(
  presetId: string,
  choices: AssistantPresetChoices = {},
): AssistantProviderConfig {
  const preset = assistantProviderPreset(presetId);
  if (!preset) throw new AssistantPresetError('unknown-preset', 'There is no such preset.');
  if (choices.baseUrl !== undefined && !preset.baseUrlEditable)
    throw new AssistantPresetError('address-fixed', 'This preset has a fixed address.');
  const baseUrl = choices.baseUrl ?? preset.baseUrl;
  if (baseUrl === undefined)
    throw new AssistantPresetError('address-required', 'Enter the address of the server.');
  if (choices.model !== undefined && !preset.acceptsModel(choices.model))
    throw new AssistantPresetError('model-not-allowed', 'This model does not fit this preset.');
  const parsed = assistantProviderConfigSchema.safeParse({
    id: choices.id ?? preset.id,
    name: choices.name ?? preset.name,
    tier: preset.tier,
    baseUrl,
    model: choices.model,
    ...(preset.tier === 'tee' ? { e2ee: preset.e2ee } : {}),
  });
  if (!parsed.success)
    throw new AssistantPresetError(
      'invalid-config',
      'The address or name does not fit this preset.',
    );
  return parsed.data;
}
