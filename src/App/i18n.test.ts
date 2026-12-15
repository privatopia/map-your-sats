// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { setLocale, t } from './i18n';

afterEach(() => setLocale('en'));

it('translates the Liquid and Lightning copy into German', () => {
  setLocale('de');
  expect(t('Add Liquid wallet')).toBe('Liquid-Wallet hinzufügen');
  expect(t('Import Lightning history')).toBe('Lightning-Verlauf importieren');
  setLocale('en');
  expect(t('Add Liquid wallet')).toBe('Add Liquid wallet');
});

it('limits the About connection note to confidential Liquid amounts in both languages', () => {
  const note =
    'This workspace loads chain data from a public block explorer run by {provider}. {provider} sees your IP address, that you use Map Your Sats, and every address and transaction of the wallets in this workspace. It does not see your keys, labels, trades or confidential (hidden) Liquid amounts. Liquid fees and amounts that are not hidden are public on the chain.';
  setLocale('de');
  expect(t(note, { provider: 'Blockstream' })).toContain(
    'vertraulichen (verborgenen) Liquid-Beträge sieht Blockstream nicht. Liquid-Gebühren und nicht verborgene Beträge sind auf der Blockchain öffentlich.',
  );
});

it('has German for every text of the black boxes in Provenance', async () => {
  const { readFileSync } = await import('node:fs');
  const maps = await Promise.all([
    import('./germanTranslations'),
    import('./taxTranslations'),
    import('./workspaceTranslations'),
    import('./liquidTranslations'),
    import('./lightningTranslations'),
    import('./lightningRoundTripTranslations'),
  ]);
  const known = new Set(maps.flatMap((map) => Object.values(map).flatMap((m) => Object.keys(m))));
  const source = readFileSync(
    'src/App/Workspace/Workbenches/Wallet/Provenance/BlackBoxes.tsx',
    'utf8',
  );
  // Literals passed to t(), directly or as the branches of a condition (not what it compares
  // with), and the issue texts
  const texts = new Set<string>();
  for (const call of source.matchAll(/\bt\(([^()]*?)(?:,\s*\{|\))/gs))
    for (const literal of call[1].replace(/[!=]==\s*'[^']*'/g, '').matchAll(/'((?:[^'\\]|\\.)+)'/g))
      texts.add(literal[1]);
  const issues = source.slice(
    source.indexOf('const ISSUE_TEXT'),
    source.indexOf('function movementName'),
  );
  for (const literal of issues.matchAll(/^\s+'([^']{20,})',?$/gm)) texts.add(literal[1]);
  expect(texts.size).toBeGreaterThan(50);
  expect([...texts].filter((text) => !known.has(text))).toEqual([]);
});

it('has German for every text of the Lightning worklist, transfers and round trips', async () => {
  const { readFileSync } = await import('node:fs');
  const maps = await Promise.all([
    import('./germanTranslations'),
    import('./taxTranslations'),
    import('./workspaceTranslations'),
    import('./liquidTranslations'),
    import('./lightningTranslations'),
    import('./lightningRoundTripTranslations'),
  ]);
  const known = new Set(maps.flatMap((map) => Object.values(map).flatMap((m) => Object.keys(m))));
  const texts = new Set<string>();
  for (const file of [
    'LightningExplain.tsx',
    'LightningTransfers.tsx',
    'RoundTrips.tsx',
    'ProvenanceLinkPicker.tsx',
  ]) {
    const source = readFileSync(`src/App/Workspace/Workbenches/Wallet/Provenance/${file}`, 'utf8');
    for (const call of source.matchAll(/\bt\(([^()]*?)(?:,\s*\{|\))/gs))
      for (const literal of call[1]
        .replace(/[!=]==\s*'[^']*'/g, '')
        .matchAll(/'((?:[^'\\]|\\.)+)'/g))
        texts.add(literal[1]);
  }
  // Names passed to t() through a record
  for (const text of [
    'same payment hash',
    'same amount within 10 minutes',
    'paired by hand',
    'Monero',
    'Another coin or asset',
    'Ecash',
    'A custodial service',
    'Something else',
    'via Monero',
    'via another asset',
    'via ecash',
    'via a custodial service',
    'via another service',
  ])
    texts.add(text);
  expect(texts.size).toBeGreaterThan(80);
  expect([...texts].filter((text) => !known.has(text))).toEqual([]);
});
