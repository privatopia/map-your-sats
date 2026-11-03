import type { TransactionFlowState } from '../../../Core/Workspace/view';

/** Pin the transaction whose inputs are resolved, keeping the rest of the saved flow state. */
export function setFlowPanelTransaction(
  current: TransactionFlowState | undefined,
  transactionId: string,
): TransactionFlowState {
  return { ...current, transactionId };
}
