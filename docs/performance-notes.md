# Performance notes

Measured causes behind a few non-obvious pieces of code. Numbers are from local
runs on synthetic or public data and are not benchmarks or guarantees.

## Core keep-alive resets

Independent reviews saw connection failures right after idle time. Bitcoin Core
closes idle persistent connections (`-rpcservertimeout`, default 30 s), so a
request written to a pooled socket that Core has just closed fails with
`ECONNRESET` before any response. A probe against a testnet4 node reproduced it
at 30 s idle and not at 15 s.

`CoreClient` retries exactly that condition (`ECONNRESET`, `reusedSocket`, no
response yet, not aborted) once on a fresh non-pooled socket inside the same
limiter slot and deadline. Nothing else is retried. The probe after the fix
recovered both resets in 15 to 18 ms.

## Wallet refresh cost

Refresh queries both branches within the saved gap and index bounds, downloads
at most 500 transactions per wallet and keeps skipped work in an encrypted
continuation queue prioritized on the next check. Unchanged confirmed records
are not re-fetched: retrieval is triggered by missing transactions, non-positive
confirmations, unconfirmed history or changed history heights. Quiet checks keep
transaction and address evidence identity so analysis results stay valid. The
activity queue caps at 10,000 recent IDs. A record that disappears from all
refreshed histories is reported, not deleted, since replacement, eviction and
reorganization are indistinguishable from the client.

## Wallet row selection

Selecting a wallet row remounted its detail panel, which rebuilt the
previous-output index and re-verified wallet addresses each time; address
selection additionally decoded every loaded output. `walletSelectionIndex.ts`
now builds those indexes once per immutable transaction snapshot and network,
and the workbench keeps them above the keyed panel. New observations rebuild
them; nothing is persisted.

## Workspace compression

Gzip in envelope v2 cuts stored size by about 82 to 84 percent on wallet
fixtures but does not speed up save or unlock, which are dominated by PBKDF2 and
full wallet-derivation validation. Details and tables are in
[encryption-and-storage.md](encryption-and-storage.md#compression-envelope-v2).

## Entity browser selection

The paginated entity list memoizes each row using its node, annotation, selection
and visibility flags. Row actions read the latest committed callbacks through a
shared ref, matching the transaction-flow row pattern. Parent callback changes
therefore do not invalidate unchanged rows. Transaction rows receive only the
network and immutable transaction evidence needed for fees; saving view selection
does not invalidate that evidence. Output and address rows receive no transaction
workspace. Sorting remains keyed to nodes and sort order, independently of selection.

This retains the existing 25/50/100-row pagination and keyboard and batch actions.
It does not virtualize the list or change inactive workbench behavior. Non-browser
checks do not establish the reduction in interaction latency; compare a new
selection trace in the same build mode to measure it.

## Inactive analysis workbench

Analysis skips parent-driven updates while it remains inactive in the same
workspace, network and session cache. Activation always renders with current
props. Deactivation still renders so the existing effect cancels pending scans
and recovery. This reuses the component's existing in-memory settings and results;
it adds no selection snapshot or persisted state. Initial mounts and internal
state updates can still render while inactive.

## Provenance derivation

`computeProvenance` is synchronous. On the synthetic 30-wallet, 5,000-transaction
fixture (`tests/fixtures/provenance-performance.ts`) it took 170 to 230 ms in
Node, and the first Provenance page of 50 rows rendered in about 110 to 150 ms
in jsdom; switching sections took about 25 ms. A worker was measured and
rejected: structured cloning the inputs took about 50 ms and cloning the result
back about 220 ms, more than deriving it. Instead one snapshot cache
(`App/Workspace/useWorkspaceProvenance.ts`) is shared by the Provenance workbench,
Flow's provenance edge colours and the inherited-sender hint in Wallet records.
It keys on the transactions, annotations, tags, counterparties, each wallet's
identity and addresses, and the coin observations of wallet addresses only, so a
refresh that renews dates or checks other addresses reuses the result. It derives
only while one of them is shown; Flow, which stays mounted behind other
workbenches, keeps its last shown snapshot there. Lists render 50 rows per page.
Each label edit still re-derives once, which is the remaining main-thread block
at this size.

## Many wallets

Importing about 30 real wallets made the app unusable. Measured on synthetic
fixtures (`tests/fixtures/multi-wallet-performance.ts`: 30 wallets with 5,000
transactions, 60 wallets with 10,000; Node 24, a browser is roughly 1.5 to 3
times slower):

| Per accepted edit while Wallet is shown | Before (30 / 60) | After (30 / 60) |
| --- | --- | --- |
| Entity projection (hidden Graph) | 216-278 / 397-539 ms | under 1 ms |
| Flow provenance colours (hidden Graph) | 273 / 784 ms | 0 ms |
| Provenance after a quiet refresh | 238-276 / 849-949 ms | under 1 ms (cache reused) |
| Quiet refresh edit in the store | 2-3 / 6 ms | 2-3 / 4-5 ms |

The entity projection still takes 333 / 584 ms when Graph is opened again, once.
The selected wallet's review preparation (230-260 / 430-450 ms) still reruns once
for each accepted transaction change because it is the visible view.

Sequential refresh of 30 wallets against a synthetic backend through the real
Session code (10 used addresses per wallet; 120 in brackets):

| | Before | After |
| --- | --- | --- |
| Workspace edits | 120 (150) | 31 (31), one per wallet plus one analysis |
| RPC calls | 3,300 (13,200) | 2,100 (12,000) |
| Stored coin observations | 1,500 (4,800) | 300 (3,600), addresses with history only |
| Quiet monitoring pass, RPC calls per wallet (40 used) | 160 | 80, no coin queries |

Autosave used to wait for a 900 ms quiet period, so with a scan editing every
few seconds it re-encrypted the whole workspace (290 / 560 ms in the worker plus
33 / 85 ms structured clone on the main thread) after nearly every wallet. A scan
now holds a throttle of one save per 8 seconds and saves once at the end; the
30-wallet import test (`tests/integration/wallet/walletImport.test.tsx`) stays at
about one edit per wallet and at most four saves.

Monitoring used to check every wallet every 60 seconds, including every
address's coins, which for 30 wallets took longer than its own interval. It is
now off above 10 wallets, otherwise 15 minutes per wallet with one wallet per
tick, rereads only addresses with history plus the gap, and skips coin queries
for unchanged histories (history includes the mempool, so an unchanged history
means unchanged coins).

Unlock still takes 1.6 / 3.5 s to verify derivations and decrypt; the dialog now
shows progress. A save still re-encrypts everything with a fresh key derivation.
`src/App/Workspace/multiWallet.performance.test.tsx` holds generous budgets for
the quiet refresh, the provenance reuse and hidden projection edits.
