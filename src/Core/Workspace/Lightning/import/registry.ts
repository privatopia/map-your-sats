// Lightning file importers in detection order, and duplicate checks for re-imports.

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

export { findDuplicateEntries } from '../duplicateEntries';
