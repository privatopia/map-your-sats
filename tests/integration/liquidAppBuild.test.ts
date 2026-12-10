import { resolve } from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

/*
 * The production app build, driven by the real vite.config.ts (its code-splitting groups and
 * plugins), must ship the Liquid implementation as a chunk the app loads on demand: present in
 * the build, reached through a dynamic import, and outside everything the entry loads at
 * startup. Without it the app reports Liquid support as not installed.
 */
const IMPLEMENTATION = resolve('src/Core/Liquid/liquidPrimitivesImplementation.ts');
// A string only the WebAssembly library's JavaScript contains.
const LIBRARY_MARKER = 'rangeproof_rewind';

interface Chunk {
  type: 'chunk';
  fileName: string;
  code: string;
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  moduleIds?: string[];
  imports?: string[];
  dynamicImports?: string[];
}

async function appBuild(): Promise<Chunk[]> {
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const result = await build({
      configFile: resolve('vite.config.ts'),
      mode: 'production',
      logLevel: 'silent',
      build: { write: false },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as {
      output: ({ type: string } & Partial<Chunk>)[];
    }[];
    return outputs.flatMap(({ output }) =>
      output.filter((item): item is Chunk => item.type === 'chunk'),
    );
  } finally {
    process.env.NODE_ENV = environment;
  }
}

/** File names of the chunks `start` loads, following static imports and, if asked, dynamic. */
function closure(chunks: readonly Chunk[], start: readonly Chunk[], dynamic: boolean): Set<string> {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const seen = new Set<string>();
  const queue = start.map((chunk) => chunk.fileName);
  while (queue.length) {
    const name = queue.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const chunk = byName.get(name);
    if (!chunk) continue;
    queue.push(...(chunk.imports ?? []), ...(dynamic ? (chunk.dynamicImports ?? []) : []));
  }
  return seen;
}

describe('Liquid in the production app build', () => {
  it('ships the implementation as a chunk the app imports on demand', async () => {
    const chunks = await appBuild();
    const entries = chunks.filter((chunk) => chunk.isEntry);
    expect(entries.length).toBeGreaterThan(0);

    const implementation = chunks.filter(
      (chunk) =>
        chunk.facadeModuleId === IMPLEMENTATION || !!chunk.moduleIds?.includes(IMPLEMENTATION),
    );
    expect(implementation).toHaveLength(1);
    expect(implementation[0].isEntry).toBe(false);
    expect(implementation[0].isDynamicEntry).toBe(true);

    // The app reaches it through a dynamic import, as the Wallets view loads it.
    const reachable = closure(chunks, entries, true);
    expect(reachable.has(implementation[0].fileName)).toBe(true);
    expect(chunks.some((chunk) => chunk.dynamicImports?.includes(implementation[0].fileName))).toBe(
      true,
    );

    // The WebAssembly library comes with it, and nothing loaded at startup contains it.
    const library = chunks.filter((chunk) => chunk.code.includes(LIBRARY_MARKER));
    expect(library.length).toBeGreaterThan(0);
    const withImplementation = closure(chunks, implementation, true);
    expect(library.every((chunk) => withImplementation.has(chunk.fileName))).toBe(true);
    const startup = closure(chunks, entries, false);
    expect(library.some((chunk) => startup.has(chunk.fileName))).toBe(false);
    expect(startup.has(implementation[0].fileName)).toBe(false);
  }, 300_000);
});
