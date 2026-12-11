import { BUILD_MODE, type BuildMode } from '../../buildMode';
import {
  currentPublicChainConsent,
  type PublicChainConsent,
  type PublicChainProviderId,
} from './esplora/consent';
import { resetAllThrottles } from './esplora/throttle';

/**
 * Which workspace may ask a public chain server right now (hosted build only).
 *
 * The chain layer's functions take no workspace, so the open workspace's consent is published
 * here and every public request reads it first. Without an open route nothing is sent: no
 * history, no transaction, no tip height. This module holds no URL; the Esplora client and its
 * readers are reached only through `esplora/routing.ts`.
 *
 * Seam for the consent UI: call `syncPublicChainGate` with the open workspace whenever it or its
 * consent changes (the app does this from a layout effect, and the consent dialog right after
 * the visitor agreed), and `closePublicChainGate` on Disconnect.
 */

export interface PublicChainRoute {
  readonly workspaceId: string;
  readonly provider: PublicChainProviderId;
  /** Aborted when the visitor disconnects this workspace; every public request follows it. */
  readonly signal: AbortSignal;
}

type GateWorkspace = { id: string; demo: boolean; publicChainAccess?: PublicChainConsent };

let route: PublicChainRoute | undefined;
const listeners = new Set<() => void>();

function publish(next: PublicChainRoute | undefined) {
  if (
    next?.workspaceId === route?.workspaceId &&
    next?.provider === route?.provider &&
    next?.signal === route?.signal
  )
    return;
  route = next;
  for (const listener of listeners) listener();
}

/**
 * Open the gate for `workspace` when `currentPublicChainConsent` allows it, or close it. The one
 * function consent code calls; `signal` is the workspace's disconnect signal.
 */
export function syncPublicChainGate(
  workspace: GateWorkspace | undefined,
  signal?: AbortSignal,
  mode: BuildMode = BUILD_MODE,
): PublicChainRoute | undefined {
  const consent = workspace ? currentPublicChainConsent(workspace, mode) : undefined;
  if (!workspace || !consent || signal?.aborted) {
    publish(undefined);
    return undefined;
  }
  publish({
    workspaceId: workspace.id,
    provider: consent.provider,
    signal:
      signal ??
      (route?.workspaceId === workspace.id && route.provider === consent.provider
        ? route.signal
        : new AbortController().signal),
  });
  return route;
}

/**
 * Disconnect: close the gate (for `workspaceId` only, when given) and reset every provider
 * throttle, so a later Connect starts without an old backoff or unavailable state.
 */
export function closePublicChainGate(workspaceId?: string): void {
  if (workspaceId === undefined || route?.workspaceId === workspaceId) publish(undefined);
  resetAllThrottles();
}

/** The open route, or undefined: then a public request must not be built. */
export function publicChainRoute(): PublicChainRoute | undefined {
  return route && !route.signal.aborted ? route : undefined;
}

export function subscribePublicChainGate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
