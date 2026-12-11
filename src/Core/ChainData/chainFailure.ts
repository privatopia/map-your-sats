/**
 * Shared chain-layer types without behaviour, so the Bitcoin and Liquid modules and the public
 * Esplora readers can name them without importing each other. `api.ts` re-exports them.
 */

export interface HistoryEntry {
  tx_hash: string;
  height: number;
}

export type RpcFailureKind =
  | 'backend-unavailable'
  | 'rate-limited'
  | 'timeout'
  | 'history-limit'
  | 'invalid-response'
  | 'lookup-failed'
  | 'conflicting-evidence';
