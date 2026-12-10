import { z } from 'zod';
import type { TransactionStatus } from './transaction';
import { transactionStatusSchema } from './transactionValidation';

/**
 * A Liquid transaction as the browser observed it. Own outputs the wallet's blinding key
 * opened are `unblinded`; outputs it could not open stay `blinded`, with no asset or amount:
 * unknown, never zero. No raw transaction, proofs, commitments or blinding factors are kept.
 */
export const LIQUID_OUTPUT_KINDS = ['explicit', 'unblinded', 'blinded', 'fee'] as const;
export type LiquidOutputKind = (typeof LIQUID_OUTPUT_KINDS)[number];

export interface LiquidTxInput {
  txid: string;
  vout: number;
  /** Bitcoin outpoint this peg-in input claims. */
  pegin?: { txid: string; vout: number };
}

export interface LiquidTxOutput {
  n: number;
  kind: LiquidOutputKind;
  /** Output script, lowercase hex. Absent on the fee output. */
  scriptPubKey?: string;
  /** Asset ID. Present on explicit, unblinded and fee outputs; absent on blinded ones. */
  asset?: string;
  /** Integer base units. Always present on the fee output; on explicit and unblinded outputs
   * present whenever a JavaScript number holds it exactly. Absent means unknown, never zero. */
  amount?: number;
}

export interface LiquidTransaction {
  txid: string;
  vin: LiquidTxInput[];
  vout: LiquidTxOutput[];
  /** Same placement rules as Bitcoin transactions. */
  status?: TransactionStatus;
}

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const uint32 = z.number().int().min(0).max(0xffffffff);
export const MAX_LIQUID_SCRIPT_HEX = 20_000;

export const liquidTransactionSchema: z.ZodType<LiquidTransaction> = z
  .object({
    txid: hash,
    vin: z
      .array(
        z.object({
          txid: hash,
          vout: uint32,
          pegin: z.object({ txid: hash, vout: uint32 }).optional(),
        }),
      )
      .min(1)
      .max(10_000),
    vout: z
      .array(
        z
          .object({
            n: uint32,
            kind: z.enum(LIQUID_OUTPUT_KINDS),
            scriptPubKey: z
              .string()
              .max(MAX_LIQUID_SCRIPT_HEX)
              .regex(/^(?:[0-9a-f]{2})*$/)
              .optional(),
            asset: hash.optional(),
            amount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
          })
          .refine(
            (output) =>
              output.kind === 'blinded'
                ? output.asset === undefined && output.amount === undefined
                : output.asset !== undefined &&
                  (output.kind !== 'fee' || output.amount !== undefined),
            'A blinded output has no asset or amount; other outputs need their asset, a fee its amount.',
          )
          .refine(
            (output) => (output.kind === 'fee') === (output.scriptPubKey === undefined),
            'Only the fee output has no script.',
          ),
      )
      .min(1)
      .max(10_000),
    status: transactionStatusSchema.optional(),
  })
  .superRefine((transaction, context) => {
    const inputs = new Set<string>();
    for (const [index, input] of transaction.vin.entries()) {
      const key = `${input.txid}:${input.vout}`;
      if (inputs.has(key))
        context.addIssue({ code: 'custom', path: ['vin', index], message: 'Duplicate input.' });
      inputs.add(key);
    }
    for (const [index, output] of transaction.vout.entries())
      if (output.n !== index)
        context.addIssue({
          code: 'custom',
          path: ['vout', index, 'n'],
          message: 'Output indexes must be unique and sequential from zero.',
        });
  });

/** An amount from a primitive as an observation: exact, or absent when a number cannot hold it. */
export function observedLiquidAmount(amount: bigint): number | undefined {
  return amount >= 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : undefined;
}
