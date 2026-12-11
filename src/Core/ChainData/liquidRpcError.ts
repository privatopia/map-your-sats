import type { RpcFailureKind } from './chainFailure';

/** A failed Liquid read, with a stable failure kind and never upstream text. */
export class LiquidRpcError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
    readonly failure?: RpcFailureKind,
  ) {
    super(message);
    this.name = 'LiquidRpcError';
  }
}
