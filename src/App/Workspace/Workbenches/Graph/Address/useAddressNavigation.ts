import type { Dispatch, SetStateAction } from 'react';

import { addGraphNodes } from '../../../GraphState/graphMembership';
import { setFlowPanelTransaction } from '../../../GraphState/panelState';
import {
  addressReference,
  outpointReference,
  transactionReference,
} from '../../../../../Core/Workspace/entityReferences';
import type { GraphNode } from '../../../GraphState/types';
import type { WorkspaceCore } from '../../../workspaceCore';
import type { WorkspaceSelection } from '../../../Selection/useWorkspaceSelection';
import type { ChainDataAcquisition } from '../../../../../Core/Workspace/Session/chainDataAcquisition';
import type { WorkspaceOperation } from '../../../useWorkspaceOperation';

import { listAddressHistory, selectedAddress as selectedAddressForHistory } from './addressHistory';
import type { useAddressEvidence } from './useAddressEvidence';

interface Inputs {
  core: WorkspaceCore;
  selection: WorkspaceSelection;
  transactions: ChainDataAcquisition;
  operation: WorkspaceOperation;
  evidence: ReturnType<typeof useAddressEvidence>;
  selected: GraphNode | undefined;
  setFocusRequest: Dispatch<SetStateAction<{ id: string; token: number } | undefined>>;
  canLoadChainData: boolean;
  revealLookup: (id: string) => void;
}

/** Navigation from an address record into workspace entities, Flow and the flow panel. */
export function useAddressNavigation({
  core,
  selection,
  transactions,
  operation,
  evidence,
  selected,
  setFocusRequest,
  canLoadChainData,
  revealLookup,
}: Inputs) {
  const { activeWorkspace, activeWorkspaceRef, workspaces, setOperation, setNotice } = core;
  const { getUnlocked } = workspaces;
  const { generation: selectionGeneration, select } = selection;
  const { transaction: getTransaction } = transactions.read;
  const { transactions: recordTransactions } = transactions.observe;
  const { run } = operation;

  function selectedAddressAction() {
    if (!activeWorkspace || selected?.kind !== 'address' || !selected.address) return undefined;
    const address = selectedAddressForHistory(selected, activeWorkspace.network);
    return address
      ? { address, generation: selectionGeneration.current, ownerId: activeWorkspace.id }
      : undefined;
  }

  function openAddressHistory(force = false) {
    const action = selectedAddressAction();
    if (!action) return;
    const current = getUnlocked(action.ownerId)?.data;
    if (!current) return;
    revealLookup(addressReference(action.address));
    if (!canLoadChainData) {
      if (listAddressHistory(current, action.address)?.source === 'loaded transactions')
        setNotice('Showing transactions mentioning this address in the loaded workspace data.');
      return;
    }
    evidence.startAddressHistoryLoad(action.address, force);
  }

  function openAddressHistoryTransaction(txid: string, height?: number, vout?: number) {
    if (!activeWorkspace || !/^[0-9a-f]{64}$/i.test(txid)) return;
    const ownerId = activeWorkspace.id;
    const generation = selectionGeneration.current;
    void run(async (signal) => {
      const current = getUnlocked(ownerId)?.data;
      if (!current) return;
      const cached = current.chainData.transactions[txid];
      setOperation(cached ? 'Opening transaction…' : 'Loading transaction…');
      const transaction = cached ?? (await getTransaction(txid, signal, 'navigation', height));
      signal.throwIfAborted();
      if (selectionGeneration.current !== generation || activeWorkspaceRef.current?.id !== ownerId)
        return;
      recordTransactions(ownerId, cached ? [] : [transaction], {
        promotionIds: [transaction.txid],
      });
      getUnlocked(ownerId)?.edit((latest) => {
        const admitted = addGraphNodes(latest, [transactionReference(transaction.txid)]);
        return {
          ...admitted,
          view: {
            ...admitted.view,
            panels: {
              ...latest.view.panels,
              flow: setFlowPanelTransaction(latest.view.panels?.flow, transaction.txid),
            },
          },
        };
      }, false);
      const selectedId =
        vout !== undefined && transaction.vout.some((output) => output.n === vout)
          ? outpointReference(transaction.txid, vout)
          : transactionReference(transaction.txid);
      select(selectedId);
      setFocusRequest({ id: selectedId, token: Date.now() });
    });
  }

  return {
    openAddressHistory,
    openAddressHistoryTransaction,
  };
}
