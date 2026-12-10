// Lightning file importers in detection order, and duplicate checks for re-imports.

import type { LightningEntry } from '../lightningRecords';
import { clnBkprImporter } from './clnBkpr';
import type { LightningImporter } from './importer';
import { lndJsonImporter } from './lndJson';
import { phoenixImporter } from './phoenix';

/** Every Lightning importer. Their layouts do not overlap: JSON, Phoenix's snake_case columns,
 * and the bookkeeper's harmony preamble or exact koinly header. */
export const LIGHTNING_IMPORTERS: readonly LightningImporter[] = [
  lndJsonImporter,
  phoenixImporter,
  clnBkprImporter,
];

/** The importer whose layout `text` has, or undefined. */
export function detectLightningImporter(text: string): LightningImporter | undefined {
  return LIGHTNING_IMPORTERS.find((importer) => {
    try {
      return importer.detect(text);
    } catch {
      return false;
    }
  });
}

export function lightningImporterById(id: string): LightningImporter | undefined {
  return LIGHTNING_IMPORTERS.find((importer) => importer.id === id);
}

type EntryIdentity = Pick<LightningEntry, 'id' | 'kind' | 'paymentHash'>;

/** A Lightning payment hash is paid once per direction: the same kind and hash is the same
 * payment, even when another export of the node names the row differently. */
const paymentKey = (entry: EntryIdentity) =>
  entry.paymentHash ? `${entry.kind}|${entry.paymentHash}` : undefined;

/**
 * For each incoming entry, whether the ledger already has it: the same entry ID (a re-import of
 * the same or a newer export), or the same kind and payment hash. An earlier entry of the same
 * import counts too.
 */
export function findDuplicateEntries(
  incoming: readonly EntryIdentity[],
  existing: readonly EntryIdentity[],
): boolean[] {
  const ids = new Set<string>();
  const payments = new Set<string>();
  const remember = (entry: EntryIdentity) => {
    ids.add(entry.id);
    const key = paymentKey(entry);
    if (key) payments.add(key);
  };
  existing.forEach(remember);
  return incoming.map((entry) => {
    const key = paymentKey(entry);
    const duplicate = ids.has(entry.id) || (!!key && payments.has(key));
    remember(entry);
    return duplicate;
  });
}
