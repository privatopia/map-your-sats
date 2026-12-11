import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backendLiquidNetworks } from '../../../Core/ChainData/liquidApi';
import type { ScanProgress } from '../../../Core/ChainData/api';
import { LiquidDescriptorError } from '../../../Core/Liquid/descriptor';
import { liquidNetworkFor, type LiquidNetwork } from '../../../Core/Liquid/network';
import type { LiquidPrimitives } from '../../../Core/Liquid/primitives';
import type { ChainDataAcquisition } from '../../../Core/Workspace/Session/chainDataAcquisition';
import {
  createLiquidWallet,
  verifyLiquidWalletAddresses,
} from '../../../Core/Workspace/Wallets/liquidWallets';
import { removeLiquidWallet } from '../../../Core/Workspace/Wallets/liquidWalletRemoval';
import { LiquidImportSecretError } from '../../../Core/Workspace/Wallets/privateMaterial';
import type { Workspace } from '../../../Core/Workspace/workspace';
import type { WorkspaceCore } from '../workspaceCore';
import { loadLiquidSupport } from './liquidPrimitives';
import { chainConsentFor } from '../../ChainConsent/chainConsent';

/** Colour of a new Liquid wallet: Liquid's teal, apart from Bitcoin's orange. */
export const LIQUID_WALLET_COLOR = '#17becf';

/** Whether the Liquid library is loaded in this page. */
export type LiquidSupportStatus = 'idle' | 'loading' | 'ready' | 'not-installed' | 'failed';
/** Whether the backend serves the Liquid network paired with the workspace. */
export type LiquidBackendStatus = 'unknown' | 'checking' | 'available' | 'unavailable' | 'failed';

export interface LiquidScanState {
  status: 'queued' | 'scanning' | 'done' | 'partial' | 'failed';
  progress?: ScanProgress;
  /** Why the scan failed, in words for the user. */
  message?: string;
}

export interface LiquidWalletsController {
  network?: LiquidNetwork;
  support: LiquidSupportStatus;
  backend: LiquidBackendStatus;
  /** The state of each wallet's scan in this session. */
  scans: Readonly<Record<string, LiquidScanState>>;
  /** Scans can run: the library is loaded, the backend serves Liquid and edits are allowed. */
  canScan: boolean;
  /**
   * Hosted: the workspace is not connected to a public server yet. Refresh then asks for consent
   * and scans after Connect.
   */
  notConnected?: boolean;
  /** Load the library and check the backend, for a dialog that is about to add a wallet. */
  prepare: () => void;
  /** Add a Liquid wallet from a CT descriptor and scan it. Returns an error message for the
   * form, or undefined when the wallet was added. */
  add: (input: { name: string; descriptor: string }) => string | undefined;
  refresh: (walletId: string) => void;
  /** Stop a queued or running scan; its state clears at once and a late result is ignored. */
  cancel: (walletId: string) => void;
  /** Stop watching a wallet, in one undoable edit. */
  remove: (walletId: string) => void;
}

interface Inputs {
  core: Pick<WorkspaceCore, 'activeWorkspace' | 'workspaceId' | 'edit'> & {
    workspaces: Pick<WorkspaceCore['workspaces'], 'getUnlocked'>;
  };
  transactions: ChainDataAcquisition;
  /** Edits are allowed: the workspace is shown, unlocked and not previewing a tour. */
  editable: boolean;
  gap: number;
  maxIndex: number;
}

const NO_SCANS: Readonly<Record<string, LiquidScanState>> = {};

/** Messages for errors whose class guarantees they hold no input text or key material. */
function scanFailure(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The Liquid wallet scan failed.';
}

function importFailure(error: unknown): string {
  if (error instanceof LiquidImportSecretError || error instanceof LiquidDescriptorError)
    return error.message;
  // Core's own validation messages name the rule, never the input.
  return error instanceof Error ? error.message : 'The Liquid wallet could not be added.';
}

