import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanProgress } from '../../../Core/ChainData/api';
import type { ChainDataAcquisition } from '../../../Core/Workspace/Session/chainDataAcquisition';
import type { AddressListEntry } from '../../../Core/Workspace/Wallets/addressList';
import {
  deriveUncheckedMultisigAddresses,
  type MultisigPolicy,
} from '../../../Core/Workspace/Wallets/multisig';
import {
  addWalletKind,
  createAddressSetWallet,
  createMultisigWallet,
  removeWalletKind,
  type WalletKindRecord,
} from '../../../Core/Workspace/Wallets/walletKinds';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { startingIndexScanFloor } from '../../../Core/Workspace/Wallets/multisigImport';
import type { WorkspaceCore } from '../workspaceCore';
import { BUILD_MODE } from '../../../buildMode';
import { chainConsentFor } from '../../ChainConsent/chainConsent';

/** Colour of a new multisig wallet and of a new address-list wallet. */
export const MULTISIG_WALLET_COLOR = '#8c564b';
export const ADDRESS_LIST_WALLET_COLOR = '#7f7f7f';

export interface WalletKindScanState {
  status: 'queued' | 'scanning' | 'done' | 'partial' | 'failed';
  progress?: ScanProgress;
  /** Why the scan failed, in words for the user. */
  message?: string;
}

export type WalletKindInput =
  | {
      kind: 'multisig';
      name: string;
      policy: MultisigPolicy;
      /** The file's first used address index (Caravan), raising the wallet's scan floor. */
      startingIndex?: number;
    }
  | { kind: 'address-list'; name: string; addresses: AddressListEntry[] };

export interface WalletKindsController {
  /** The state of each wallet's scan in this session. */
  scans: Readonly<Record<string, WalletKindScanState>>;
  /** Scans can run: chain data can be loaded and edits are allowed. */
  canScan: boolean;
  /** Hosted: the workspace is not connected to a public server yet; Refresh asks first. */
  notConnected?: boolean;
  /** Add a multisig or address-list wallet. Returns an error message for the form, or the new
   * wallet's ID. */
  add: (input: WalletKindInput) => { error: string } | { id: string };
  refresh: (walletId: string) => void;
  /** Stop a queued or running scan; a late result is ignored. */
  cancel: (walletId: string) => void;
  /** Stop watching a wallet, in one undoable edit. */
  remove: (walletId: string) => void;
}

interface Inputs {
  core: Pick<WorkspaceCore, 'activeWorkspace' | 'workspaceId' | 'edit'>;
  transactions: ChainDataAcquisition;
  /** Chain data can be loaded now. */
  canLoadChainData: boolean;
  /** Edits are allowed: the workspace is shown, unlocked and not previewing a tour. */
  editable: boolean;
  gap: number;
  maxIndex: number;
}

const NO_SCANS: Readonly<Record<string, WalletKindScanState>> = {};

function scanFailure(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The wallet scan failed.';
}

/**
 * Multisig and address-list wallets of the active workspace: adding, scanning and removing
 * them. Scans run one at a time; each result is accepted by the session as an observation.
 * New wallets are scanned once per session as soon as chain data can be loaded.
 */
export function useWalletKinds({
  core,
  transactions,
  canLoadChainData,
  editable,
  gap,
  maxIndex,
}: Inputs): WalletKindsController {
  const workspace = core.activeWorkspace;
  const multisig = workspace?.wallets.multisig;
  const addressSets = workspace?.wallets.addressSets;
  const demo = !!workspace?.demo;
  const sessionId = core.workspaceId;
  const [scanStates, setScanStates] = useState<{
    sessionId?: string;
    states: Record<string, WalletKindScanState>;
  }>({ states: {} });
  const scans = scanStates.sessionId === sessionId ? scanStates.states : NO_SCANS;
  const lifetime = useRef<{
    id?: string;
    controller: AbortController;
    queue: Promise<void>;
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

  const canScan = canLoadChainData && editable && !demo;
  const setScan = useCallback(
    (walletId: string, state: WalletKindScanState | undefined, owner = lifetime.current.id) =>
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
      const owned = lifetime.current;
      if (owned.running.has(walletId)) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([owned.controller.signal, controller.signal]);
      owned.running.set(walletId, controller);
      const report = (state: WalletKindScanState | undefined) => {
        if (!signal.aborted) setScan(walletId, state, owned.id);
      };
      attempted.current.add(walletId);
      report({ status: 'queued' });
      const run = async () => {
        if (signal.aborted) return;
        report({ status: 'scanning' });
        try {
          const result = await transactions.observe.walletKind(walletId, {
            gap: scanGap,
            maxIndex: scanLimit,
            signal,
            onProgress: (progress) => report({ status: 'scanning', progress }),
          });
          if (!result) return report(undefined);
          report({
            status:
              result.wallet.wallet.scanComplete && !result.coins.errors.length ? 'done' : 'partial',
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError')
            return report(undefined);
          report({ status: 'failed', message: scanFailure(error) });
        }
      };
      owned.queue = owned.queue.then(run).finally(() => {
        if (owned.running.get(walletId) === controller) owned.running.delete(walletId);
      });
    },
    [transactions, setScan, scanGap, scanLimit],
  );

  // New wallets are scanned as soon as scans can run, once per session.
  useEffect(() => {
    if (!canScan) return;
    for (const wallet of [...(multisig ?? []), ...(addressSets ?? [])])
      if (!wallet.scannedAt && !attempted.current.has(wallet.id)) scan(wallet.id);
  }, [canScan, multisig, addressSets, scan]);

  const { edit } = core;
  return useMemo(
    () => ({
      scans,
      canScan,
      add: (input) => {
        if (!workspace || !editable) return { error: 'Open the workspace to add a wallet.' };
        const id = crypto.randomUUID();
        let record: WalletKindRecord;
        try {
          if (input.kind === 'multisig') {
            const scanFloor = startingIndexScanFloor(input.startingIndex, scanGap);
            const wallet = createMultisigWallet(input.policy, {
              id,
              name: input.name,
              color: MULTISIG_WALLET_COLOR,
              ...(scanFloor && { scanFloor }),
            });
            // Without chain access no scan derives addresses: derive the first ones now, so
            // the wallet's coins are recognised in loaded transactions. On the hosted site
            // that holds until the workspace is connected to a public server.
            const chainAccess =
              BUILD_MODE.chainAccess === 'self-hosted-backend' ||
              (BUILD_MODE.chainAccess === 'public-esplora' && !!chainConsentFor(workspace));
            if (!chainAccess)
              wallet.addresses = deriveUncheckedMultisigAddresses(wallet, workspace.network, gap);
            record = { kind: 'multisig', wallet };
          } else
            record = {
              kind: 'address-list',
              wallet: createAddressSetWallet(input.addresses, {
                id,
                name: input.name,
                color: ADDRESS_LIST_WALLET_COLOR,
              }),
            };
        } catch (error) {
          return { error: scanFailure(error) };
        }
        const checked = addWalletKind(workspace, record);
        if (checked.error) return { error: checked.error };
        const workspaceId = workspace.id;
        edit((current: Workspace) =>
          // Recheck against the latest workspace; the form's snapshot may be stale.
          current.id === workspaceId ? addWalletKind(current, record).workspace : current,
        );
        return { id };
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
        edit((current) => removeWalletKind(current, walletId));
      },
    }),
    [scans, canScan, workspace, editable, gap, scanGap, edit, scan, setScan],
  );
}
