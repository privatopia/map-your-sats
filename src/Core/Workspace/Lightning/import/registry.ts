// Lightning file importers in detection order, and duplicate checks for re-imports.

import { albyHubImporter } from './albyHub';
import { blinkImporter } from './blink';
import { bullBitcoinImporter } from './bullBitcoin';
import { clnBkprImporter } from './clnBkpr';
import type { LightningImporter } from './importer';
import { lndJsonImporter } from './lndJson';
import { phoenixImporter } from './phoenix';
import { zeusImporter } from './zeus';

/** Every Lightning importer. Their layouts do not overlap: JSON, Phoenix's snake_case columns,
 * the bookkeeper's harmony preamble or exact koinly header, and each wallet's own column set
 * (Blink's ledger columns, Zeus's titled columns, Alby Hub's camelCase keys with `state`, Bull
 * Bitcoin's swap columns). */
export const LIGHTNING_IMPORTERS: readonly LightningImporter[] = [
  lndJsonImporter,
  phoenixImporter,
  clnBkprImporter,
  blinkImporter,
  zeusImporter,
  albyHubImporter,
  bullBitcoinImporter,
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
