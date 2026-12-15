// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LIGHTNING_IMPORTERS } from '../Core/Workspace/Lightning/import/registry';
import { germanTranslations } from './germanTranslations';
import { lightningImporterTranslations } from './lightningImporterTranslations';
import { lightningTranslations } from './lightningTranslations';

const FILES = ['blink', 'zeus', 'albyHub', 'bullBitcoin', 'walletCsv'];
/** Text that is file data or a column name, not shown as a message. */
const NOT_MESSAGES = new Set([
  'Amount Paid (sat)',
  'Payment Request',
  'Payment Hash',
  'Creation Date',
  'Transaction Hash',
  'Amount (sat)',
  'Total Fees (sat)',
  'Fee refund',
  'Between the bitcoin and dollar wallets of this account',
]);

it('has German for every label, hint and row problem of the wallet importers', () => {
  const known = new Set([
    ...Object.keys(germanTranslations),
    ...Object.keys(lightningTranslations),
    ...Object.keys(lightningImporterTranslations),
  ]);
  const texts = new Set<string>();
  for (const importer of LIGHTNING_IMPORTERS) {
    texts.add(importer.label);
    if (importer.hint) texts.add(importer.hint);
  }
  for (const file of FILES) {
    const source = readFileSync(`src/Core/Workspace/Lightning/import/${file}.ts`, 'utf8').replace(
      /^\s*(?:\/\/|\/\*\*|\*).*$/gm,
      '',
    );
    // Sentences: string literals that start with a capital letter and contain a space.
    for (const match of source.matchAll(/'((?:[^'\\\n]|\\.)+)'|"([^"\n]+)"/g)) {
      const text = (match[1] ?? match[2]).replace(/\\'/g, "'");
      if (/^[A-Z][^/]* /.test(text) && !NOT_MESSAGES.has(text)) texts.add(text);
    }
  }
  expect(texts.size).toBeGreaterThan(25);
  expect([...texts].filter((text) => !known.has(text))).toEqual([]);
});
