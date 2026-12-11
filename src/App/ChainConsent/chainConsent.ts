import { BUILD_MODE, type BuildMode } from '../../buildMode';
import {
  currentPublicChainConsent,
  type PublicChainConsent,
  type PublicChainProviderId,
} from '../../Core/ChainData/esplora/consent';
import type { Workspace } from '../../Core/Workspace/workspace';
import { DEMO_WORKSPACE_ID } from '../FrontPage/demoWorkspace';

/** Names shown for each provider id. The consent text in `consent.ts` names them too. */
export const PUBLIC_CHAIN_PROVIDER_NAMES = Object.freeze({
  blockstream: 'Blockstream',
} as const satisfies Record<PublicChainProviderId, string>);

/**
 * The build mode the consent UI shows. The hosted build is the one that asks public servers,
 * so its consent dialog, indicator and Disconnect action treat it as `public-esplora` even
 * while `buildModeFor(true)` still says `none`. Requests never use this: they go through
 * `chainConsentFor(…, BUILD_MODE)`, which stays closed until the routing switches the hosted
 * build to `public-esplora`. Once it has, this equals `BUILD_MODE` for both builds.
 */
export function consentUiMode(mode: BuildMode = BUILD_MODE): BuildMode {
  return mode.hosted && mode.chainAccess === 'none'
    ? { ...mode, chainAccess: 'public-esplora' }
    : mode;
}

/**
 * The hosted demo is a normal workspace with a fixed id (its `demo` flag is false), and the
 * legacy synthetic workspace has the flag. Neither ever asks a public server.
 */
export function isDemoWorkspace(workspace: Pick<Workspace, 'id' | 'demo'>): boolean {
  return workspace.demo || workspace.id === DEMO_WORKSPACE_ID;
}

/** Whether this build may ask for consent in this workspace: hosted, and never the demo. */
export function offersPublicChainConsent(
  workspace: Pick<Workspace, 'id' | 'demo'> | undefined,
  mode: BuildMode = BUILD_MODE,
): boolean {
  return (
    !!workspace &&
    !isDemoWorkspace(workspace) &&
    consentUiMode(mode).chainAccess === 'public-esplora'
  );
}

/**
 * The consent that allows public requests for this workspace now, or undefined. Use this
 * rather than `currentPublicChainConsent` directly: it also closes the gate for the hosted demo.
 */
export function chainConsentFor(
  workspace: Pick<Workspace, 'id' | 'demo' | 'publicChainAccess'> | undefined,
  mode: BuildMode = BUILD_MODE,
) {
  return workspace && !isDemoWorkspace(workspace)
    ? currentPublicChainConsent(workspace, mode)
    : undefined;
}

/** The workspace with this consent stored, or without any consent when `consent` is undefined. */
export function withPublicChainConsent(
  workspace: Workspace,
  consent: PublicChainConsent | undefined,
): Workspace {
  if (!consent) {
    if (!('publicChainAccess' in workspace)) return workspace;
    const { publicChainAccess: _removed, ...rest } = workspace;
    return rest;
  }
  return { ...workspace, publicChainAccess: consent };
}

/* One pending consent question at a time, shared by every caller in this page. */

export interface ChainConsentPrompt {
  workspaceId: string;
  resolve: (accepted: boolean) => void;
}
let prompt: ChainConsentPrompt | undefined;
const listeners = new Set<() => void>();
function setPrompt(next: ChainConsentPrompt | undefined) {
  prompt = next;
  for (const listener of listeners) listener();
}
export const chainConsentPrompts = {
  get: () => prompt,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Opens the dialog for this workspace. A question for another workspace is declined. */
  ask(workspaceId: string): Promise<boolean> {
    if (prompt?.workspaceId === workspaceId) {
      const pending = prompt;
      return new Promise((resolve) => {
        const previous = pending.resolve;
        pending.resolve = (accepted) => {
          previous(accepted);
          resolve(accepted);
        };
      });
    }
    prompt?.resolve(false);
    return new Promise((resolve) => setPrompt({ workspaceId, resolve }));
  },
  /** Closes the dialog with the visitor's answer. */
  settle(accepted: boolean) {
    const pending = prompt;
    setPrompt(undefined);
    pending?.resolve(accepted);
  },
};

/* Disconnect aborts every public request of that workspace that is still running. */

const controllers = new Map<string, AbortController>();
/** Signal for public requests of this workspace; aborted when the visitor disconnects. */
export function publicChainSignal(workspaceId: string): AbortSignal {
  let controller = controllers.get(workspaceId);
  if (!controller || controller.signal.aborted) {
    controller = new AbortController();
    controllers.set(workspaceId, controller);
  }
  return controller.signal;
}
export function abortPublicChainRequests(workspaceId: string) {
  const controller = controllers.get(workspaceId);
  controllers.delete(workspaceId);
  controller?.abort(new DOMException('Disconnected from the public server.', 'AbortError'));
}
