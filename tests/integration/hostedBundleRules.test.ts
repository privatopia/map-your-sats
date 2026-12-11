import { describe, expect, it } from 'vitest';
import {
  checkHostedCsp,
  checkHostedScripts,
  checkProviderTable,
  LIQUID_LIBRARY_MARKER,
  staticImports,
  type HostedScripts,
} from '../../scripts/hostedBundleRules';
import { HOSTED_CSP, HOSTED_CSP_HEADER } from '../../scripts/hostedSite';
import { PUBLIC_CHAIN_PROVIDERS } from '../../src/Core/ChainData/esplora/contract';

// Synthetic bundles only: what scripts/check-hosted.ts accepts and rejects in the emitted site.
const provider = PUBLIC_CHAIN_PROVIDERS.blockstream;
const table = `const p=Object.freeze({origin:"${provider.origin}",baseUrls:Object.freeze({${Object.entries(
  provider.baseUrls,
)
  .map(([network, url]) => `${network}:\`${url}\``)
  .join(',')}})});export const u=(n,r)=>p.baseUrls[n]+r;`;
const library = `var s=typeof importScripts==\`function\`;function x(){return new XMLHttpRequest}WebAssembly.instantiate;const m="${LIQUID_LIBRARY_MARKER}";`;

function site(overrides: Partial<HostedScripts> & { files?: Record<string, string> } = {}) {
  const files = {
    'assets/index-a.js': 'import{t}from"./runtime-a.js";const l=()=>import("./impl-a.js");',
    'assets/runtime-a.js': 'export const t=1;',
    'assets/impl-a.js': 'export const load=()=>import("./module-a.js");',
    'assets/module-a.js': library,
    'assets/scan.worker-a.js': 'self.onmessage=()=>{};',
    ...overrides.files,
  };
  return {
    js: new Map(Object.entries(files)),
    html: '<html><a href="https://github.com/privatopia/map-your-sats">source</a></html>',
    entries: ['assets/index-a.js'],
    chainAccess: 'none' as const,
    ...overrides,
  };
}

describe('hosted CSP', () => {
  it('accepts the build policy, whose header adds only frame-ancestors', () => {
    checkProviderTable();
    expect(() => checkHostedCsp(HOSTED_CSP)).not.toThrow();
    expect(HOSTED_CSP_HEADER).toBe(`${HOSTED_CSP}; frame-ancestors 'none'`);
    expect(HOSTED_CSP).toContain(`connect-src 'self' ${provider.origin};`);
    expect(HOSTED_CSP).toContain("script-src 'self' 'wasm-unsafe-eval';");
  });

  it.each([
    ['any https host', HOSTED_CSP.replace(provider.origin, 'https:')],
    ['another host', HOSTED_CSP.replace(provider.origin, `${provider.origin} https://example.org`)],
    ['a provider path', HOSTED_CSP.replace(provider.origin, `${provider.origin}/api`)],
    ['a wildcard', HOSTED_CSP.replace(provider.origin, 'https://*.blockstream.info')],
    ['eval', HOSTED_CSP.replace("'wasm-unsafe-eval'", "'unsafe-eval'")],
    [
      'inline scripts',
      HOSTED_CSP.replace("'wasm-unsafe-eval'", "'wasm-unsafe-eval' 'unsafe-inline'"),
    ],
    [
      'WebAssembly in workers',
      HOSTED_CSP.replace("worker-src 'self'", "worker-src 'self' 'wasm-unsafe-eval'"),
    ],
    ['websockets', HOSTED_CSP.replace("connect-src 'self'", "connect-src 'self' wss:")],
    ['a repeated directive', `${HOSTED_CSP}; connect-src https://example.org`],
  ])('rejects %s', (_, csp) => {
    expect(() => checkHostedCsp(csp)).toThrow();
  });
});

describe('hosted scripts', () => {
  it('finds static imports only', () => {
    expect(
      staticImports(
        'import{a}from"./a.js";import"./b.js";import*as c from"./c.js";export*from"./d.js";import("./lazy.js")',
      ),
    ).toEqual(['./a.js', './b.js', './c.js', './d.js']);
  });

  it('passes without the Esplora chunk while chain access is none', () => {
    expect(checkHostedScripts(site())).toEqual({
      liquidLibrary: 'assets/module-a.js',
      esplora: undefined,
    });
  });

  it('passes with exactly one Esplora chunk once chain access is public-esplora', () => {
    const scripts = site({
      chainAccess: 'public-esplora',
      files: { 'assets/index-a.js': `import{t}from"./runtime-a.js";${table}` },
    });
    expect(checkHostedScripts(scripts).esplora).toBe('assets/index-a.js');
  });

  it.each<[string, Partial<HostedScripts> & { files?: Record<string, string> }]>([
    ['an Esplora chunk while chain access is none', { files: { 'assets/e-a.js': table } }],
    ['no Esplora chunk once chain access is public-esplora', { chainAccess: 'public-esplora' }],
    [
      'two Esplora chunks',
      { chainAccess: 'public-esplora', files: { 'assets/e-a.js': table, 'assets/e-b.js': table } },
    ],
    [
      'the Esplora table in a worker',
      { chainAccess: 'public-esplora', files: { 'assets/scan.worker-a.js': table } },
    ],
    [
      'another /api path in the Esplora chunk',
      { chainAccess: 'public-esplora', files: { 'assets/e-a.js': `${table}fetch("/api/rpc")` } },
    ],
    [
      'another host in the Esplora chunk',
      {
        chainAccess: 'public-esplora',
        files: { 'assets/e-a.js': `${table}const m="https://mempool.space/api"` },
      },
    ],
    [
      'a provider URL outside the Esplora chunk',
      {
        chainAccess: 'public-esplora',
        files: { 'assets/e-a.js': table, 'assets/other-a.js': `"${provider.baseUrls.mainnet}"` },
      },
    ],
    [
      'a provider URL without the table',
      { files: { 'assets/other-a.js': `"${provider.origin}"` } },
    ],
    ['a same-origin /api path', { files: { 'assets/other-a.js': 'fetch("/api/rpc")' } }],
    ['an outside fetch', { files: { 'assets/other-a.js': 'fetch("//example.org/x")' } }],
    [
      'XMLHttpRequest outside the Liquid library',
      { files: { 'assets/other-a.js': 'new XMLHttpRequest' } },
    ],
    [
      'WebAssembly outside the Liquid library',
      { files: { 'assets/other-a.js': 'WebAssembly.compile' } },
    ],
    [
      'WebSocket in the Liquid library',
      { files: { 'assets/module-a.js': `${library}new WebSocket` } },
    ],
    [
      'an outside host in the Liquid library',
      { files: { 'assets/module-a.js': `${library}"https://example.org"` } },
    ],
    ['a second Liquid library chunk', { files: { 'assets/module-b.js': library } }],
    ['no Liquid library chunk', { files: { 'assets/module-a.js': 'export{}' } }],
    [
      'a Liquid library the entry imports statically',
      { files: { 'assets/runtime-a.js': 'import"./module-a.js";export const t=1;' } },
    ],
    [
      'a Liquid library loaded by index.html',
      { entries: ['assets/index-a.js', 'assets/module-a.js'] },
    ],
    [
      'a Liquid library in a worker',
      { files: { 'assets/module-a.js': 'export{}', 'assets/l.worker-a.js': library } },
    ],
    ['an outside host in index.html', { html: '<script src="https://example.org/x.js"></script>' }],
  ])('rejects %s', (_, overrides) => {
    expect(() => checkHostedScripts(site(overrides))).toThrow();
  });
});
