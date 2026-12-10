import { z } from 'zod';
import { transactionSchema } from '../ChainData/transactionValidation';
import type { Transaction } from '../ChainData/transaction';
import {
  addressHistorySchema,
  addressBalanceSchema,
  addressUtxoObservationSchema,
  type AddressBalanceObservation,
  type AddressHistoryObservation,
  type AddressUtxoObservation,
} from '../ChainData/observations';
import { liquidTransactionSchema, type LiquidTransaction } from '../ChainData/liquidTransaction';
import { LIQUID_NETWORKS, type LiquidNetwork } from '../Liquid/network';
const txid = z.string().regex(/^[0-9a-f]{64}$/);

/** Liquid transactions a workspace may hold. */
export const MAX_LIQUID_TRANSACTIONS = 10_000;
/** Liquid transactions plus their inputs and outputs. */
export const MAX_LIQUID_RECORDS = 50_000;
/** Scripts with a recorded Liquid history. */
export const MAX_LIQUID_HISTORIES = 20_000;
/** History entries across all Liquid scripts. */
export const MAX_LIQUID_HISTORY_ENTRIES = 50_000;

/** Liquid chain data of the Liquid network paired with the workspace's Bitcoin network
 * (version 10). Optional: a workspace without Liquid wallets has none. */
export interface LiquidChainData {
  network: LiquidNetwork;
  transactions: Record<string, LiquidTransaction>;
  /** Electrum history per output script, keyed by script hash. */
  histories?: Record<string, AddressHistoryObservation>;
}

/** Latest useful chain data. It is serializable and has no runtime methods. */
export interface ChainDataDocument {
  transactions: Record<string, Transaction>;
  /** Automatically acquired ancestry retained independently of graph presentation. */
  contextTransactionIds?: string[];
  watchedAddresses: string[];
  addressHistories?: Record<string, AddressHistoryObservation>;
  addressBalances?: Record<string, AddressBalanceObservation>;
  addressUtxos?: Record<string, AddressUtxoObservation>;
  liquid?: LiquidChainData;
}

export const liquidChainDataSchema: z.ZodType<LiquidChainData> = z.object({
  network: z.enum(LIQUID_NETWORKS),
  transactions: z
    .record(txid, liquidTransactionSchema)
    .refine(
      (value) => Object.keys(value).length <= MAX_LIQUID_TRANSACTIONS,
      'Too many Liquid transactions.',
    ),
  histories: z
    .record(txid, addressHistorySchema)
    .refine(
      (value) => Object.keys(value).length <= MAX_LIQUID_HISTORIES,
      'Too many Liquid histories.',
    )
    .optional(),
});

export const chainDataSchema = z.object({
  transactions: z.record(txid, transactionSchema),
  contextTransactionIds: z.array(txid).max(10000).optional(),
  watchedAddresses: z.array(z.string().max(150)).max(10000),
  addressHistories: z.record(z.string().min(1).max(150), addressHistorySchema).optional(),
  addressBalances: z
    .record(z.string().min(1).max(150), addressBalanceSchema)
    .refine((value) => Object.keys(value).length <= 10000, 'Too many address balance records.')
    .optional(),
  addressUtxos: z
    .record(z.string().min(1).max(150), addressUtxoObservationSchema)
    .refine((value) => Object.keys(value).length <= 10000, 'Too many address UTXO records.')
    .optional(),
  liquid: liquidChainDataSchema.optional(),
});
