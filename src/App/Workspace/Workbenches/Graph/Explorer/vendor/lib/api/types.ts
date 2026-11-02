// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// The mempool-shaped types are the shared explorer contract. Upstream's own definitions are
// replaced by aliases so every vendored module speaks the contract.
import type {
  GraphOutspend,
  GraphTx,
  GraphTxStatus,
  GraphVin,
  GraphVout,
} from '../../../explorerContract';

export type MempoolTransaction = GraphTx;
export type MempoolVin = GraphVin;
export type MempoolVout = GraphVout;
export type MempoolOutspend = GraphOutspend;
export type TxStatus = GraphTxStatus;