/**
 * Liquid wallets of the active workspace: the Liquid library loaded on demand, the backend's
 * Liquid network, adding, scanning and removing wallets. The library loads only once the
 * workspace has a Liquid wallet or the user starts adding one, so other users never download
 * it. Scans run one at a time; each result is accepted by the session as an observation.
 */
export function useLiquidWallets({
  core,
  transactions,
  editable,
  gap,
  maxIndex,
}: Inputs): LiquidWalletsController {
  const workspace = core.activeWorkspace;
  const network = workspace ? liquidNetworkFor(workspace.network) : undefined;
  const liquidWallets = workspace?.wallets.liquid;
  const demo = !!workspace?.demo;
  // Hosted: the public server serves Liquid only while this workspace is connected, so the
  // check runs again on Connect and Disconnect (it sends no request either way).
  const publicProvider = chainConsentFor(workspace)?.provider;
  const [requested, setRequested] = useState(false);
  const wanted = requested || !!liquidWallets?.length;
  const [support, setSupport] = useState<{
    status: Exclude<LiquidSupportStatus, 'idle' | 'loading'>;
    primitives?: LiquidPrimitives;
  }>();
  const [backend, setBackend] = useState<{ network: LiquidNetwork; status: LiquidBackendStatus }>();
  const supportStatus: LiquidSupportStatus = support?.status ?? (wanted ? 'loading' : 'idle');
  const backendStatus: LiquidBackendStatus =
    demo || !network
      ? 'unavailable'
      : backend?.network === network
        ? backend.status
        : wanted
          ? 'checking'
          : 'unknown';

  const loading = wanted && !support;
  useEffect(() => {
    if (!loading) return;
    let current = true;
    void loadLiquidSupport().then((loaded) => {
      if (current)
        setSupport(
          loaded.status === 'ready'
            ? { status: 'ready', primitives: loaded.primitives }
            : { status: loaded.status },
        );
    });
    return () => {
      current = false;
    };
  }, [loading]);

  const bitcoinNetwork = workspace?.network;
  useEffect(() => {
    if (!wanted || !network || !bitcoinNetwork || demo) return;
    const controller = new AbortController();
    backendLiquidNetworks(
      AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      bitcoinNetwork,
    ).then(
      (served) => {
        if (!controller.signal.aborted)
          setBackend({ network, status: served.includes(network) ? 'available' : 'unavailable' });
      },
      () => {
        if (!controller.signal.aborted) setBackend({ network, status: 'failed' });
      },
    );
    return () => controller.abort();
  }, [wanted, network, bitcoinNetwork, demo, publicProvider]);

  // One scan at a time per session; a workspace switch or lock cancels the rest, and the
  // states of the previous session are not shown.
  const sessionId = core.workspaceId;
  const [scanStates, setScanStates] = useState<{
    sessionId?: string;
    states: Record<string, LiquidScanState>;
  }>({ states: {} });
  const scans = scanStates.sessionId === sessionId ? scanStates.states : NO_SCANS;
  const lifetime = useRef<{
    id?: string;
    controller: AbortController;
    queue: Promise<void>;
    /** Each wallet's queued or running scan, to cancel it alone. */
    running: Map<string, AbortController>;
  }>({ controller: new AbortController(), queue: Promise.resolve(), running: new Map() });
  const attempted = useRef(new Set<string>());
  useEffect(() => {
    const owned = {
      id: sessionId,
      controller: new AbortController(),
      queue: Promise.resolve(),
      running: new Map<string, AbortController>(),
    };
    lifetime.current = owned;
    attempted.current = new Set();
    return () => owned.controller.abort();
  }, [sessionId]);

  const primitives = support?.primitives;
  const canScan = !!primitives && backendStatus === 'available' && editable && !demo;
  const setScan = useCallback(
    (walletId: string, state: LiquidScanState | undefined, owner = lifetime.current.id) =>
      setScanStates((current) => {
        const states = current.sessionId === owner ? { ...current.states } : {};
        if (state) states[walletId] = state;
        else delete states[walletId];
        return { sessionId: owner, states };
      }),
    [],
  );
  const scanGap = Math.min(100, Math.max(1, Math.floor(gap)));
  const scanLimit = Math.min(1000, Math.max(1, Math.floor(maxIndex)));

  const scan = useCallback(
    (walletId: string) => {
      if (!primitives) return;
      const owned = lifetime.current;
      if (owned.running.has(walletId)) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([owned.controller.signal, controller.signal]);
      owned.running.set(walletId, controller);
      const report = (state: LiquidScanState | undefined) => {
        if (!signal.aborted) setScan(walletId, state, owned.id);
      };
      attempted.current.add(walletId);
      report({ status: 'queued' });
      const run = async () => {
        if (signal.aborted) return;
        const current = owned.id ? core.workspaces.getUnlocked(owned.id)?.data : undefined;
        const wallet = current?.wallets.liquid?.find((entry) => entry.id === walletId);
        if (!current || !wallet) return report(undefined);
        try {
          verifyLiquidWalletAddresses(wallet, current.network, primitives);
        } catch {
          return report({
            status: 'failed',
            message: 'The saved addresses of this wallet do not match its descriptor.',
          });
        }
        report({ status: 'scanning' });
        try {
          const result = await transactions.observe.liquidWallet(walletId, {
            primitives,
            gap: scanGap,
            maxIndex: scanLimit,
            signal,
            onProgress: (progress) => report({ status: 'scanning', progress }),
          });
          if (!result) return report(undefined);
          report({ status: result.wallet.scanComplete ? 'done' : 'partial' });
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError')
            return report(undefined);
          report({ status: 'failed', message: scanFailure(error) });
        }
      };
      // The Core call settles on cancel, so a stuck scan never holds up the queue.
      owned.queue = owned.queue.then(run).finally(() => {
        if (owned.running.get(walletId) === controller) owned.running.delete(walletId);
      });
    },
    [primitives, transactions, core.workspaces, setScan, scanGap, scanLimit],
  );

  // New wallets are scanned as soon as scans can run, once per session.
  useEffect(() => {
    if (!canScan) return;
    for (const wallet of liquidWallets ?? [])
      if (!wallet.scannedAt && !attempted.current.has(wallet.id)) scan(wallet.id);
  }, [canScan, liquidWallets, scan]);

  const { edit } = core;
  return useMemo(
    () => ({
      network,
      support: supportStatus,
      backend: backendStatus,
      scans,
      canScan,
      prepare: () => setRequested(true),
      add: ({ name, descriptor }) => {
        if (!workspace || !primitives) return 'Liquid support is not installed yet.';
        let wallet;
        try {
          wallet = createLiquidWallet(
            { id: crypto.randomUUID(), name, color: LIQUID_WALLET_COLOR, descriptor },
            workspace,
            primitives,
          );
        } catch (error) {
          return importFailure(error);
        }
        const id = workspace.id;
        edit((current: Workspace) => {
          if (current.id !== id) return current;
          try {
            // Recheck against the latest workspace; the form's snapshot may be stale.
            createLiquidWallet(wallet, current, primitives);
          } catch {
            return current;
          }
          return {
            ...current,
            wallets: { ...current.wallets, liquid: [...(current.wallets.liquid ?? []), wallet] },
          };
        });
        return undefined;
      },
      refresh: (walletId) => {
        if (canScan) scan(walletId);
      },
      cancel: (walletId) => {
        const owned = lifetime.current;
        owned.running.get(walletId)?.abort();
        owned.running.delete(walletId);
        setScan(walletId, undefined, owned.id);
      },
      remove: (walletId) => {
        if (!editable) return;
        lifetime.current.running.get(walletId)?.abort();
        lifetime.current.running.delete(walletId);
        setScan(walletId, undefined);
        edit((current) => removeLiquidWallet(current, walletId));
      },
    }),
    [
      network,
      supportStatus,
      backendStatus,
      scans,
      canScan,
      workspace,
      primitives,
      edit,
      scan,
      editable,
      setScan,
    ],
  );
}
