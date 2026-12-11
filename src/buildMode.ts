/**
 * Build policy only, fixed when the bundle is built and never saved in a workspace.
 *
 * A normal build talks to the user's own Map Your Sats server, which proxies their Bitcoin Core
 * and Electrum server. The hosted build is a static site without any backend: workspaces,
 * derivation and analysis stay in the browser and no chain data can be loaded.
 *
 * Chain access is a separate value so the hosted build can add another source without touching
 * the places that only ask whether this build has a backend:
 * - `self-hosted-backend`: the user's own server at `/api/rpc`.
 * - `public-esplora`: public Esplora servers from the fixed provider table, asked from the
 *   browser only while the open workspace holds a current consent
 *   (`currentPublicChainConsent` in `Core/ChainData/esplora/consent.ts`).
 * - `none`: no chain data at all.
 */
export type ChainAccess = 'self-hosted-backend' | 'public-esplora' | 'none';

export interface BuildMode {
  /** Static, backend-free build served to the public. */
  hosted: boolean;
  /** Where live chain data, status and prices come from. */
  chainAccess: ChainAccess;
}

/**
 * Reads the MAPYOURSATS_HOSTED build setting. Only `1` and `true` select the hosted build;
 * unset, empty, `0` and `false` keep the normal build. Anything else is a typo that must not
 * silently produce the wrong kind of site.
 */
export function parseHostedFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '' || normalized === '0' || normalized === 'false') return false;
  throw new Error('MAPYOURSATS_HOSTED must be 1, true, 0, false or unset.');
}

export function buildModeFor(hosted: boolean): BuildMode {
  return { hosted, chainAccess: hosted ? 'none' : 'self-hosted-backend' };
}

/** True in the hosted build. Vite replaces the flag with a literal, so dead branches drop out. */
export const HOSTED_MODE: boolean = typeof __HOSTED_MODE__ !== 'undefined' && __HOSTED_MODE__;

export const BUILD_MODE: BuildMode = buildModeFor(HOSTED_MODE);

/** Why live chain data is unavailable in this build, or undefined when a backend may serve it. */
export function buildChainDataUnavailableReason(mode: BuildMode = BUILD_MODE): string | undefined {
  return mode.chainAccess === 'none'
    ? 'Browser-only mode: live chain data needs your own Map Your Sats installation.'
    : undefined;
}

/** Self-hosting guide and project page linked from the hosted build. */
export const SELF_HOSTING_URL = 'https://github.com/privatopia/map-your-sats#install';
export const PROJECT_PAGE_URL = 'https://privatopia.de/map-your-sats';
