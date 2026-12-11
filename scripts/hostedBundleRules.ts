import assert from 'node:assert/strict';
import type { ChainAccess } from '../src/buildMode';
import {
  PUBLIC_CHAIN_ORIGINS,
  PUBLIC_CHAIN_PROVIDERS,
  type PublicChainProvider,
} from '../src/Core/ChainData/esplora/contract';
import { PUBLIC_CHAIN_PROVIDER_IDS } from '../src/Core/ChainData/esplora/consent';

/*
 * Rules for the emitted hosted site, kept apart from scripts/check-hosted.ts so tests can feed
 * them synthetic bundles. Nothing here reads files or the network.
 *
 * Two chunks get narrow exceptions, each identified by its content and never by file name:
 *
 * - The Liquid library chunk (the emscripten build of libsecp256k1-zkp, marker below). Its
 *   runtime names `XMLHttpRequest` and `importScripts` in environment probes and file loaders;
 *   the WebAssembly is embedded as a data: URL, so nothing is fetched. Only it may use these two
 *   names and `WebAssembly`, it must exist exactly once, and it must not be a worker, the entry
 *   or anything the entry imports statically: it loads on demand.
 * - The Esplora chunk: the one chunk holding the provider table from
 *   `src/Core/ChainData/esplora/contract.ts`, recognised by carrying every provider origin and
 *   base URL as string literals. Only those exact literals are exempt from the host and `/api`
 *   rules; any other outside host or `/api` text in it still fails. It must not be a worker or
 *   the Liquid library. While the hosted build's chain access is `none` it must be absent (the
 *   contract stays out of the bundle); once it is `public-esplora` it must exist exactly once.
 *   A Vite build places a shared module in one chunk, so a second copy means the contract was
 *   bundled into a worker or duplicated, which these rules reject.
 */

/** A string only the Liquid WebAssembly library's JavaScript contains. */
export const LIQUID_LIBRARY_MARKER = 'rangeproof_rewind';

/** Runtime names only the Liquid library chunk may contain. */
const LIQUID_LIBRARY_ALLOWED = ['XMLHttpRequest', 'importScripts'];

const FORBIDDEN_NAMES = [
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon',
  'RTCPeerConnection',
  'importScripts',
  'serviceWorker',
];

/** Links the visitor may choose to open, and XML or schema identifiers that are never fetched. */
export const LINK_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'privatopia.de',
  'opensource.org',
  'react.dev',
  'developer.bitcoin.org',
  'cseweb.ucsd.edu',
  'www.w3.org',
  'json-schema.org',
]);

