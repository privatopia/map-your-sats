import type { Plugin } from 'vite';

/*
 * The Liquid library (@vulpemventures/secp256k1-zkp) ships its WebAssembly embedded as a data:
 * URI in Emscripten glue. In a browser that glue first calls fetch() on that data: URI, which
 * every Map Your Sats Content-Security-Policy refuses (connect-src has no data:), so the browser
 * logs a CSP violation before the glue falls back to decoding the URI itself. This build step
 * makes the glue decode the embedded bytes directly, so loading the library sends no request
 * at all. The CSP stays as strict as it is.
 */

/** The glue file, in both the ES module and CommonJS builds of the package. */
export const SECP256K1_ZKP_GLUE =
  /[\\/]@vulpemventures[\\/]secp256k1-zkp[\\/]build[\\/](?:module|main)[\\/]lib[\\/]secp256k1-zkp\.js$/;

const FETCHING_BRANCH =
  'function getBinaryPromise(binaryFile) { if (!wasmBinary && (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER)) {';
const DECODING_BRANCH =
  'function getBinaryPromise(binaryFile) { if (!wasmBinary && !isDataURI(binaryFile) && (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER)) {';

/**
 * The glue with the embedded data: URI decoded in place instead of fetched. Fails when the glue
 * does not look as expected (for example after a library update), so a change cannot silently
 * bring the request back.
 */
export function decodeEmbeddedWasmWithoutFetch(code: string): string {
  const parts = code.split(FETCHING_BRANCH);
  if (
    parts.length !== 2 ||
    !code.includes('wasmBinaryFile = "data:application/octet-stream;base64,')
  )
    throw new Error(
      'secp256k1-zkp glue changed: cannot make it load its embedded WebAssembly without fetch().',
    );
  return parts.join(DECODING_BRANCH);
}

function transform(code: string, id: string) {
  if (!SECP256K1_ZKP_GLUE.test(id.split('?')[0])) return null;
  return { code: decodeEmbeddedWasmWithoutFetch(code), map: null };
}

/**
 * Vite plugin for every build (self-hosted, hosted, dev server). A build that bundles the glue
 * without this step having run fails.
 */
export function liquidWasmWithoutFetch(): Plugin {
  const patched = new Set<string>();
  return {
    name: 'liquid-wasm-without-fetch',
    enforce: 'pre',
    transform(code, id) {
      const result = transform(code, id);
      if (result) patched.add(id.split('?')[0]);
      return result;
    },
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle))
        if (output.type === 'chunk')
          for (const id of output.moduleIds)
            if (SECP256K1_ZKP_GLUE.test(id.split('?')[0]) && !patched.has(id.split('?')[0]))
              this.error('The Liquid library glue was bundled without the no-fetch WASM step.');
    },
  };
}

/** The same step for the dev server's dependency pre-bundling, which skips Vite plugins. */
export function liquidWasmWithoutFetchForDeps() {
  return { name: 'liquid-wasm-without-fetch-deps', transform };
}
