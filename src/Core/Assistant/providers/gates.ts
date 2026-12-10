// The gates every request to a provider passes before anything is sent, adapted from
// Kassiber's `providers/gates.rs` (enabled, acknowledged for off-device use, still at the
// endpoint the caller means) and `providers/checks.rs` (the last explicit check belongs to
// the address it was made at). Map Your Sats binds the acknowledgement itself to the
// endpoint: an edited address, tier or encryption needs a new acknowledgement.
import { z } from 'zod';
import {
  ASSISTANT_E2EE_SCHEMES,
  assistantProviderConfigSchema,
  type AssistantE2eeScheme,
  type AssistantProviderConfig,
} from '../providerConfig';
import { ASSISTANT_TIERS, isRemoteTier, type AssistantTier } from '../vocabulary';

/**
 * What the user acknowledged: that requests to this provider leave the computer. It names the
 * endpoint it was given for, so it lapses when the endpoint changes.
 */
export interface AssistantProviderAcknowledgement {
  providerId: string;
  baseUrl: string;
  tier: AssistantTier;
  e2ee?: AssistantE2eeScheme;
  acknowledgedAt: string;
}

export const assistantProviderAcknowledgementSchema: z.ZodType<AssistantProviderAcknowledgement> =
  z.strictObject({
    providerId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
    baseUrl: z.string().min(1).max(500),
    tier: z.enum(ASSISTANT_TIERS),
    e2ee: z.enum(ASSISTANT_E2EE_SCHEMES).optional(),
    acknowledgedAt: z.iso.datetime({ offset: true }),
  });

/** A provider as the gates see it: its configuration and the user's settings for it. */
export interface AssistantProviderGateState {
  config: AssistantProviderConfig;
  /** Switched on by the user. A stored provider without the flag counts as enabled. */
  enabled?: boolean;
  acknowledgement?: AssistantProviderAcknowledgement;
}

/**
 * Why a request may not go out, in gate order.
 * - `provider-invalid`: the configuration no longer passes the provider schema.
 * - `provider-disabled`: the user switched the provider off.
 * - `acknowledgement-required`: an off-device provider was never acknowledged.
 * - `acknowledgement-stale`: the address, tier or encryption changed since the
 *   acknowledgement.
 * - `provider-changed`: the request was prepared for another endpoint than the provider has.
 */
export const ASSISTANT_PROVIDER_GATE_REASONS = [
  'provider-invalid',
  'provider-disabled',
  'acknowledgement-required',
  'acknowledgement-stale',
  'provider-changed',
] as const;
export type AssistantProviderGateReason = (typeof ASSISTANT_PROVIDER_GATE_REASONS)[number];

export type AssistantProviderGateResult =
  | { ok: true; config: AssistantProviderConfig }
  | { ok: false; reason: AssistantProviderGateReason };

/** The endpoint a request is bound to: what the preview showed and the user confirmed. */
export interface AssistantProviderEndpoint {
  providerId: string;
  baseUrl: string;
  tier: AssistantTier;
  e2ee?: AssistantE2eeScheme;
}

export const assistantProviderEndpoint = (
  config: AssistantProviderConfig,
): AssistantProviderEndpoint => ({
  providerId: config.id,
  baseUrl: config.baseUrl,
  tier: config.tier,
  ...(config.e2ee ? { e2ee: config.e2ee } : {}),
});

