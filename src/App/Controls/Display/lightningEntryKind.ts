import type { LightningEntryKind } from '../../../Core/Workspace/Lightning/lightningRecords';

/** Lightning ledger entry kinds as lists and previews name them (English source text). */
export const LIGHTNING_KIND_NAMES: Record<LightningEntryKind, string> = {
  payment: 'Payment',
  receipt: 'Receipt',
  'channel-open': 'Channel open',
  'channel-close': 'Channel close',
  'swap-in': 'Swap in',
  'swap-out': 'Swap out',
  fee: 'Fee',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
};
