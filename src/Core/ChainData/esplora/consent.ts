import { z } from 'zod';
import type { BuildMode } from '../../../buildMode';

/**
 * Consent to ask a public block explorer, stored inside the encrypted workspace.
 *
 * This module holds no URL on purpose: the workspace schema imports it, so it ships in every
 * bundle. Base URLs live in `contract.ts`, which only the Esplora client imports.
 */

/** Public chain providers the hosted build may ask. Blockstream only in the first version. */
export const PUBLIC_CHAIN_PROVIDER_IDS = ['blockstream'] as const;
export type PublicChainProviderId = (typeof PUBLIC_CHAIN_PROVIDER_IDS)[number];
export const DEFAULT_PUBLIC_CHAIN_PROVIDER: PublicChainProviderId = 'blockstream';

export function isPublicChainProviderId(value: unknown): value is PublicChainProviderId {
  return (PUBLIC_CHAIN_PROVIDER_IDS as readonly unknown[]).includes(value);
}

/**
 * A provider id as stored in a workspace. Only the format is checked, so a workspace still
 * opens after a provider leaves the table; such a consent is simply no longer current.
 */
export const storedProviderIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

/**
 * Version of the consent text below together with the provider table in `contract.ts`.
 * Raise it whenever either changes in a way the visitor must see: every stored consent with
 * an older version is then asked again. A test pins a fingerprint of both.
 */
export const PUBLIC_CHAIN_CONSENT_TEXT_VERSION = 2;

/** Approved English consent copy. The German copy lives with the UI translations. */
export const PUBLIC_CHAIN_CONSENT_TEXT = Object.freeze({
  blockstream: Object.freeze({
    title: 'Connect to a public server?',
    body: 'This site has no node of its own. To load your transactions it asks a public block explorer, run by Blockstream. Blockstream will see your IP address, that you use Map Your Sats, and every address and transaction of the wallets in this workspace. From that it can tell that these addresses belong to one person, including KYC and noKYC wallets you keep here together. It does not see your keys, labels, trades or confidential (hidden) Liquid amounts. Liquid fees and amounts that are not hidden are public on the chain. A VPN or Tor Browser hides your IP address, not the link between your addresses. For real privacy, run Map Your Sats with your own node.',
    accept: 'Connect to Blockstream',
    decline: 'Stay offline',
  }),
} as const satisfies Record<
  PublicChainProviderId,
  { title: string; body: string; accept: string; decline: string }
>);

/** One consent per workspace, covering its Bitcoin and its Liquid network. */
export interface PublicChainConsent {
  /** Provider id the visitor agreed to; see `PUBLIC_CHAIN_PROVIDER_IDS`. */
  provider: string;
  /** When the visitor agreed, ISO 8601 with offset. */
  acceptedAt: string;
  /** `PUBLIC_CHAIN_CONSENT_TEXT_VERSION` of the text the visitor saw. */
  textVersion: number;
}

export const publicChainConsentSchema: z.ZodType<PublicChainConsent> = z.object({
  provider: storedProviderIdSchema,
  acceptedAt: z.iso.datetime({ offset: true }),
  textVersion: z.number().int().min(1).max(1_000_000),
});

/** A consent the visitor gives now, for the current text. */
export function createPublicChainConsent(
  provider: PublicChainProviderId,
  now: Date = new Date(),
): PublicChainConsent {
  return {
    provider,
    acceptedAt: now.toISOString(),
    textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
  };
}

/**
 * Id of the hosted demo workspace. The demo is a normal workspace (its `demo` flag is false), so
 * the gate below recognises it by this id as well and never lets it ask a public server.
 */
export const HOSTED_DEMO_WORKSPACE_ID = '7e570000-0000-4000-8000-000000000001';

/**
 * The single gate for public chain requests: the consent that allows them right now, or
 * undefined. Undefined unless this build reaches chain data through public servers, the
 * workspace is not a demo (by flag or by the hosted demo's id), and it holds a consent for a
 * known provider and the current text. A stale consent stays stored but asks again; a
 * self-hosted build ignores it.
 */
export function currentPublicChainConsent(
  workspace: { id?: string; demo: boolean; publicChainAccess?: PublicChainConsent },
  mode: BuildMode,
): (PublicChainConsent & { provider: PublicChainProviderId }) | undefined {
  const consent = workspace.publicChainAccess;
  if (mode.chainAccess !== 'public-esplora' || workspace.demo || !consent) return undefined;
  if (workspace.id === HOSTED_DEMO_WORKSPACE_ID) return undefined;
  if (!isPublicChainProviderId(consent.provider)) return undefined;
  if (consent.textVersion !== PUBLIC_CHAIN_CONSENT_TEXT_VERSION) return undefined;
  return consent as PublicChainConsent & { provider: PublicChainProviderId };
}