const normalizedUrl = (value: string): string | undefined => {
  try {
    return new URL(value).href.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
};

function sameEndpoint(a: AssistantProviderEndpoint, b: AssistantProviderEndpoint): boolean {
  const url = normalizedUrl(a.baseUrl);
  return (
    a.providerId === b.providerId &&
    url !== undefined &&
    url === normalizedUrl(b.baseUrl) &&
    a.tier === b.tier &&
    a.e2ee === b.e2ee
  );
}

/** Records the user's acknowledgement for the provider's current endpoint. */
export function acknowledgeAssistantProvider(
  config: AssistantProviderConfig,
  now: Date = new Date(),
): AssistantProviderAcknowledgement {
  const parsed = assistantProviderConfigSchema.parse(config);
  return { ...assistantProviderEndpoint(parsed), acknowledgedAt: now.toISOString() };
}

/** Whether an acknowledgement still covers the provider's current endpoint. */
export const isAssistantAcknowledgementCurrent = (
  acknowledgement: AssistantProviderAcknowledgement,
  config: AssistantProviderConfig,
): boolean => sameEndpoint(acknowledgement, assistantProviderEndpoint(config));

/**
 * Runs the gates in order: a valid configuration, enabled, acknowledged for off-device use
 * (the local tier, which the schema keeps on this computer, needs none), the acknowledgement
 * still at the current endpoint, and, when given, the endpoint the request was prepared for.
 * Contacts nothing. Every path that sends to a provider calls this first, the connection test
 * included when it sends a prompt.
 */
export function checkAssistantProviderGates(
  state: AssistantProviderGateState,
  expected?: AssistantProviderEndpoint,
): AssistantProviderGateResult {
  const parsed = assistantProviderConfigSchema.safeParse(state.config);
  if (!parsed.success) return { ok: false, reason: 'provider-invalid' };
  const config = parsed.data;
  if (state.enabled === false) return { ok: false, reason: 'provider-disabled' };
  if (isRemoteTier(config.tier)) {
    const acknowledgement = state.acknowledgement;
    if (
      !acknowledgement ||
      !assistantProviderAcknowledgementSchema.safeParse(acknowledgement).success
    )
      return { ok: false, reason: 'acknowledgement-required' };
    if (!isAssistantAcknowledgementCurrent(acknowledgement, config))
      return { ok: false, reason: 'acknowledgement-stale' };
  }
  if (expected && !sameEndpoint(expected, assistantProviderEndpoint(config)))
    return { ok: false, reason: 'provider-changed' };
  return { ok: true, config };
}

// ---------------------------------------------------------------------------------------------
// Last explicit check
// ---------------------------------------------------------------------------------------------

/** Most model IDs kept from one check (Kassiber's `MAX_SAVED_MODELS`). */
export const MAX_SAVED_PROVIDER_MODELS = 1_000;

/**
 * The result of the last check the user started, so settings can show it without contacting
 * the provider. It belongs to the endpoint it was made at.
 */
export interface AssistantProviderCheck {
  providerId: string;
  baseUrl: string;
  checkedAt: string;
  /** Model IDs the provider listed, capped. */
  models: string[];
  /** Error code of a failed check (the provider client's codes); absent on success. */
  error?: string;
}

export const assistantProviderCheckSchema: z.ZodType<AssistantProviderCheck> = z.strictObject({
  providerId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  baseUrl: z.string().min(1).max(500),
  checkedAt: z.iso.datetime({ offset: true }),
  models: z.array(z.string().min(1).max(200)).max(MAX_SAVED_PROVIDER_MODELS),
  error: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,63}$/)
    .optional(),
});

/** A check record for the provider's current endpoint, keeping at most 1,000 models. */
export function assistantProviderCheck(
  config: AssistantProviderConfig,
  result: { models: readonly string[]; error?: string },
  now: Date = new Date(),
): AssistantProviderCheck {
  return {
    providerId: config.id,
    baseUrl: config.baseUrl,
    checkedAt: now.toISOString(),
    models: result.models.slice(0, MAX_SAVED_PROVIDER_MODELS),
    ...(result.error ? { error: result.error } : {}),
  };
}

/**
 * The stored check if it was made at the provider's current address, otherwise `undefined`.
 * A new address hides the old result; the caller clears it when the API key changes.
 */
export function currentAssistantProviderCheck(
  check: AssistantProviderCheck | undefined,
  config: AssistantProviderConfig,
): AssistantProviderCheck | undefined {
  if (!check || check.providerId !== config.id) return undefined;
  const url = normalizedUrl(check.baseUrl);
  return url !== undefined && url === normalizedUrl(config.baseUrl) ? check : undefined;
}
