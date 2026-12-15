# Browser test fixtures

`bitcoin.ts` intercepts the two proxy endpoints with Playwright routes. It never launches a backend, loads an environment file or contacts a Bitcoin service; unexpected RPCs return an explicit error.

The account zpub and receive/change addresses are the published [BIP84 test vectors](https://github.com/bitcoin/bips/blob/master/bip-0084.mediawiki) (CC0) and contain no private material. Transaction IDs and records are synthetic, shaped like Core verbose responses, and are not represented as real blockchain data.

`laboratory.ts` builds three synthetic 150-input/150-output transactions for persistence and analysis tests. It is test-only and never ships with the app.

`npm run test:e2e` starts Vite on loopback port 4173 and uses installed Chromium. If Chromium is absent, run `npx playwright install chromium`; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` selects another binary.

`workspace-v9.chaingraph` is a workspace exported by the schema version 9 release line, password `workspace-v9-fixture`, and `workspace-v9.json` is the document it holds. Both are frozen: they prove that files saved before version 10 still open, so never regenerate them with a newer build. The wallet keys are the published BIP84 and BIP86 test vectors; transactions, labels, accounts, links and trades are made up.

`liquidLightningWorkspace.ts` builds a version 10 workspace with a Liquid wallet from the fake Liquid primitives, Liquid observations, a Lightning ledger, a Liquid link and a swap trade. Its blinding key is made up.

`liquidPegSwapWorkspace.ts` builds a mainnet workspace with one Bitcoin and one Liquid wallet: a payment to the federation, the Liquid peg-in that claims it and a swap of L-BTC into EURx, with no link or trade recorded yet. `liquidIndexer.ts` serves transactions of the fake Liquid primitives behind `/api/networks` and `/api/rpc` for unit tests. Both are synthetic.

`bank-statements/` holds synthetic bank exports (Revolut personal CSV, camt.053.001.08, N26, DKB, ING, Sparkasse and Volksbank CSVs) for the outside payments readers. Names, IBANs and references are made up; the column layouts come from public parsers, not from real files.
