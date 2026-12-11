import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { productEnv } from './server/environmentNames.ts';
import { hostedPolicy } from './scripts/hostedSite.ts';
import {
  liquidWasmWithoutFetch,
  liquidWasmWithoutFetchForDeps,
} from './scripts/liquidWasmLoader.ts';
import { parseHostedFlag } from './src/buildMode.ts';
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const defaultSource = 'https://github.com/privatopia/map-your-sats';
const source = productEnv(process.env, 'SOURCE_URL') ?? defaultSource;
if (source && !/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/?$/.test(source))
  throw new Error('MAPYOURSATS_SOURCE_URL must be an HTTPS GitHub repository URL.');
// MAPYOURSATS_HOSTED=1 builds the static browser-only site (see docs/deployment.md).
const hosted = parseHostedFlag(productEnv(process.env, 'HOSTED'));
const apiProxy = hosted
  ? undefined
  : {
      '/api': {
        target: productEnv(process.env, 'PROXY_TARGET') ?? 'http://127.0.0.1:3000',
        // Preserve the browser-facing Host so the backend can validate the
        // same-origin request on a separate local preview port.
        changeOrigin: false,
      },
    };
export default defineConfig({
  base: '/',
  plugins: [
    // The Liquid library loads its embedded WebAssembly without fetch(), so no CSP violation.
    liquidWasmWithoutFetch(),
    ...(hosted ? [hostedPolicy()] : []),
    react({
      // React Compiler memoizes components and hooks automatically, which is the
      // safety net for a UI written with almost no hand-rolled useCallback/memo.
      //
      // App also owns pure helpers used by workers, not just React modules.
      // oxc-transform-react can register capitalised constants for Fast Refresh
      // even without JSX. Workers have no $RefreshReg$ runtime: instrumenting
      // tagColors.ts broke a worker before its message handler loaded.
      // Compile JSX modules and the use*.ts hook modules, not whole folders.
      // Keep explicit extensions so imported CSS is not parsed as JavaScript.
      // devWorkers.test.ts guards worker graphs and React compilation together.
      include: [
        /\/src\/(App|Shared)\/.*\.[jt]sx$/,
        /\/src\/(App|Shared)\/(?:.*\/)?use[A-Z0-9][^/]*\.[jt]s$/,
      ],
      compiler: { reportDiagnostics: true },
    }),
  ],
  optimizeDeps: { rolldownOptions: { plugins: [liquidWasmWithoutFetchForDeps()] } },
  envDir: false,
  worker: { format: 'es' },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __SOURCE_URL__: JSON.stringify(source.replace(/\/$/, '')),
    __HOSTED_MODE__: JSON.stringify(hosted),
  },
  server: {
    port: 3001,
    strictPort: true,
    watch: {
      // Git checkouts and editor writes can briefly leave modules empty. Wait
      // for the completed write before invalidating and transforming for HMR.
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 25 },
    },
    proxy: apiProxy,
  },
  build: {
    outDir: hosted ? 'dist-hosted' : 'dist',
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep stable dependency families cached across application edits.
          // The explorer's dependencies stay behind Flow's dynamic import; combining
          // all dependencies would pull them into the startup graph.
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
            },
            { name: 'schema-vendor', test: /[\\/]node_modules[\\/]zod[\\/]/ },
            {
              name: 'bitcoin-vendor',
              test: /[\\/]node_modules[\\/](?:bitcoinjs-lib|bip174|bs58check|bs58|uint8array-tools|varuint-bitcoin|valibot)[\\/]|[\\/]node_modules[\\/]@(?:noble|scure)[\\/]/,
            },
            // SVG text layout for the vendored transaction graph explorer and its helpers.
            {
              name: 'explorer-vendor',
              test: /[\\/]node_modules[\\/](?:@visx[\\/]text|classnames|reduce-css-calc|reduce-function-call|math-expression-evaluator|balanced-match)[\\/]/,
            },
          ],
        },
      },
    },
  },
  // `vite preview` does not inherit `server.proxy`. Mirror it so a production
  // build can be exercised against a local backend the same way the dev server
  // is. The hosted build has no backend and gets no proxy.
  preview: { proxy: apiProxy },
});
