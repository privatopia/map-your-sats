import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { hostedPolicy } from '../../scripts/hostedSite';

/*
 * How the Liquid implementation ends up in a production build. The app imports it lazily (a
 * dynamic import, as the Wallets view does), so its WebAssembly library must land in its own
 * chunk and never in the entry chunk users without Liquid download. The hosted site must not
 * contain the library at all.
 */
const IMPLEMENTATION = resolve('src/Core/Liquid/liquidPrimitivesImplementation.ts');
const ENTRY = '\0liquid-bundle-entry';
// A string only the WebAssembly library's JavaScript contains.
const LIBRARY_MARKER = 'rangeproof_rewind';

function lazyEntry(): Plugin {
  return {
    name: 'liquid-bundle-entry',
    resolveId: (source) => (source === ENTRY ? ENTRY : undefined),
    load: (id) =>
      id === ENTRY
        ? `export const loadLiquid = () => import(${JSON.stringify(IMPLEMENTATION)}).then((m) => m.loadLiquidPrimitives());`
        : undefined,
  };
}

async function bundle(plugins: Plugin[]) {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [lazyEntry(), ...plugins],
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rolldownOptions: { input: { entry: ENTRY }, output: { format: 'es' } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as {
    output: { type: string; code?: string; isEntry?: boolean; fileName: string }[];
  }[];
  return outputs.flatMap(({ output }) => output.filter((item) => item.type === 'chunk'));
}

describe('Liquid bundle', () => {
  it('keeps the WebAssembly library out of the entry chunk', async () => {
    const chunks = await bundle([]);
    const entry = chunks.filter((chunk) => chunk.isEntry);
    expect(entry).toHaveLength(1);
    expect(entry[0].code).not.toContain(LIBRARY_MARKER);
    const library = chunks.filter((chunk) => chunk.code?.includes(LIBRARY_MARKER));
    expect(library.length).toBeGreaterThan(0);
    expect(library.every((chunk) => !chunk.isEntry)).toBe(true);
  }, 120_000);

  it('leaves the WebAssembly library out of the hosted site', async () => {
    const chunks = await bundle([hostedPolicy()]);
    const code = chunks.map((chunk) => chunk.code ?? '').join('\n');
    expect(code).not.toContain(LIBRARY_MARKER);
    for (const name of ['XMLHttpRequest', 'importScripts']) expect(code).not.toContain(name);
    expect(code).toContain('Liquid support is not part of the hosted site.');
  }, 120_000);
});