/** The policy the hosted site must carry, directive by directive, without frame-ancestors. */
export function expectedHostedDirectives(): Record<string, string[]> {
  return {
    'default-src': ["'none'"],
    'script-src': ["'self'", "'wasm-unsafe-eval'"],
    'style-src': ["'self'"],
    'font-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'connect-src': ["'self'", ...PUBLIC_CHAIN_ORIGINS],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  };
}

function providers(): PublicChainProvider[] {
  return PUBLIC_CHAIN_PROVIDER_IDS.map((id) => PUBLIC_CHAIN_PROVIDERS[id]);
}

/** The provider table is the only source of outside origins; check its shape. */
export function checkProviderTable(): void {
  const origins = [...new Set(providers().map((provider) => provider.origin))].sort();
  assert.deepEqual(
    [...PUBLIC_CHAIN_ORIGINS],
    origins,
    'PUBLIC_CHAIN_ORIGINS must match providers.',
  );
  assert(origins.length > 0, 'No public chain provider.');
  for (const provider of providers()) {
    const url = new URL(provider.origin);
    assert(
      url.protocol === 'https:' && url.origin === provider.origin,
      `Provider origin must be a plain https origin: ${provider.origin}`,
    );
    assert(!LINK_HOSTS.has(url.hostname), `Provider host is also a link host: ${url.hostname}`);
    for (const base of Object.values(provider.baseUrls))
      assert(
        base.startsWith(`${provider.origin}/`) && !base.endsWith('/'),
        `Base URL ${base} is not under ${provider.origin}.`,
      );
  }
}

/**
 * Checks a Content-Security-Policy (meta form, no frame-ancestors) against the exact table above
 * and, as a second line, against rules that hold whatever the table says.
 */
export function checkHostedCsp(csp: string): void {
  const directives = new Map<string, string[]>();
  for (const directive of csp.split(';')) {
    const [name, ...values] = directive.trim().split(/\s+/);
    assert(name && !directives.has(name), `CSP directive repeated or empty: ${directive}`);
    directives.set(name, values);
  }
  assert.deepEqual(
    Object.fromEntries(directives),
    expectedHostedDirectives(),
    'The hosted CSP differs from the expected policy.',
  );
  for (const [name, values] of directives)
    for (const value of values) {
      assert(!value.includes('*'), `CSP wildcard in ${name}: ${value}`);
      assert(
        !["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'strict-dynamic'"].includes(
          value,
        ),
        `CSP allows ${value} in ${name}.`,
      );
      if (value === "'wasm-unsafe-eval'")
        assert(name === 'script-src', `'wasm-unsafe-eval' outside script-src: ${name}`);
      if (/^[a-z][a-z0-9+.-]*:$/i.test(value))
        assert(
          name === 'img-src' && ['data:', 'blob:'].includes(value),
          `CSP allows the scheme ${value} in ${name}.`,
        );
      if (value.includes('://'))
        assert(
          name === 'connect-src' && PUBLIC_CHAIN_ORIGINS.includes(value),
          `CSP names an unexpected origin in ${name}: ${value}`,
        );
    }
}

/** Relative module specifiers a chunk imports statically (not `import(...)`). */
export function staticImports(source: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bimport\s*(?:[\w$]+\s*,?\s*)?(?:\{[^}]*\}|\*\s*as\s*[\w$]+)?\s*(?:from\s*)?["'`](\.{1,2}\/[^"'`\s]+)["'`]/g,
    /\bexport\s*(?:\*(?:\s*as\s*[\w$]+)?|\{[^}]*\})\s*from\s*["'`](\.{1,2}\/[^"'`\s]+)["'`]/g,
  ];
  for (const pattern of patterns)
    for (const [, specifier] of source.matchAll(pattern)) found.push(specifier);
  return found;
}

function resolveSpecifier(from: string, specifier: string): string {
  return new URL(specifier, `https://hosted.invalid/${from}`).pathname.slice(1);
}

function quotedLiterals(value: string): string[] {
  return ['"', "'", '`'].map((quote) => `${quote}${value}${quote}`);
}

export interface HostedScripts {
  /** Site-relative path (no leading slash) to source, for every emitted .js file. */
  js: ReadonlyMap<string, string>;
  /** index.html with its verified CSP meta content already removed. */
  html: string;
  /** Site-relative paths of the module scripts and modulepreloads index.html loads. */
  entries: readonly string[];
  /** Chain access of the hosted build (`buildModeFor(true).chainAccess`). */
  chainAccess: ChainAccess;
}

export interface HostedScriptReport {
  liquidLibrary: string;
  esplora: string | undefined;
}

/** Applies the network rules to every emitted script; throws on the first violation. */
export function checkHostedScripts({
  js,
  html,
  entries,
  chainAccess,
}: HostedScripts): HostedScriptReport {
  const isWorker = (path: string) => /(?:^|\/)[^/]*\.worker-[^/]*\.js$/.test(path);

  // Everything index.html loads before any user action: entries, preloads and their static imports.
  const eager = new Set<string>();
  const pending = [...entries];
  while (pending.length > 0) {
    const path = pending.pop()!;
    if (eager.has(path)) continue;
    eager.add(path);
    const source = js.get(path);
    if (source === undefined) continue;
    for (const specifier of staticImports(source)) pending.push(resolveSpecifier(path, specifier));
  }

  const libraries = [...js].filter(([, source]) => source.includes(LIQUID_LIBRARY_MARKER));
  assert.equal(libraries.length, 1, 'Expected exactly one Liquid library chunk.');
  const [liquidLibrary] = libraries[0];
  assert(!isWorker(liquidLibrary), `${liquidLibrary}: the Liquid library must not be a worker.`);
  assert(!eager.has(liquidLibrary), `${liquidLibrary}: the Liquid library must load on demand.`);

  const literals = providers().flatMap((provider) => [
    provider.origin,
    ...Object.values(provider.baseUrls),
  ]);
  const holdsTable = (source: string) =>
    literals.every((literal) => quotedLiterals(literal).some((quoted) => source.includes(quoted)));
  const esploraChunks = [...js.keys()].filter((path) => holdsTable(js.get(path)!));
  if (chainAccess === 'public-esplora')
    assert.equal(esploraChunks.length, 1, 'Expected exactly one Esplora chunk.');
  else
    assert.equal(esploraChunks.length, 0, `No Esplora chunk while chain access is ${chainAccess}.`);
  const esplora = esploraChunks[0];
  if (esplora) {
    assert(!isWorker(esplora), `${esplora}: the Esplora client must not run in a worker.`);
    assert(esplora !== liquidLibrary, `${esplora}: Esplora and Liquid library share a chunk.`);
  }

  const scan = (path: string, original: string) => {
    let source = original;
    if (path === esplora)
      for (const literal of literals)
        for (const quoted of quotedLiterals(literal)) source = source.replaceAll(quoted, '""');
    assert(!source.includes('/api'), `${path} contains an /api path.`);
    for (const name of FORBIDDEN_NAMES)
      if (!(path === liquidLibrary && LIQUID_LIBRARY_ALLOWED.includes(name)))
        assert(!source.includes(name), `${path} uses ${name}.`);
    if (path !== liquidLibrary)
      assert(!source.includes('WebAssembly'), `${path} uses WebAssembly.`);
    assert(!/fetch\(\s*["'`](?:https?:)?\/\//.test(source), `${path} fetches another origin.`);
    for (const [, host] of source.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z]{2,})/gi))
      assert(LINK_HOSTS.has(host.toLowerCase()), `${path} names an unexpected host: ${host}`);
  };
  scan('index.html', html);
  for (const [path, source] of js) scan(path, source);
  return { liquidLibrary, esplora };
}
