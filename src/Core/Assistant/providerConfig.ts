import { z } from 'zod';
import { ASSISTANT_TIERS, type AssistantTier } from './vocabulary';

/** Schemes that encrypt message content on this device to a key bound to the enclave. */
export const ASSISTANT_E2EE_SCHEMES = ['venice-e2ee'] as const;
export type AssistantE2eeScheme = (typeof ASSISTANT_E2EE_SCHEMES)[number];

/**
 * One configured model provider. Every provider speaks the OpenAI Chat Completions format.
 * The configuration holds no credential: an API key lives apart from it
 * (`AssistantCredential`), so a configuration can be shown, compared and logged.
 */
export interface AssistantProviderConfig {
  /** Stable ID: letters, digits and hyphens. */
  id: string;
  /** Name the user sees, such as "Venice" or "Ollama on this computer". */
  name: string;
  /** Declared by the user or by a built-in preset; never inferred. */
  tier: AssistantTier;
  /**
   * Base URL of the API without a trailing slash, such as `http://127.0.0.1:11434/v1`. HTTPS,
   * or HTTP on a loopback host. No user name, password, query or fragment.
   */
  baseUrl: string;
  /** Model ID chosen from the provider's model list; read at run time, never hard-coded. */
  model?: string;
  /** End-to-end encryption to the enclave. Only on the `tee` tier. */
  e2ee?: AssistantE2eeScheme;
}

/** An API key. Secret: kept in memory (or, when the user opts in, inside the encrypted
 * workspace); never in `localStorage`, logs, error text, the audit log or a plain export. */
export type AssistantApiKey = string & { readonly __assistantApiKey: unique symbol };

export interface AssistantCredential {
  providerId: string;
  apiKey: AssistantApiKey;
}

export type AssistantContractErrorCode = 'invalid-api-key';

/** Thrown by the assistant contracts. The message never repeats the rejected input. */
export class AssistantContractError extends Error {
  readonly code: AssistantContractErrorCode;

  constructor(code: AssistantContractErrorCode, message: string) {
    super(message);
    this.name = 'AssistantContractError';
    this.code = code;
  }
}

const MAX_API_KEY_LENGTH = 512;

/** Checks and brands an API key: printable ASCII without spaces, at most 512 characters. */
export function assistantApiKey(value: string): AssistantApiKey {
  const key = value.trim();
  let printable = key.length > 0 && key.length <= MAX_API_KEY_LENGTH;
  for (let index = 0; printable && index < key.length; index += 1) {
    const code = key.charCodeAt(index);
    printable = code > 0x20 && code < 0x7f;
  }
  if (!printable)
    throw new AssistantContractError(
      'invalid-api-key',
      'The API key is empty, too long or contains characters an API key cannot have.',
    );
  return key as AssistantApiKey;
}

/** Whether a URL host names this machine: `localhost`, `127.0.0.0/8` or `[::1]`. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '[::1]') return true;
  const parts = host.split('.');
  return (
    parts.length === 4 &&
    parts[0] === '127' &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  );
}

function isLoopbackUrl(value: unknown): boolean {
  try {
    return typeof value === 'string' && isLoopbackHost(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** The host (with port) of a provider, as the audit log and receipt name it. */
export function assistantProviderHost(config: Pick<AssistantProviderConfig, 'baseUrl'>): string {
  return new URL(config.baseUrl).host;
}

const MAX_BASE_URL_LENGTH = 500;

const baseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_BASE_URL_LENGTH)
  .transform((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'Enter a full http or https address.' });
      return z.NEVER;
    }
    const secure =
      url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
    if (!secure)
      context.addIssue({
        code: 'custom',
        message: 'Use https, or http only for a server on this computer.',
      });
    if (url.username || url.password || url.search || url.hash)
      context.addIssue({
        code: 'custom',
        message: 'The address cannot contain a user name, password, query or fragment.',
      });
    return url.href.replace(/\/+$/, '');
  });

const textSchema = (max: number) => z.string().trim().min(1).max(max);

/**
 * Validates a provider configuration. Unknown fields, such as a pasted `apiKey`, are dropped.
 * There is no default tier: a configuration without one is rejected. A `local` provider must
 * be on a loopback host, because the local tier sends data a remote host must not receive.
 */
export const assistantProviderConfigSchema: z.ZodType<AssistantProviderConfig> = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
    name: textSchema(80),
    tier: z.enum(ASSISTANT_TIERS),
    baseUrl: baseUrlSchema,
    model: textSchema(200).optional(),
    e2ee: z.enum(ASSISTANT_E2EE_SCHEMES).optional(),
  })
  .superRefine((config, context) => {
    if (config.tier === 'local' && !isLoopbackUrl(config.baseUrl))
      context.addIssue({
        code: 'custom',
        path: ['tier'],
        message: 'Only a server on this computer can be a local provider.',
      });
    if (config.e2ee && config.tier !== 'tee')
      context.addIssue({
        code: 'custom',
        path: ['e2ee'],
        message: 'End-to-end encryption applies only to enclave providers.',
      });
  });
