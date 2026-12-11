import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import { LIQUID_LIBRARY_MARKER } from '../../scripts/hostedBundleRules';
import { hostedPolicy } from '../../scripts/hostedSite';

/*
 * How the Liquid implementation ends up in a production build. The app imports it lazily (a
 * dynamic import, as the Wallets view does), so its WebAssembly library must land in its own
 * chunk and never in the entry chunk users without Liquid download. The hosted site ships the
 * same lazy chunk; `scripts/check-hosted.ts` finds it by the same marker and allows its runtime
 * names there only.
 */
const IMPLEMENTATION = resolve('src/Core/Liquid/liquidPrimitivesImplementation.ts');
const ENTRY = '\0liquid-bundle-entry';
// A string only the WebAssembly library's JavaScript contains.
const LIBRARY_MARKER = LIQUID_LIBRARY_MARKER;

function lazyEntry(): Plugin {
  return {
    name: 'liquid-bundle-entry',
    resolveId: (source) => (source === ENTRY ? ENTRY : undefined),
    load: (id) =>
      id === ENTRY
        ? `globalThis.loadLiquid = () => import(${JSON.stringify(IMPLEMENTATION)}).then((m) => m.loadLiquidPrimitives());`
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
  it.each([
    ['the self-hosted build', [] as Plugin[]],
    ['the hosted site', [hostedPolicy()]],
  ])(
    'keeps the WebAssembly library out of the entry chunk of %s',
    async (_, plugins) => {
      const chunks = await bundle(plugins);
      const entry = chunks.filter((chunk) => chunk.isEntry);
      expect(entry).toHaveLength(1);
      expect(entry[0].code).not.toContain(LIBRARY_MARKER);
      const library = chunks.filter((chunk) => chunk.code?.includes(LIBRARY_MARKER));
      expect(library.length).toBeGreaterThan(0);
      expect(library.every((chunk) => !chunk.isEntry)).toBe(true);
      // The library's runtime names these; check:hosted allows them in its chunk only.
      for (const name of ['XMLHttpRequest', 'importScripts'])
        expect(
          chunks.filter((chunk) => chunk.code?.includes(name)).map((chunk) => chunk.fileName),
        ).toEqual(library.map((chunk) => chunk.fileName));
    },
    120_000,
  );
});
