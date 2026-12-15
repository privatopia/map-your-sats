import { indexPreviousOutputs, observedFeeSats, type Transaction } from '../../../Core/ChainData';

import type { Workspace } from '../../../Core/Workspace/workspace';

export interface TransactionFee {
  feeSats: number;
  feeRateSatVb: number;
}

type FeeWorkspace = Pick<Workspace, 'network'> & {
  chainData: Pick<Workspace['chainData'], 'transactions'>;
};

// TransactionBlockTime is used in dense lists. Reuse the previous-output index
// while the immutable transactions record stays the same.
const previousOutputIndexes = new WeakMap<object, ReturnType<typeof indexPreviousOutputs>>();

function previousOutputs(workspace: FeeWorkspace) {
  const key = workspace.chainData.transactions as object;
  const cached = previousOutputIndexes.get(key);
  if (cached) return cached;
  const index = indexPreviousOutputs({
    network: workspace.network,
    transactions: workspace.chainData.transactions,
  });
  previousOutputIndexes.set(key, index);
  return index;
}

/** Calculate a fee only from complete, non-conflicting local observations. */
export function transactionFee(
  workspace: FeeWorkspace,
  transaction?: Transaction,
): TransactionFee | undefined {
  const vsize = transaction?.vsize;
  if (typeof vsize !== 'number' || !Number.isSafeInteger(vsize) || vsize <= 0) return undefined;
  const feeSats = transactionFeeSats(workspace, transaction);
  return feeSats === undefined ? undefined : { feeSats, feeRateSatVb: feeSats / vsize };
}

/** The absolute mining fee needs complete inputs and outputs, but no virtual size. */
export function transactionFeeSats(
  workspace: FeeWorkspace,
  transaction?: Transaction,
): number | undefined {
  return observedFeeSats(
    { network: workspace.network, transactions: workspace.chainData.transactions },
    transaction,
    previousOutputs(workspace),
  );
}
