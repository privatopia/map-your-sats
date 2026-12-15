import { useEffect, useEffectEvent, useRef } from 'react';
import type { ChainConsentState } from '../ChainConsent/useChainConsent';

/** A chain action that waits for the visitor's consent and the public server's first answer. */
export type ConsentedChainAction =
  | { kind: 'wallet-refresh'; walletId: string }
  | { kind: 'liquid-refresh'; walletId: string }
  | { kind: 'wallet-kind-refresh'; walletId: string }
  | { kind: 'lookup'; text: string };

interface PendingAction {
  workspaceId: string;
  /** Aborted on Disconnect; the action is then dropped. */
  signal?: AbortSignal;
  action: ConsentedChainAction;
}

interface Inputs {
  consent: Pick<ChainConsentState, 'offered' | 'connected' | 'request' | 'signal'>;
  workspaceId?: string;
  /** Bitcoin chain data can be loaded now (the public server answered the status check). */
  canLoadChainData: boolean;
  /** Liquid scans can run now. */
  liquidReady: boolean;
  /** The public server could not be reached or asked to slow down: a waiting action is dropped. */
  connectionFailed: boolean;
  /** Runs an action with the state of the render in which it became possible. */
  run: (action: ConsentedChainAction) => void;
}

/**
 * Hosted build: a chain action in a workspace that is not connected asks the visitor first
 * (the consent dialog of `useChainConsent`). After "Connect" the action waits until the public
 * server answered the first status check and then runs; after "Stay offline" nothing is sent and
 * the action does not run, so the workspace keeps its offline reason. The demo and the
 * self-hosted build never ask (`consent.offered` is false there).
 */
export function useChainConsentActions({
  consent,
  workspaceId,
  canLoadChainData,
  liquidReady,
  connectionFailed,
  run,
}: Inputs) {
  /** This workspace may ask for consent and has none yet. */
  const needed = consent.offered && !consent.connected;
  const pending = useRef<PendingAction | undefined>(undefined);
  const runAction = useEffectEvent(run);
  useEffect(() => {
    const current = pending.current;
    if (!current) return;
    if (current.workspaceId !== workspaceId || current.signal?.aborted || connectionFailed) {
      pending.current = undefined;
      return;
    }
    const ready = current.action.kind === 'liquid-refresh' ? liquidReady : canLoadChainData;
    if (!ready) return;
    pending.current = undefined;
    runAction(current.action);
  }, [workspaceId, canLoadChainData, liquidReady, connectionFailed]);

  /**
   * Asks for consent when this workspace needs it. Resolves true when the visitor agreed; the
   * action, if any, then runs once the connection is ready. Resolves false otherwise.
   */
  async function request(action?: ConsentedChainAction): Promise<boolean> {
    const id = workspaceId;
    if (!needed || !id) return false;
    pending.current = undefined;
    const accepted = await consent.request();
    if (!accepted) return false;
    if (action) pending.current = { workspaceId: id, signal: consent.signal(), action };
    return true;
  }
  return { needed, request };
}
