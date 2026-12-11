import { useSyncExternalStore } from 'react';
import { BUILD_MODE, type BuildMode } from '../../buildMode';
import {
  createPublicChainConsent,
  DEFAULT_PUBLIC_CHAIN_PROVIDER,
  type PublicChainProviderId,
} from '../../Core/ChainData/esplora/consent';
import type { UnlockedWorkspace } from '../../Core/Workspace/Session/WorkspaceStore';
import {
  abortPublicChainRequests,
  chainConsentFor,
  chainConsentPrompts,
  consentUiMode,
  offersPublicChainConsent,
  PUBLIC_CHAIN_PROVIDER_NAMES,
  publicChainSignal,
  withPublicChainConsent,
} from './chainConsent';

type ConsentSession = Pick<UnlockedWorkspace, 'data' | 'edit'>;

/** Stores the visitor's consent outside the undo history. */
export function connectPublicChain(
  session: ConsentSession,
  provider: PublicChainProviderId = DEFAULT_PUBLIC_CHAIN_PROVIDER,
) {
  session.edit(
    (workspace) => withPublicChainConsent(workspace, createPublicChainConsent(provider)),
    false,
  );
}

/** Removes the consent outside the undo history and aborts running public requests. */
export function disconnectPublicChain(session: ConsentSession) {
  abortPublicChainRequests(session.data.id);
  session.edit((workspace) => withPublicChainConsent(workspace, undefined), false);
}

/**
 * Consent state of one open workspace for public chain servers.
 *
 * `consent` is the only value request code may act on: it comes from
 * `currentPublicChainConsent` with the real build mode, so it stays undefined in the demo, in
 * the self-hosted build and for an outdated consent. `connected` drives the indicator.
 * `request()` resolves true when requests may start, asking the visitor first if needed.
 */
export function useChainConsent(session: ConsentSession | undefined, mode: BuildMode = BUILD_MODE) {
  const pending = useSyncExternalStore(chainConsentPrompts.subscribe, chainConsentPrompts.get);
  const workspace = session?.data;
  const offered = offersPublicChainConsent(workspace, mode);
  const shown = chainConsentFor(workspace, consentUiMode(mode));
  const consent = chainConsentFor(workspace, mode);
  return {
    /** This build can ask public servers for this workspace (hosted and not the demo). */
    offered,
    /** The consent that allows public requests now; undefined means stay offline. */
    consent,
    /** A current consent is stored, so the indicator shows the provider. */
    connected: !!shown,
    provider: shown?.provider,
    providerName: shown ? PUBLIC_CHAIN_PROVIDER_NAMES[shown.provider] : undefined,
    /** The consent dialog is open for this workspace. */
    asking: !!workspace && pending?.workspaceId === workspace.id,
    /** Aborted when the visitor disconnects this workspace. */
    signal: () => (workspace ? publicChainSignal(workspace.id) : undefined),
    /** Resolves true once requests may start; shows the consent dialog when needed. */
    request: async (): Promise<boolean> => {
      if (!workspace || !offered) return false;
      if (shown) return true;
      return chainConsentPrompts.ask(workspace.id);
    },
    connect: () => {
      if (session && offered) connectPublicChain(session);
    },
    disconnect: () => {
      if (session) disconnectPublicChain(session);
    },
  };
}
export type ChainConsentState = ReturnType<typeof useChainConsent>;
