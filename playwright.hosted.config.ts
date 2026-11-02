import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';
import { productEnv } from './server/environmentNames';
import { HOSTED_OUT_DIR } from './scripts/hostedSite';

// Serves the built static site (npm run build:hosted) the way a static host would: no backend
// and no /api proxy. Run with `npm run test:e2e:hosted` after building.
const port = Number(productEnv(process.env, 'E2E_HOSTED_PORT') ?? 4398);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('MAPYOURSATS_E2E_HOSTED_PORT must be an integer between 1024 and 65535.');
const origin = `http://127.0.0.1:${port}`;

export default defineConfig({
  ...baseConfig,
  testDir: './tests/e2e-hosted',
  outputDir: './artifacts/browser-qa-hosted',
  use: { ...baseConfig.use, baseURL: origin },
  webServer: {
    command: `npm exec vite -- preview --outDir ${HOSTED_OUT_DIR} --host 127.0.0.1 --port ${port} --strictPort`,
    env: { MAPYOURSATS_HOSTED: '1' },
    url: origin,
    reuseExistingServer: false,
    timeout: 60000,
  },
});
