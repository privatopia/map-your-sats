import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildModeFor, type BuildMode } from '../../../buildMode';
import {
  createPublicChainConsent,
  currentPublicChainConsent,
  HOSTED_DEMO_WORKSPACE_ID,
  DEFAULT_PUBLIC_CHAIN_PROVIDER,
  PUBLIC_CHAIN_CONSENT_TEXT,
  PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
  PUBLIC_CHAIN_PROVIDER_IDS,
  publicChainConsentSchema,
} from './consent';
import { PUBLIC_CHAIN_PROVIDERS } from './contract';

const publicMode: BuildMode = { hosted: true, chainAccess: 'public-esplora' };
const NOW = new Date('2026-12-11T09:00:00.000Z');

describe('public chain consent', () => {
  it('records the provider, the time and the current text version', () => {
    expect(createPublicChainConsent('blockstream', NOW)).toEqual({
      provider: 'blockstream',
      acceptedAt: '2026-12-11T09:00:00.000Z',
      textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
    });
    expect(DEFAULT_PUBLIC_CHAIN_PROVIDER).toBe('blockstream');
    expect(PUBLIC_CHAIN_PROVIDER_IDS).toEqual(['blockstream']);
  });

  it('allows requests only for a current consent on a public-server build', () => {
    const consent = createPublicChainConsent('blockstream', NOW);
    const workspace = { demo: false, publicChainAccess: consent };
    expect(currentPublicChainConsent(workspace, publicMode)).toEqual(consent);
    // No consent: offline.
    expect(currentPublicChainConsent({ demo: false }, publicMode)).toBeUndefined();
    // The demo stays offline even with a consent.
    expect(currentPublicChainConsent({ ...workspace, demo: true }, publicMode)).toBeUndefined();
    // A self-hosted or offline build ignores the consent; the hosted build honours it.
    expect(currentPublicChainConsent(workspace, buildModeFor(false))).toBeUndefined();
    expect(
      currentPublicChainConsent(workspace, { hosted: true, chainAccess: 'none' }),
    ).toBeUndefined();
    expect(currentPublicChainConsent(workspace, buildModeFor(true))).toEqual(consent);
  });

  it('keeps the hosted demo offline by its id, whatever its demo flag says', () => {
    const consent = createPublicChainConsent('blockstream', NOW);
    expect(
      currentPublicChainConsent(
        { id: HOSTED_DEMO_WORKSPACE_ID, demo: false, publicChainAccess: consent },
        publicMode,
      ),
    ).toBeUndefined();
    expect(
      currentPublicChainConsent(
        { id: '7e570000-0000-4000-8000-000000000002', demo: false, publicChainAccess: consent },
        publicMode,
      ),
    ).toEqual(consent);
  });

  it('asks again when the text version or the provider changed', () => {
    const consent = createPublicChainConsent('blockstream', NOW);
    for (const stale of [
      { ...consent, textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION - 1 },
      { ...consent, textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION + 1 },
      { ...consent, provider: 'mempool' },
    ])
      expect(
        currentPublicChainConsent({ demo: false, publicChainAccess: stale }, publicMode),
      ).toBeUndefined();
  });

  it('stores well-formed consents, also for providers that have since left the table', () => {
    const consent = createPublicChainConsent('blockstream', NOW);
    expect(publicChainConsentSchema.parse(consent)).toEqual(consent);
    expect(publicChainConsentSchema.parse({ ...consent, provider: 'retired-provider' })).toEqual({
      ...consent,
      provider: 'retired-provider',
    });
    for (const invalid of [
      { ...consent, provider: '' },
      { ...consent, provider: 'Blockstream' },
      { ...consent, provider: 'https://example.org' },
      { ...consent, provider: 'a'.repeat(33) },
      { ...consent, acceptedAt: 'yesterday' },
      { ...consent, textVersion: 0 },
      { ...consent, textVersion: 1.5 },
      { provider: 'blockstream', acceptedAt: consent.acceptedAt },
    ])
      expect(() => publicChainConsentSchema.parse(invalid)).toThrow();
  });

  it('names the provider and the KYC/noKYC linkability in every consent text', () => {
    for (const id of PUBLIC_CHAIN_PROVIDER_IDS) {
      const text = PUBLIC_CHAIN_CONSENT_TEXT[id];
      expect(text.body).toContain(PUBLIC_CHAIN_PROVIDERS[id].name);
      expect(text.accept).toContain(PUBLIC_CHAIN_PROVIDERS[id].name);
      expect(text.body).toContain('KYC and noKYC wallets');
      expect(text.body).toContain('A VPN or Tor Browser hides your IP address');
    }
  });

  it('promises only confidential Liquid amounts stay hidden from the provider', () => {
    // Liquid fees and explicit outputs are public on the chain; only blinded amounts are not.
    const body = PUBLIC_CHAIN_CONSENT_TEXT.blockstream.body;
    expect(body).not.toContain('trades or Liquid amounts');
    expect(body).toContain('confidential (hidden) Liquid amounts');
    expect(body).toContain('Liquid fees and amounts that are not hidden are public on the chain.');
  });

  it('pins the consent text and provider table to the consent text version', () => {
    // If this fails, the consent text or the provider table changed. Raise
    // PUBLIC_CHAIN_CONSENT_TEXT_VERSION so every visitor is asked again, then update both values.
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({ text: PUBLIC_CHAIN_CONSENT_TEXT, providers: PUBLIC_CHAIN_PROVIDERS }),
      )
      .digest('hex');
    expect({ version: PUBLIC_CHAIN_CONSENT_TEXT_VERSION, fingerprint }).toEqual({
      version: 2,
      fingerprint: 'ab987c9f6f32a38bed54929562b5d33e82d8161d3d9f774192d681aa8d7ad3e1',
    });
  });
});
