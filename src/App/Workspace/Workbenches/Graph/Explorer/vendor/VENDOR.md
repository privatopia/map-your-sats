# Vendored: am-i-exposed transaction graph explorer

- Source: https://github.com/Copexit/am-i-exposed
- Commit: `39c7992`
- Entry point upstream: `src/components/viz/GraphExplorer.tsx`
- Licence: MIT, Copyright (c) 2026 Copexit (full text below). Every adapted file starts with
  the attribution line `// Adapted from am-i-exposed (...) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.`

The Graph workbench mounts it as Flow, its only graph, through `../GraphExplorerView.tsx`.

## Public interface

`index.ts` exports `TransactionGraphExplorer` and its props:

| Prop                 | Meaning                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetcher`            | `GraphExpansionFetcher` from `../explorerContract.ts`. The only source of chain data. Keep it stable.                                        |
| `styleProvider`      | Optional `GraphStyleProvider`: edge and node styles, badges, default node labels, legend, lanes, endpoints, open ends, own ports, `version`. |
| `network`            | `'mainnet' \| 'testnet4'`; used only to check addresses typed into Find connection.                                                          |
| `rootTxids`          | One txid seeds a single root (`setRoot`), several seed a multi-root graph (`setMultiRoot`).                                                  |
| `rootRequest`        | Optional; bump to apply `rootTxids` again. A root already in the graph is opened; a single root rebuilt by the request opens in the sidebar. |
| `focus`              | Optional `{ txid, key }`; a new `key` centres the view on `txid` once laid out and shows the sidebar.                                        |
| `sidebarActions`     | Optional; renders host actions for the open transaction above the sidebar's graph actions.                                                   |
| `sidebarPanel`       | Optional; renders host content for the open transaction at the top of the sidebar, above the tabs.                                           |
| `onAttention`        | Optional; called after a node's attention marker (`styleProvider.nodeAttention`) opened that node in the sidebar.                            |
| `legendOpen`         | Optional; whether the legend starts open. The host remembers the choice (the explorer uses no storage).                                      |
| `onLegendOpenChange` | Optional; called when the user opens or closes the legend.                                                                                   |
| `onLaneActivate`     | Optional; called with a black box lane's id when the user opens it from its name.                                                            |
| `formatAmount`       | Optional; amount text for edges, chips, open ends and lane balances (sats by default). The host owns the unit.                               |
| `onSelectTx`         | Optional; called when the user opens a transaction node.                                                                                     |
| `className`          | Optional class on the root element. The explorer fills its container's height (min 320px).                                                   |

## Layout

Paths mirror upstream `src/` so files can be compared one to one:
`components/viz/GraphExplorer.tsx`, `components/viz/graph/*`, `components/viz/shared/*`,
`components/ui/CopyButton.tsx`, `hooks/*`, `lib/*`. Files added here:

| File                                     | Purpose                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `TransactionGraphExplorer.tsx`           | Public component: owns `useGraphExpansion(fetcher)`, seeds roots                            |
| `analysisStubs.ts`                       | The one interface every remaining analysis call goes through: CoinJoins, conservative stubs |
| `explorer.css`                           | `cgx-` prefixed chrome styles on chaingraph tokens, replacing Tailwind                      |
| `lib/i18n.ts`                            | `useTranslation` shim: renders `defaultValue` (or `defaultValue_other`), interpolates       |
| `hooks/useTheme.ts`                      | Light and dark palettes from `data-theme`; accent read from `--color-accent`                |
| `lib/network.ts`                         | Network type and a prefix/charset address check (replaces descriptor-based validation)      |
| `lib/api/types.ts`                       | `Mempool*` names aliased to the contract's `Graph*` types                                   |
| `lib/graph/outspends.ts`                 | Outspend tri-state helpers: unknown spender, known unspent, one entry per output            |
| `lib/graph/annotation-types.ts`          | In-memory annotation and layout-mode types from `saved-graph-types.ts`                      |
| `lib/labels/bip329.ts`                   | Record type, `cut`, `userPart`, serializer (from `lib/wallet/bip329.ts`)                    |
| `components/viz/graph/NodeAttention.tsx` | Round "?" and "!" markers on a node's top-right corner from `nodeAttention`                 |
| `test/`                                  | Fixture factory, render smoke test, network/storage scan                                    |

`components/viz/graph/timelineLayout.ts` (timeline placement, bands, chips, edge and chip line
routing, amounts), `TimelineAxis.tsx` beside it (lane bands, gap markers, sticky time header and
lane names) and `TimelineMarks.tsx` (chips, chip lines, swap and possible own wallet links, open
ends, edge amounts and the failed-follow notice) are added too.

## Removed

- Analysis pipeline (`analyzeTransactionSync`, all heuristics except the pure helpers in
  `tx-utils.ts` and the CoinJoin detectors, which now live in Core, see below), Boltzmann (worker, WASM, linkability and entropy edge modes, deterministic
  chains, privacy gradient, link trace), heat map and sparkline, entity matching with the bundled
  entity and OFAC data, automatic change detection and suggestions, toxic change, ricochet labels,
  node relevance scoring and the trace-layer seeding that used it (`SET_ROOT_WITH_LAYERS`,
  `SET_MULTI_ROOT_WITH_LAYERS`, `addLayersToNodes`).
- Bookmarks, Tor detection, `NetworkContext`/`useNetwork`, saved graphs, share links, URL codec,
  BIP329 import and conflict preview, every browser storage use, the descriptor, PSBT and
  coin-selection code pulled in by address validation, search box, "open in new tab", "full scan",
  quick score and analysis tab.
- The column layouts: one column per expansion depth ("hops") and per block ("time"), their clock
  button and `T` shortcut, the time-column header (`TimeAxis.tsx`), per-mode drag maps, seeding of
  new nodes beside their trigger (`findFreeY`, `SEED_*`) and the newest-roots opening view
  (`computeNewestFitView`). The timeline is the only layout; `layoutGraph` takes an options
  object.
- `motion` animations (replaced by CSS keyframes) and `@visx/responsive` (a small ResizeObserver
  hook in `GraphViewport.tsx`). Inline and modal render paths: the explorer renders one tree and
  the fullscreen button pins it over the page.

## CoinJoin detection (re-vendored into Core)

Upstream's structural CoinJoin check (`isCoinJoinTx` in `lib/analysis/heuristics/coinjoin.ts`) and
the detectors it calls (`coinjoin-detectors.ts`: Whirlpool, Wasabi 1.x, equal outputs, JoinMarket
with its participant arithmetic; `wabisabi.ts`; `detectTx0` from `coinjoin-premix.ts`) plus their
`tx-utils.ts` helpers live in `src/Core/ChainData/coinJoin.ts`, with the attribution header. Core
holds them so Provenance and this explorer use one detector; Core never imports this folder.
Differences from upstream:

- Stonewall and simplified Stonewall are left out: a Stonewall is usually built by one wallet and
  its two-equal-outputs shape is too common to stop a trace at.
- Findings, scores, temporal pool checks, the single-entity hints (RBF, linked inputs, isolated
  rounds) and `isLikelyCoinJoinTx` are left out. No data files, network or workers.
- The detectors read a neutral shape with satoshi values (`CoinJoinCandidate`); `analysisStubs.ts`
  converts explorer transactions to it and caches the answer per transaction object.

## Analysis interface (`analysisStubs.ts`)

- `classifyTx`: a CoinJoin by the detector above, labelled with its implementation (Whirlpool,
  Wasabi 1.x, WabiSabi, JoinMarket or CoinJoin) on the node badge; never an entity. No OFAC badges,
  no entity colours; the CoinJoin and entity legend entries and filters are gone.
- `isCoinJoinTx`: the same detector. Find connection's "Stop at CoinJoins" budget option is back
  and on by default; path scores treat a co-spending CoinJoin as ambiguous.
- `identifyChangeOutput`: stops at a CoinJoin (`coinjoin`), follows a transaction with exactly one
  spendable output, otherwise stops as ambiguous. Auto-trace still follows a manually marked change
  output for its first hop.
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
  are drawn before the built-in badges (11px text). Node text sits inside the card: `nodeTitle`
  (the user's label) is the headline with the txid beneath, else `nodeLabel` (counterparty), else
  the txid; under a title the bottom row shows `nodeLabel`, otherwise the transaction type. The
  box under a node holds only labels written in the explorer. `lanes` and `laneOf` place
  transactions in timeline lanes. `legend` entries, grouped by their
  `group` heading and drawn as lines or badges, replace the node and script-type sections while
  provenance edges are on; edge styles recompute when `version` changes.
- Timeline layout, the only layout. X is time: slots of (block height, intra-block level) left to
  right, unconfirmed last; consecutive slots share a column when their transactions sit in
  different bands and do not spend each other (at most four, each later one 16 px further
  right), and six or more skipped blocks between columns become a fixed-width marker. Y is
  bands, top to bottom: **In** (outside transactions whose coins flow into a lane, and labelled
  source chips), **? Unknown source**, the host's lanes ordered by `GraphLane.group`
  (`account`, `wallet`, `unknown-wallet`; one unnamed band without lanes), **? Unknown
  destination** and **Out** (the remaining outside transactions and labelled destination
  chips). Transactions of one band and slot stack in sub-rows and chips stack per column, and
  every band grows to fit, so nothing overlaps. Chips come from `styleProvider.endpoints`: one
  per endpoint, grouped per column by counterparty ("Kraken ×5"); unknowns group only within
  their transaction. A `swap` link with both ends shown becomes a connector between the two
  transactions instead of chips; an `own-wallet` link keeps both chips and joins them with a
  dotted path. A chip's line drops straight onto its box when the column is clear, else runs
  through the gap beside the column. Edges that cross columns get waypoints
  (`LayoutEdge.route`) through free space in each column, chips included, with 6 px channel
  offsets, drawn as level stretches joined by curves; user edge labels sit between columns.
  Each edge shows the sum of the outputs it spends just left of its receiving box (stacked when
  several enter one box, left out below 0.6 zoom), and own outputs the host reports unspent
  (`openEnds`) get a coin right of their box. Lane names show the lane's balance when the host
  gives one. The time header and lane names are screen-space overlays that stay put vertically
  and horizontally and never take pointer events; framing keeps nodes below the header. Drags
  are session-only and leave the dragged node's edges direct.
- Black box lanes: a lane with `GraphLane.box` holds no transactions. It shows when one of its
  events' transactions is shown, is hatched, names its kind with an icon and sums what moved
  (`boxSummary`), and draws the balance as a step line, placing each event at its transaction or
  by block time between columns. Deposits get an edge from the wallet transaction into the lane,
  withdrawals one out of it. Its name is a button that calls `onLaneActivate(laneId)`; the host
  shows the account. Framing counts the lane at its events.
- Open box ports: the node open in the sidebar lists three inputs and three outputs, the host's
  own ports (`ownPorts`) first, then the largest, and a "+N more" row per side; clicking it lists
  all of them (up to 20) and the layout reflows. Edges to folded ports meet the "+N more" row.
- Following coins: the expand buttons beside a box and on each port show arrows the way the
  coins go ("Follow these coins back", "Follow these coins"), with a 24 px target. When the
  fetcher reports `online: false`, a button whose next transaction is not known locally
  (`hasLocal`, `localSpender`, the outspend cache) is dimmed and named "Needs a connection to
  your node", and does nothing. A follow that fails shows a notice beside the box for five
  seconds.
- Opening view: the timeline opens on its newest columns at 0.8 to 1 zoom, with the full height
  when that fits (`computeTimelineOpeningView`); Fit shows all of it, never below 0.5
  (`computeTimelineFitView`).
  Node height is 72 for the extra text row.
- The canvas takes the measured stage width; upstream subtracted the sidebar width again,
  although the sidebar already sits beside the stage.
- The legend docks in a column on the canvas's left (`GraphViewport`'s `dock`), so it never
  covers transactions and framing needs no room for it; closed, the column narrows to its
  toggle. The minimap renders into the bottom of that column (a portal), never over the
  canvas. On narrow screens the open legend overlays the canvas and the minimap is left out.
- Attention markers: `nodeAttention` returns `{ kind: 'question' | 'warning', label }` items; the
  node draws one round marker per kind inside its top-right corner (the question in the corner, a
  warning beside it), in the accent and the mixed provenance colour, with the joined labels as
  its accessible name. A marker is a button: click, Enter or Space opens the node in the sidebar
  (never closes it) and calls `onAttention`.
- Hover: a node that appears or moves under a still pointer gets no hover or tooltip; only pointer
  movement since the last automatic framing (load, fit, zoom buttons, centring) counts.
- Keyboard shortcuts are handled on the explorer element, not the window, and only while focus is
  inside it. Search, save, load and share shortcuts are gone. Keyboard navigation ignores Ctrl, Cmd
  and Alt combinations so the host's shortcuts keep working.
- Host seams: `GraphExplorer` takes `centerRequest` (centre a node once laid out, pending until the
  next layout if needed, and reveal the sidebar; the node stays centred while opening it widens
  its column or the sidebar narrows the view, until the user pans, zooms, fits or opens another
  node), `sidebarActions` and `sidebarPanel`; `GraphSidebar` takes
  `actions` and `panel`. `TransactionGraphExplorer` maps `focus`, `sidebarActions`,
  `sidebarPanel` and `onAttention` onto them and opens a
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
spender and short outspend arrays), provenance edge mode, root reuse, the render smoke test, the timeline layout
(`layout-timeline`: lanes, outside bands, time order, gap compression, no overlap, routing, a
200-node time budget; `layout-bands`: band order, chips at their time, grouping, auto height,
swap and own wallet links, folded ports, edge amounts, open ends, no overlap of boxes, chips,
open ends and amounts, chip line routing, a 200-node budget with chips), the follow buttons
offline and their failure notice (`test/followButtons.test.tsx`),
the network/storage scan and CoinJoin analysis (`test/coinJoinAnalysis.test.ts`); the detector's
own cases are in `src/Core/ChainData/coinJoin.test.ts`.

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
