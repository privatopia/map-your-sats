# Vendored: am-i-exposed transaction graph explorer

- Source: https://github.com/Copexit/am-i-exposed
- Commit: `39c7992`
- Entry point upstream: `src/components/viz/GraphExplorer.tsx`
- Licence: MIT, Copyright (c) 2026 Copexit (full text below). Every adapted file starts with
  the attribution line `// Adapted from am-i-exposed (...) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.`

The Graph workbench mounts it as Flow, its only graph, through `../GraphExplorerView.tsx`.

## Public interface

`index.ts` exports `TransactionGraphExplorer` and its props:

| Prop             | Meaning                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetcher`        | `GraphExpansionFetcher` from `../explorerContract.ts`. The only source of chain data. Keep it stable.                                        |
| `styleProvider`  | Optional `GraphStyleProvider`: edge and node styles, badges, default node labels, legend, `version`.                                         |
| `network`        | `'mainnet' \| 'testnet4'`; used only to check addresses typed into Find connection.                                                          |
| `rootTxids`      | One txid seeds a single root (`setRoot`), several seed a multi-root graph (`setMultiRoot`).                                                  |
| `rootRequest`    | Optional; bump to apply `rootTxids` again. A root already in the graph is opened; a single root rebuilt by the request opens in the sidebar. |
| `focus`          | Optional `{ txid, key }`; a new `key` centres the view on `txid` once laid out and shows the sidebar.                                        |
| `sidebarActions` | Optional; renders host actions for the open transaction above the sidebar's graph actions.                                                   |
| `onSelectTx`     | Optional; called when the user opens a transaction node.                                                                                     |
| `className`      | Optional class on the root element. The explorer fills its container's height (min 320px).                                                   |

## Layout

Paths mirror upstream `src/` so files can be compared one to one:
`components/viz/GraphExplorer.tsx`, `components/viz/graph/*`, `components/viz/shared/*`,
`components/ui/CopyButton.tsx`, `hooks/*`, `lib/*`. Files added here:

| File                            | Purpose                                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `TransactionGraphExplorer.tsx`  | Public component: owns `useGraphExpansion(fetcher)`, seeds roots                          |
| `analysisStubs.ts`              | The one interface every remaining analysis call goes through, with conservative stubs     |
| `explorer.css`                  | `cgx-` prefixed chrome styles on chaingraph tokens, replacing Tailwind                    |
| `lib/i18n.ts`                   | `useTranslation` shim: renders `defaultValue` (or `defaultValue_other`), interpolates     |
| `hooks/useTheme.ts`             | Single dark palette; re-renders on `data-accent-theme`, accent read from `--color-accent` |
| `lib/network.ts`                | Network type and a prefix/charset address check (replaces descriptor-based validation)    |
| `lib/api/types.ts`              | `Mempool*` names aliased to the contract's `Graph*` types                                 |
| `lib/graph/outspends.ts`        | Outspend tri-state helpers: unknown spender, known unspent, one entry per output          |
| `lib/graph/annotation-types.ts` | In-memory annotation and layout-mode types from `saved-graph-types.ts`                    |
| `lib/labels/bip329.ts`          | Record type, `cut`, `userPart`, serializer (from `lib/wallet/bip329.ts`)                  |
| `test/`                         | Fixture factory, render smoke test, network/storage scan                                  |

## Removed

- Analysis pipeline (`analyzeTransactionSync`, all heuristics except the pure helpers in
  `tx-utils.ts`), Boltzmann (worker, WASM, linkability and entropy edge modes, deterministic
  chains, privacy gradient, link trace), heat map and sparkline, entity matching with the bundled
  entity and OFAC data, automatic change detection and suggestions, toxic change, ricochet labels,
  node relevance scoring and the trace-layer seeding that used it (`SET_ROOT_WITH_LAYERS`,
  `SET_MULTI_ROOT_WITH_LAYERS`, `addLayersToNodes`).
- Bookmarks, Tor detection, `NetworkContext`/`useNetwork`, saved graphs, share links, URL codec,
  BIP329 import and conflict preview, every browser storage use, the descriptor, PSBT and
  coin-selection code pulled in by address validation, search box, "open in new tab", "full scan",
  quick score and analysis tab.
- `motion` animations (replaced by CSS keyframes) and `@visx/responsive` (a small ResizeObserver
  hook in `GraphViewport.tsx`). Inline and modal render paths: the explorer renders one tree and
  the fullscreen button pins it over the page.

## Stubbed (`analysisStubs.ts`)

- `classifyTx`: never a CoinJoin, never an entity. No CoinJoin or OFAC badges, no entity colours;
  the CoinJoin and entity legend entries and filters are gone.
- `isCoinJoinTx`: false, so connection search has nothing to stop at (the option is hidden).
- `identifyChangeOutput`: follows a transaction with exactly one spendable output, otherwise stops
  as ambiguous. Auto-trace still follows a manually marked change output for its first hop.
- `changeHint`: none; path scores fall back to `1 / max(inputs, outputs)` estimates.
- `EMPTY_HEAT_MAP`: the heat map props stay wired but are always empty.

## Behaviour changes

- Outspend tri-state: `unknown: true` (or a missing entry, or `spent` without a txid) is shown as
  "Spender unknown" ("Spent, spender unknown" when `spent` is true), never as unspent. The
  outspend cache pads a short array to one entry per output (`normalizeOutspends`), and
  connection search and output expansion treat missing entries the same way; the port and sidebar row stay expandable so the lookup can
  be retried; expansion tries a known spender first, then the address fallback, and reports
  "Spender unknown" instead of "Output not yet spent". Auto-trace stops with `spender-unknown`.
  Connection search counts unknown spenders in `SearchSummary.unknownSpenders` and says the
  results may be incomplete.
- Unknown fees (`feeKnown: false`) show as unknown instead of a 0 fee rate.
- Roots: when every new root is already in the graph, the graph is kept and a single root is
  opened in the sidebar instead of rebuilding; `rootRequest` repeats that for unchanged roots. A
  new `fetcher` alone never rebuilds. `useGraphExpansion` also returns `expandNode` for this.
- Find connection passes its abort signal to `getAddressTxs`.
- Styling seam: `computeEdgeStroke` takes the provider's `edgeStyle` in the new `'provenance'`
  edge mode, which is the initial mode when a provider with `edgeStyle` is given; the toolbar
  toggles it. `nodeStyle` overrides stroke, fill and aura before `getNodeColor`; `nodeBadges`
  are drawn before the built-in badges; `nodeLabel` is the default node label (muted, dashed)
  until the user sets one; `legend` appears in the legend while provenance edges are on; edge
  styles recompute when `version` changes.
- Keyboard shortcuts are handled on the explorer element, not the window, and only while focus is
  inside it. Search, save, load and share shortcuts are gone. Keyboard navigation ignores Ctrl, Cmd
  and Alt combinations so the host's shortcuts keep working.
- Host seams: `GraphExplorer` takes `centerRequest` (centre a node once laid out, pending until the
  next layout if needed, and reveal the sidebar) and `sidebarActions`; `GraphSidebar` takes
  `actions`. `TransactionGraphExplorer` maps `focus` and `sidebarActions` onto them and opens a
  single root rebuilt by a `rootRequest` once it is the graph's root.
- Labels, annotations and change marks live in memory only. BIP329 export downloads a local file.

## Diffing against upstream

Prettier (`singleQuote`, `printWidth: 100`) reformatted every file, so compare formatted copies:

```sh
UPSTREAM=path/to/am-i-exposed   # checkout of the commit above, or a newer one
VENDOR=src/App/Workspace/Workbenches/Graph/Explorer/vendor
TMP=$(mktemp -d)
cp -r "$UPSTREAM/src/." "$TMP/"
npx prettier --config .prettierrc --write "$TMP/components/viz" "$TMP/hooks" "$TMP/lib" > /dev/null
diff -ru -x __tests__ "$TMP/components/viz/graph" "$VENDOR/components/viz/graph"
diff -u "$TMP/lib/graph/graph-reducer.ts" "$VENDOR/lib/graph/graph-reducer.ts"
```

Upstream imports use `@/`; here they are relative, and `react-i18next` points at `lib/i18n.ts`.
To pick up upstream fixes, run `git -C "$UPSTREAM" log 39c7992..HEAD -- src/components/viz/graph
src/lib/graph src/hooks/useGraphExpansion.ts src/hooks/useConnectionSearch.ts` and port the
relevant commits by hand.

## Tests

Ported from upstream: `graph-reducer`, `graph-expansion-ops`, `graph-helpers` (cascade removal
only), `connection-search`, `path-to-graph`, `path-scoring` (answers injected through the stub
interface), `auto-trace-logic` (peel chain only), `graph-labels-bip329`, `layout-*`,
`edge-bundling`, `tx-type` (synthetic transactions only), `useGraphExplorerState`,
`useKeyboardNavigation` (plus modifier keys), `usePanZoom`. Added: unknown-spender cases (including spent without a
spender and short outspend arrays), provenance edge mode, root reuse, the render smoke test and
the network/storage scan.

## Licence

```text
MIT License

Copyright (c) 2026 Copexit

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
