// The vendored explorer must not reach the network or browser storage on its own: chain data
// comes only through the injected fetcher. This scans every file under vendor/ for the APIs that
// would break that, and for URLs other than the upstream attribution.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const vendorRoot = path.join(import.meta.dirname, '..');
const self = path.join(import.meta.dirname, 'noNetworkOrStorage.test.ts');

// Built from fragments so this file does not match its own patterns.
const forbidden: Array<[string, RegExp]> = [
  ['fetch(', new RegExp('\\b' + 'fetch' + '\\s*\\(')],
  ['XMLHttpRequest', new RegExp('XMLHttp' + 'Request')],
  ['new Worker', new RegExp('new\\s+(?:Shared)?' + 'Worker\\b')],
  ['WebSocket', new RegExp('Web' + 'Socket')],
  ['EventSource', new RegExp('Event' + 'Source')],
  ['sendBeacon', new RegExp('send' + 'Beacon')],
  ['localStorage', new RegExp('local' + 'Storage')],
  ['sessionStorage', new RegExp('session' + 'Storage')],
  ['indexedDB', new RegExp('indexed' + 'DB', 'i')],
  ['window.open', new RegExp('window\\.' + 'open\\b')],
];

/** The attribution URL every adapted file carries is the only one allowed. */
const ALLOWED_URLS = new Set(['https://github.com/Copexit/am-i-exposed']);
const URL_RE = /\b(?:https?|wss?):\/\/[^\s"'`)<>]+/g;

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* files(full);
    else yield full;
  }
}

describe('vendored explorer', () => {
  const sources = [...files(vendorRoot)].filter((f) => f !== self);

  it('finds the vendored sources', () => {
    expect(sources.length).toBeGreaterThan(40);
  });

  it('contains no network or storage APIs', () => {
    const hits: string[] = [];
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      for (const [name, re] of forbidden)
        if (re.test(text)) hits.push(`${path.relative(vendorRoot, file)}: ${name}`);
    }
    expect(hits).toEqual([]);
  });

  it('contains no external URLs besides the upstream attribution', () => {
    const hits: string[] = [];
    for (const file of sources) {
      for (const url of readFileSync(file, 'utf8').match(URL_RE) ?? [])
        if (!ALLOWED_URLS.has(url)) hits.push(`${path.relative(vendorRoot, file)}: ${url}`);
    }
    expect(hits).toEqual([]);
  });
});
