import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

// Browser QA of the Liquid and Lightning features: synthetic data, a mocked backend, and a
// full-page screenshot of each step on a desktop and a phone viewport for manual review.
// Screenshots land in artifacts/ll-qa/<project>/ (ignored by git).
export default defineConfig({
  ...baseConfig,
  testDir: './tests/e2e-liquid-lightning',
  outputDir: './artifacts/ll-qa-results',
  timeout: 120000,
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'mobile',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
