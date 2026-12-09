import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [
    react({
      // Wallet navigation must also work after the app's React memoization.
      // Raw JSX missed a cached Back label on the mutable navigation owner.
      // Buys & sells is compiled like the app so privacy mode tests see its memoized output.
      include: [
        /\/src\/App\/Workspace\/Workbenches\/Wallet\/Review\/WalletReviewPanel\.tsx$/,
        /\/src\/App\/Workspace\/Workbenches\/Trades\/.*\.tsx$/,
        /\/src\/App\/Workspace\/Workbenches\/Trades\/(?:.*\/)?use[A-Z0-9][^/]*\.ts$/,
      ],
      exclude: [/\.test\.tsx$/, /\/node_modules\//],
      compiler: { reportDiagnostics: true },
    }),
  ],
  test: {
    execArgv: ['--no-experimental-webstorage'],
    isolate: true,
    include: [
      'src/**/*.test.{ts,tsx}',
      'server/**/*.test.{ts,tsx}',
      'tests/integration/**/*.test.{ts,tsx}',
    ],
    testTimeout: 20000,
    reporters: ['default'],
  },
});
