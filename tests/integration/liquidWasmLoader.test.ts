import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { decodeEmbeddedWasmWithoutFetch, SECP256K1_ZKP_GLUE } from '../../scripts/liquidWasmLoader';

/*
 * The Liquid library's Emscripten glue embeds its WebAssembly as a data: URI. In a browser the
 * unmodified glue fetches that URI first, which the Content-Security-Policy refuses. The build
 * step must make it decode the bytes itself: loading the library sends no request at all.
 */

const require = createRequire(import.meta.url);
const gluePath = require
  .resolve('@vulpemventures/secp256k1-zkp')
  .replace(/build[\\/]main[\\/]index\.js$/, 'build/module/lib/secp256k1-zkp.js');
const glue = readFileSync(gluePath, 'utf8');

interface EmscriptenModule {
  _malloc?: unknown;
}

/** Runs the glue as a browser page would (window present, no Node, no worker). */
async function loadInBrowserLikeScope(code: string) {
  const fetch = vi.fn(async () => {
    throw new TypeError('Refused by the Content-Security-Policy.');
  });
  const XMLHttpRequest = vi.fn(() => {
    throw new TypeError('No request expected.');
  });
  const factory = new Function(
    'window',
    'self',
    'document',
    'importScripts',
    'process',
    'require',
    '__filename',
    'exports',
    'module',
    'define',
    'fetch',
    'XMLHttpRequest',
    `${code}\nreturn Module;`,
  )(
    {},
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    fetch,
    XMLHttpRequest,
  ) as (options?: object) => Promise<EmscriptenModule>;
  const module = await factory({ print: () => {}, printErr: () => {} });
  return { module, fetch, XMLHttpRequest };
}

describe('Liquid library WebAssembly loading', () => {
  it('matches the package glue path the build step targets', () => {
    expect(SECP256K1_ZKP_GLUE.test(gluePath)).toBe(true);
  });

  it('fetches its embedded data: URI without the build step (the problem)', async () => {
    const { module, fetch } = await loadInBrowserLikeScope(glue);
    expect(fetch).toHaveBeenCalledOnce();
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toMatch(
      /^data:application\/octet-stream/,
    );
    // The glue then decodes the URI itself, so it still loads.
    expect(typeof module._malloc).toBe('function');
  });

  it('instantiates from the embedded bytes with no request after the build step', async () => {
    const { module, fetch, XMLHttpRequest } = await loadInBrowserLikeScope(
      decodeEmbeddedWasmWithoutFetch(glue),
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(XMLHttpRequest).not.toHaveBeenCalled();
    expect(typeof module._malloc).toBe('function');
  });

  it('refuses glue it does not recognise, so a library update cannot bring the fetch back', () => {
    expect(() => decodeEmbeddedWasmWithoutFetch('var Module = {};')).toThrow(/glue changed/);
    expect(() =>
      decodeEmbeddedWasmWithoutFetch(
        glue.replace(
          'function getBinaryPromise(binaryFile) {',
          'function getBinaryPromise(file) {',
        ),
      ),
    ).toThrow(/glue changed/);
  });
});
