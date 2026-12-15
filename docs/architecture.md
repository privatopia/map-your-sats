# Architecture

Map Your Sats is a browser-owned investigation workspace in front of a bounded,
read-only bridge to Bitcoin Core RPC and the Electrum protocol. The server has no
database, chain index, wallet import or workspace cache. Everything a user
creates lives in the browser, encrypted at rest.

```mermaid
flowchart LR
  UI[App: React workbenches] --> Runtime[Core: workspace concepts and operations]
  Runtime --> ChainData[Core ChainData: models, observation rules and queries]
  ChainData --> Bitcoin[Core Bitcoin: native primitives]
  Vault[Persistence: encrypted storage and files] --> Runtime
  Runtime --> Scan[Browser key derivation and bounded scans]
  Scan --> ChainData
  ChainData --> API[Same-origin HTTP API]
  API --> Core[Bitcoin Core RPC]
  API --> Fulcrum[Electrum server]
```

Three principles run through every module:

- **Observations, annotations and hypotheses stay distinct.** Chain data is
  recorded as observed; user labels never alter it; analysis findings are
  overlays with evidence that can be excluded or go stale.
- **Missing is not zero.** An output without a loaded spend is unknown, not
  unspent. A bounded scan that stopped is partial, not empty. Every fetch and
  scan has explicit limits and reports when it reached them.
- **The explorer knows nothing about the workspace.** Flow receives chain data
  and styling through one contract; selection, metadata and workspace logic live
  above it.

## Module map

App owns React UI, presentation behavior and application wiring. Core Workspace
owns framework-independent capabilities grouped by concept. Each concept owns its
canonical types, current schemas and pure validity rules. The Workspace root
composes the aggregate document; `Persistence` owns historical formats, codecs
and physical storage. Canonical validation does not load execution capabilities
or Persistence. Persistence consumes the canonical types and validity rules,
never App or Session implementation. Domain has been removed. Core Bitcoin owns
native mechanisms, Core ChainData owns shared application chain data, and
Workspace owns entity references and account-wallet constraints. Bitcoin
has no application dependencies; ChainData consumes Bitcoin, not Workspace.
Shared display formatting now lives in Core Formatting; UI-specific display
choices, such as entity-removal titles, belong in App. ChainData owns typed Bitcoin RPC
queries, response decoding and fetch scheduling alongside the models they serve.
It remains workspace-independent: Session creates/closes request scopes and owns
accepted workspace publication. Live query files are independently imported and
are not re-exported through the model/validation index, keeping document parsing
independent of transport initialization. No hypothetical adapter layer is introduced.

ConnectionScan is a Core workspace capability. Its retained data and validity
rules live beside its transient search execution, in independently importable files.
Graph owns target selection, presentation and
adding paths to the graph. One canonical plain WorkspaceDocument remains both
live data and the current decrypted file shape; this separation does not create
duplicate storage models. Pure presentation helpers still belong to App.

See [source-map.md](source-map.md) for the directory tree, task entry points and
test locations. Source is grouped by product ownership.

| Location                                                       | Responsibility                                                                      |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/App/App.tsx`, `src/App/useAppState.ts`                    | App shell, session navigation, home and dialogs                                     |
| `src/App/Workspace/Workspace.tsx`, `useWorkspace.tsx`          | Shared state, selection, presentation and workbench switching/focus                 |
| `src/Core/Workspace/Analysis/`, `Annotations/`, `Wallets/`     | Analysis, metadata and wallet operations                                            |
| `src/Core/Workspace/ConnectionScan/`                           | Bounded connection scanning                                                         |
| `src/Core/Workspace/FiatPayments/`                             | Outside payments: records, bank statement readers and the local match engine        |
| `src/Core/Workspace/Lightning/`                                | Lightning ledgers, importers, small-payment threshold, explanations and transfers   |
| `src/Core/Formatting/`                                         | Shared exact BTC/satoshi formatting and reference abbreviation                      |
| `src/Core/Workspace/workspace.ts`, `chainData.ts`, `view.ts`   | Aggregate document, workspace chain collection and saved view                       |
| `src/Core/Workspace/transactionContext.ts`                     | Context retention, promotion and compact saved input scope                          |
| `src/App/Workspace/Annotations/`, `GraphState/`, `Selection/`  | Editing hooks, Graph projection/actions and transient selection                     |
| `src/App/Workspace/Workbenches/Graph/`, `Wallet/`, `Analysis/` | Each workbench composes its own views and binds shared Workspace state              |
| `src/App/FrontPage/`, `Help/`                                  | Workspace entry and help                                                            |
| `src/App/Workspace/Dialogs/`, `Wallets/Dialogs/`               | Workspace lifecycle and wallet dialogs                                              |
| `src/Core/Workspace/Session/`                                  | Unlocked sessions, undo/redo and save lifecycle                                     |
| `src/App/Workspace/`                                           | React workspace subscriptions, autosave timer and fetch-scope context               |
| `src/Core/Workspace/Persistence/`                              | Public facade, full-cycle document parser and public result/error contracts         |
| `src/Core/Workspace/Persistence/Migrations/`                   | Historical document conversion and legacy membership                                |
| `src/Core/Workspace/Persistence/Codec/`                        | Validation/restoration workflow, envelope, compression and worker execution         |
| `src/Core/Workspace/Persistence/Browser/`                      | Browser index, IndexedDB envelopes and cross-tab publication                        |
| `src/App/Workspace/Workbenches/Wallet/`                        | Wallet overview, records, review UI, scan hooks and preparation cache               |
| `src/App/Workspace/Workbenches/Graph/`                         | Graph surface, side panels, filters, transaction flow and metadata projection       |
| `src/App/Workspace/Workbenches/Graph/Explorer/`                | Flow: vendored explorer, roots, data contract and adapter                           |
| `src/App/Workspace/Workbenches/Graph/ConnectionScan/`          | Scan panel, target projection, grouping and Graph path-add actions                  |
| `src/App/Workspace/Workbenches/Analysis/`                      | Analysis controls and reports                                                       |
| `src/App/Controls/`                                            | Reused App-owned controls, evidence display and metadata editors                    |
| `src/Core/Bitcoin/`                                            | Native network encodings, public-key derivation, scripts and outpoints              |
| `src/Core/Browser/`                                            | Generic browser mechanisms not owned by workspace persistence                       |
| `src/Core/ChainData/`                                          | Chain models, validity, observation merging, typed RPC queries and fetch scheduling |
| `server/app.ts`, `rpc-schema.ts`                               | HTTP routes, Host/Origin checks, limits, cancellation and read-only RPC allowlist   |
| `server/core.ts`, `electrum.ts`, `config.ts`, `limit.ts`       | Upstream adapters, chain identity, network configuration and concurrency            |

## Browser-owned state

The canonical decrypted `Workspace` model lives with its validation in `workspace.ts`;
its creation factory is independent of storage. `WorkspaceStore` consumes the
public `WorkspacePersistence` contract. `App/appServices.ts` creates one facade
and supplies it to the runtime and file-import UI. Its contract and implementation
share `workspacePersistence.ts`; there are no files distinguished only by case.

The facade exposes list/load/save/remove and encrypted file read/export. A
standalone `parseWorkspace` is the shared full-cycle parser for decrypted saved
documents, including backups that may use historical formats. It migrates,
validates through the canonical workspace rules and applies reopening transitions. Save/export reuse
the same document decoding and validation without interrupting live scans.
File operations and parser use do not initialize browser storage; a denied or
malformed browser index does not prevent opening or exporting portable files.
The session still owns unlocked data, password lifetime, undo and save scheduling.

An explicit public interface need not be a single root index. Bitcoin, ChainData
and workspace concepts allow named-file imports. Persistence and Formatting keep
root-only interfaces; lint prevents outside callers from importing their private
files through type imports, re-exports or literal dynamic imports. Internal imports
remain direct. No Browser/Codec public
indexes or duplicate Persistence/Schema exist. Canonical schema composition
stays with workspace concepts; private envelope/index validation stays beside its actual
codec/storage owner. Tests requiring internal persistence fault injection live
in its module-owned Integration suite; production code cannot depend on that suite.

### Sessions, undo and autosave

An unlocked session holds the workspace and its password in memory only.
Mutations increment a revision; autosave debounces, serializes an encrypted
snapshot in a worker and records which revision reached storage. Saves are
serialized. Long-running work such as a wallet scan holds `throttleAutosave`:
while held, an automatic save starts at most every 8 seconds instead of after a
quiet period, and releasing the last hold saves at once. Leaving the page saves
pending edits on a best-effort basis. Store patches that change nothing notify no
subscriber. Locking waits for a current save
before dropping the session; a failed save leaves the session open with its
edits.

`Session/chainDataAcquisition.ts` binds acquisition to the original unlocked
session and network. Its `read` operations retrieve transactions, address
observations and spending relations without changing workspace membership.
Its `observe` operations publish accepted data and own refresh, progressive
address-history loading, completed wallet scans and watched-address checks.
`observe.transactions` may carry a human `edit`, which makes the admission and
that edit a single Undo step.
Wallet derivation/discovery rules remain in Wallets; Graph keeps navigation,
selection and source eligibility. React supplies progress and interaction guards.
App composes one capability per active session and adapts it through context
for transaction-detail consumers. Captured workspace operations also check the
session token, so callbacks cannot borrow a later reopening of the same ID.
App supplies transient network admission separately from session validity:
cached transaction reads and saved spending links work without live admission.
Graph lookup reports completion through its existing `submit` intention rather
than requiring callers to infer success from loaded evidence. Workspace opens
Graph after completion, capturing the originating workbench for a contextual
return. The global linked-lookup banner clears only the reference that completed;
rejected, unavailable, cancelled and failed lookups leave it pending. Foreground
operation admission remains with `useWorkspaceOperation`; wallet scans run beside
it in the wallet scan queue (see Wallets and scanning).
Graph ancestry can reveal only saved parents while offline, without trying
missing transactions. Inspector navigation checks saved parents and exact spend
links across all saved transactions, independently of workspace entity membership; live
refresh and UTXO checks still require network admission.

Request order comes from the existing fetch scope, not persisted sequence
numbers. A late older result cannot overwrite a newer accepted observation;
a failed newer request does not suppress an earlier successful response.
Progressive history retains completed checkpoints on cancellation, while bounded
wallet and navigation actions keep their existing completed-result boundaries.

Undo and Redo hold up to 15 session-only steps, each a workspace snapshot with
a description derived by `undoDescription.ts`. Continuous typing in one field
coalesces. Accepted transaction and wallet-observation refreshes carry through
both stacks so undo does not discard downloaded data or erase pending redo.
Wallet scan metadata, including the last completed refresh timestamp, carries
through both stacks independently of reversible human edits.
Explicit user removals remain undoable. Presentation writes (view, scan
results) carry through history. A batch edit is one step.

### Encrypted envelope and storage

`src/Core/Workspace/Persistence/Codec/encryptedEnvelope.ts` fixes AES-256-GCM with PBKDF2-SHA256 at 600,000 iterations,
a fresh 16-byte salt and 12-byte IV per encryption. Imports cannot request
different KDF work. The envelope's own `version` describes encryption and
compression and is independent of the workspace schema version:

| Envelope | Contents                                                                      | Written             |
| -------- | ----------------------------------------------------------------------------- | ------------------- |
| v1       | Raw UTF-8 JSON                                                                | No (still readable) |
| v2       | `compression: "none"` or `"gzip"` (one RFC 1952 member), authenticated in AAD | Yes                 |

Payloads of at least 1 KiB attempt native gzip and keep it only when strictly
smaller. Both `CompressionStream` and `DecompressionStream` must exist for any
save; missing support fails the save rather than downgrading. On read, GCM
authentication completes before a decompressor is constructed; output is counted
in bounded chunks and aborts past the 32 MiB plaintext limit. Buffer zeroing is
best effort, not secure erasure. See
[encryption-and-storage.md](encryption-and-storage.md).

Validation, serialization, compression and encryption run in a single-job
worker (`workspaceCodec.worker.ts`); unlock and import use the same queue
for parsing, decryption, decompression, migration and full wallet-derivation
checks. Errors surface as allowlisted codes, never raw exception text.

Storage keeps a small public index in localStorage: name, identifier, timestamp
and either an inline envelope or a reference to an IndexedDB payload. Envelopes
move to IndexedDB when the estimated index exceeds 1 MiB or a quota error is
raised. Payload writes complete before the index is published; an IndexedDB
readwrite transaction (plus Web Locks where available) serializes index
revision checks across tabs. Saving requires one of those coordinators. The
bounds are 32 MiB plaintext and 100 saved workspaces. Workspace names are the
only user-chosen public metadata; descriptions, wallets, chain data, annotations
and results are inside the envelope.

### Workspace schema and migrations

`CURRENT_WORKSPACE_VERSION` is 11. `WorkspaceDocument` is both the plain encrypted
document and the in-memory document. Chain data, wallet definitions/reviews,
annotations/tags and analysis findings have explicit nested groups; there is no
second flattened runtime model. `workspaceMigrations.ts` transforms supported
flat versionless/v1-v4 and nested v5-v7 payloads before validation. Version 6 groups
transaction placement under `status` and compact input scope under `view.inputContext`.
Version 7 replaces the transient new-transaction review queue with an activity
summary. Version 8 adds Counterparties and precise goal/assessment decisions,
retaining historical acknowledgments and validated assessment support.
Version 9 moves per-transaction fiat records (`annotations.fiat`) into
`trades`, the one store of buys and sells (see Buys & sells); nested v5-v7
documents go through the same step. Version 10 adds optional Liquid wallets
(`wallets.liquid`), Liquid observations (`chainData.liquid`), Lightning ledgers
(`lightning`), Liquid sides of links and Liquid swap trades; its migration only
raises the version, so an older build refuses the file instead of dropping that
data on save. Two optional additions stay within version 10 and need no
migration: `publicChainAccess` (`{ provider, acceptedAt, textVersion }`, the
hosted site's consent to use a public Esplora server, see below) and the
observation source `esplora`, which must name its `provider`, so a fact shows
which public server reported it. A self-hosted build ignores a stored consent.
Version 11 raises the version from 9 or 10. After validation, a v10 Lightning
ledger with payment hashes gets `deferHashTransfers` so reopening the document
preserves the original ownership results. The additions are optional and include
key origins and the non-standard-key marker on wallets, multisig wallets
(`wallets.multisig`) and address-list wallets (`wallets.addressSets`) as lists
of their own beside `definitions` and `liquid`, outside payments
(`trades.fiatPayments`), the trade fields `lightningEntry`, `paymentHash` and
`bridgeId` and the trade sources `bank-match`, `tax-confirmed`,
`lightning-payment`, `asset-swap` and `bisq`, Lightning settings
(`ignoreBelowEur`), explanations and transfer decisions, round-trip fields and
Lightning sides on links, and the own-account kind `other-asset`. A v0.1.0
build refuses a v11 file instead of silently dropping these on save. A frozen
v10 export (`tests/fixtures/workspace-v10.*`) guards the step. Only
versionless/v1 documents may have graph membership seeded after validation;
v2-v11 require explicit membership. Migration never invents observation timestamps or sources, mutates
the input, or guesses at null, zero or unknown versions. Unlock never writes a
migration back by itself; the next edited save or export uses the current
schema and envelope v2. Backward-compatible optional observations can be
added within the existing schema contract; a breaking persisted-data change
still requires a version bump, updated types and schema, and deterministic
old-to-new steps with round-trip, failure and preservation fixtures. Migrations
do not belong in components or persistence callbacks.

Every parse validates budgets, Zod shape, network-consistent addresses, prevout
consistency and wallet binding: each supplied address must derive from its
account key, script type, branch and index. Workspaces are bounded to 10,000
transactions and 50,000 transaction/input/output records, 200 tags with 50,000
members, 20,000 wallet review decisions, 1,000 counterparties and 50,000
counterparty association references.

## Backend: networks and the read-only bridge

`loadEnvironment` discovers `.env.mainnet` and `.env.testnet4` in
`MAPYOURSATS_NETWORK_CONFIG_DIR` (or `CHAINGRAPH_NETWORK_CONFIG_DIR`; otherwise
`/run/map-your-sats` or `/run/chaingraph` when one exists, else the working
directory), parses each file
into an immutable per-network configuration and requires at least one. Upstream
credentials never enter `process.env`; `.env` and `.env.live` are not read. An
optional `BITCOIN_NETWORK` in a file must match its name. Shared HTTP settings
(host, port, origins, timeouts, rate limit) come from the process environment.

`GET /api/networks` lists configured networks and capabilities without probing.
`GET /api/status?network=` checks one pair. `POST /api/rpc` requires a `network`
and rejects unknown or unconfigured ones before routing. `server/rpc-schema.ts`
is an explicit allowlist of read-only methods and parameter shapes; Core chain
identity and Electrum genesis are checked per pair. Responses are bounded by
`MAX_RESPONSE_BYTES`, requests by a 16 KiB body limit, and each transport by
configured concurrency and queue depth. Host and Origin are validated against
loopback or `CORS_ALLOW_ORIGINS`. None of this is authentication: the deployment
model is one trusted user. See [deployment.md](deployment.md).

### Historical market prices

Prices use the network's own mempool instance by default. Setting `MAPYOURSATS_PRICE_PROVIDER=mempool.space` in the network file routes market data to the fixed public HTTPS endpoint, independently of chain services. The server identifies this source in the price response header so it can be retained with the encrypted series.

The route `GET /api/prices?network=&currency=`
proxies `GET /api/v1/historical-price?currency=` without a timestamp. One request
returns the whole series, so the backend never learns which dates the user traded
on, and no per-trade lookups exist. The route is read-only, validates network and
currency, refuses redirects, applies the network's request timeout and a 16 MiB
read bound, and checks for a `prices` list before passing the body through. An
unconfigured network answers `prices_not_configured`; discovery lists configured
ones as `priceNetworks`.

Each network keeps the last series per currency in memory for 10 minutes and
shares one upstream call between concurrent requests. This is the one exception to
"no cache of anything looked up": the series is public market data, identical for
every caller, and holds nothing about the user. There is still no database or disk
state.

The browser owns parsing and use (`Core/Workspace/Trades/prices/`). It reduces the
mempool JSON, a Kraken OHLCVT CSV, or a plain `date,price` CSV to one ascending
series of integer cents, keeping the last point per UTC hour. `priceAt` interpolates
between the points around the requested moment and labels its resolution from their
spacing (EUR older than about two years is weekly in mempool). The ledger derives a
premium only from hourly points at a trade's own time: a trade recorded with only a
date gets the average of its civil day in Germany as its market price, and coarser
points give a market price without a premium. The series is cached in the
encrypted workspace under `view.prices` with its own version; presentation writes
carry through Undo and Redo, a malformed or newer cache is dropped on load rather
than blocking the workspace, and old workspaces load without it. Refreshing is an
explicit action. A manually recorded price always wins over the series.

### Browser build and asset caching

Vite groups React and its runtime, Zod, Bitcoin/crypto dependencies and the
explorer's text layout dependencies into separate vendor chunks so application
edits can reuse unchanged dependencies from the browser cache. The explorer
group stays behind Flow's dynamic import.
Other dependencies retain automatic chunking; workers have separate build graphs.
This improves cache reuse across updates without reducing the total startup code.

The existing static-file server gives content-hashed files under `assets/` a
one-year immutable cache lifetime. HTML and unversioned files use `no-cache` so
they revalidate, including the application document served for client routes.
API responses use `no-store`. Asset recognition follows Vite's default
eight-character filename hash and uses the served file rather than the request
path, preventing an HTML fallback from inheriting immutable caching.

### Decision: a hosted build with consented public chain data

`MAPYOURSATS_HOSTED=1` produces a static site (`dist-hosted/`) for the public at
`map.privatopia.de`. It is a compile-time mode in `src/buildMode.ts`, not a
workspace setting. Vite replaces `__HOSTED_MODE__` with a literal; the guards in
`Core/ChainData/api.ts` and the price API then drop every same-origin `/api`
request from the bundle, which `npm run check:hosted` verifies. Before consent,
network discovery never polls, every network can hold an offline workspace, and
`chainDataDisabledReason` reports a "not connected" reason instead of an
offline backend. Adding a wallet derives the gap limit of each branch up front
(`deriveUncheckedWalletAddresses`); those addresses carry no history, so the
wallet stays unchecked until its first scan. The demo is the generated test
workspace, served as a same-origin file and unlocked with its public password;
it never connects.

`BuildMode.chainAccess` is `self-hosted-backend`, `public-esplora` or `none`;
the hosted build uses `public-esplora`. Chain data then comes from Blockstream's
public Esplora server, directly from the browser, for Bitcoin and Liquid. The
one gate is `currentPublicChainConsent(workspace, BUILD_MODE)` in
`Core/ChainData/esplora/consent.ts`: it allows requests only for a non-demo
workspace whose encrypted `publicChainAccess` names a known provider and the
current `PUBLIC_CHAIN_CONSENT_TEXT_VERSION`. Changing the consent text or the
provider table raises that version, so every visitor is asked again. Disconnect
removes the field outside the undo history and aborts running requests.

Request URLs come only from the fixed provider table in `esplora/contract.ts`
(`esploraUrl`); there is no user-supplied URL, because that would need
`connect-src https:` and give up the CSP's exfiltration protection. Only
script-hash, transaction, block and height routes are used, never address
routes, so no confidential Liquid address leaves the browser. A public server
is not trusted: the client checks each network's genesis block, recomputes
Bitcoin txids from the raw hex and takes only `prevout` and `status` from the
JSON, and Liquid transactions are decoded and hash-checked locally as before.
Facts are recorded with the observation source `esplora` and the provider.
Possible own wallets deep search, the exact spender lookup (**Find spending
txs**) and price refresh stay off on hosted, and connection scans use loaded
evidence only: otherwise they would multiply requests and ask about addresses
that are not the visitor's. Deployment and headers are in
[deployment.md](deployment.md#hosted-version); what the provider learns is in
[privacy.md](privacy.md#the-hosted-version).

### Optional exact-output spender lookup

`MAPYOURSATS_USE_TXOSPENDERINDEX=true` in a network file lets the server pass
`gettxspendingprevout` (Core 31+) for up to 500 deduplicated outpoints, with
`mempool_only:false, return_spending_tx:false`, and raises that network's body
limit to 64 KiB. Discovery advertises the opt-in, not index health. Failures
pause further attempts for 30 seconds and the browser falls back to bounded
Electrum history. Nothing is cached server-side. `fetchIndexedSpenders`
validates exact outpoint correspondence and candidate transactions before they
join the graph; a missing spender is never evidence of an unspent output. See
[spender-index.md](spender-index.md).

The mainnet Electrum chain source (`server/electrumChain.ts`) answers the same
`gettxspendingprevout` shape without Core, and discovery advertises it like the
opt-in, which that mode forbids. Each funding transaction is answered from the
verified mempool instance's `/api/tx/:txid/outspends`; when mempool's identity
check, request or reply fails, a bounded search of the output script's Electrum
history takes over. `listunspent` limits that search: a listed output can only
have a mempool spender. One request covers up to 50 funding transactions and
100 candidate downloads, four funding transactions at a time; beyond that it
fails with `spender_search_limit`, and an output neither source can resolve fails
the request rather than reading as unspent. Downloads and headers are shared
only within one request. The source holds a matching mempool genesis for 60
seconds so one identity probe does not gate every read; Electrum's genesis is
checked on its socket before each call. There is no cooldown, and nothing else
is retained.

Upstream transport failures map to typed codes from the Node or undici error
code alone: `upstream_tls_failed`, `upstream_unreachable`, `upstream_timeout`
and `upstream_protocol_error` (an answer with the wrong protocol or identity).
The upstream message, host and URL never leave the server. The browser maps
these codes to the operation that failed and its consequence.

## Chain data in the browser

### Transactions, previous outputs and ancestry

Transactions are fetched with Core `getrawtransaction` verbosity 2 where
available, so inputs carry validated `prevout` value and script without their
parent transaction. `indexPreviousOutputs` / `resolvePreviousOutput` report
`loaded`, `attached`, `missing` or `conflict` per outpoint; conflicts stay unknown
and imported workspaces containing them are rejected. Attached evidence feeds
flow values, wallet matches, filters and analysis but creates no transaction
node.

Selecting an input loads only its creating transaction. **Previous** levels and
**Load previous** use `src/App/Workspace/Workbenches/Graph/Navigation/ancestry.ts`: breadth-first, one or two levels, a
shared 500-download budget, partial results on unavailable branches. The bulk
**Load missing input details** action fetches only parents whose prevout is
missing or conflicting, four at a time, up to 500. Automatically loaded parents
are recorded in encrypted `inputContext` (which outputs the flow uses) and
`contextTransactionIds` (ancestry provenance), so `buildGraph` can show them
without unrelated branches and removal can drop context nothing else needs.

Spending discovery (`loadSpending`) records structured exact-lookup provenance:
complete exact coverage, no configured opt-in, or an exact lookup that could not
be used. Complete rows, including an empty row, never query Electrum. Otherwise
it uses bounded Electrum script histories, checking at most 500 candidates per
action with an explicit continuation. A typed address-history-limit result keeps
already verified spenders and lets Graph show persistent configuration guidance
only when there was no opt-in, or bounded causal feedback when a configured
lookup could not be used. For an exact output with no loaded spender it then asks
`gettxout` including mempool and reports unspent-at-check, absent or unknown.

Address history is a browser-owned observation. Direct address lookups retain a
bounded Electrum history and whether transaction-detail loading reached its
500-transaction limit in `addressHistories`; wallet-derived address histories
remain on their wallet records. `addressHistory.ts` combines those observations
with loaded script-verified outputs and previous outputs to show received, spent,
both or unknown activity. It never infers a balance or ownership. Directly
selected addresses may also have bounded, encrypted `get_balance` and
`listunspent` observations in `addressBalances` and `addressUtxos`, each with a
network and check timestamp. These are fetched on demand for one selected
address, cached for the session/workspace, and refreshed only explicitly. A
missing or failed observation remains unknown. History and UTXO rows can
navigate to an unloaded transaction, which is then fetched and explicitly
admitted to the graph. An observed address balance supplies only that address
node's optional graph value for value-based sizing; address nodes are not
traversed by connection scans.

The UTXO projection counts only entries returned by `listunspent`, separating
positive observed heights from height-zero mempool entries. Confirmed UTXO
creating transactions may be loaded, bounded to 500 missing details per
action, so their block timestamps can be displayed; a missing timestamp remains
unknown rather than being inferred from the UTXO height.

For a selected or directly looked-up address, the browser admits and selects the
address before loading its history details when no direct history is available.
The bounded raw history observation is persisted
as soon as it arrives, then transaction details are persisted in small
progressive batches. Jobs are keyed by workspace, network and address, may
continue after selection changes, and are cancelled when the workspace changes.
The backend remains a bounded read-only proxy with no address-history jobs or
cache.

Optional encrypted `blockHeight` and `mempool` fields are observations. Direct
loads use the containing block header; histories supply Electrum heights. A
bounded 512-entry blockhash-to-height map per network caches immutable
coordinates, never active-chain status. Sources are listed in
[references.md](references.md).

### Wallets and scanning

`src/Core/Workspace/Wallets/walletDerivation.ts` accepts depth-3 account keys (`xpub`/`ypub`/`zpub`,
`tpub`/`upub`/`vpub`) and Electrum depth-1 keys, derives non-hardened receive (0)
and change (1) branches, and builds P2PKH, P2SH-P2WPKH, P2WPKH or BIP86 P2TR
scripts and their Electrum script hashes, with an optional separate change
script type. Testnet4 shares testnet encodings, so a key cannot prove
its network. Scanning is client-side: bounded address batches, gap and index
limits, concurrency limits, reuse of loaded transactions, and a retained
continuation queue of skipped transactions. Fetched addresses must be valid for
the workspace network and agree with their scripts. The backend never sees a
whole wallet. See [encryption-and-storage.md](encryption-and-storage.md)
and [performance-notes.md](performance-notes.md).

Since schema v11 a wallet marked `nonStandardKey` may use a key at any depth,
such as a master key or one with unhardened steps; it is set only by a
descriptor import or the user's explicit choice, and `inspectExtendedPublicKey`
stays strict for every other wallet. `descriptorImport.ts` reads single-key
descriptors and stores their origin (`KeyOrigin`, checked against the key's
depth, child number and fingerprint) rather than the descriptor text.
`walletPresets.ts` fixes path, script type and an optional scan floor per
source account (Bisq 1, Samourai/Ashigaru, Wasabi, Electrum). Multisig wallets
(`multisig.ts`, `multisigImport.ts`) keep structured fields (script type,
threshold, sorted or not, cosigner keys with optional origins), not descriptor
text, and verify their addresses from the keys. Address-list wallets
(`addressList.ts`) have no key and rescan every address. Both live in lists
of their own because about ten code paths derive from `wallet.key` and
`scriptType` and would misread them; consumers reach every kind through
`bitcoinWalletViews()` in `walletKinds.ts`. All kinds share one wallet ID space
and the 50,000-address budget.

#### Decision: per-branch script type and scan floor (LND / Umbrel)

Context: LND's on-chain wallet, which Umbrel exposes, derives nested SegWit
receive and native SegWit change addresses from one m/49' account (BIP0049Plus,
`HYBRID_NESTED_WITNESS_PUBKEY_HASH`), and sends change to its m/86' Taproot
account. It also burns address indexes, so gaps beyond 20 are routine. One
script type per wallet never derived that change, and the session gap limit
stopped scanning early.

Decision: `Wallet` gains two optional fields instead of a new grouping or
descriptor model. `changeScriptType` overrides the script type of change branch
1; `walletDerivation.ts` resolves the branch type (`branchScriptType`) for
derivation, scanning and ownership verification, and the key encoding still
binds only the receive type, so an LND `ypub` keeps working. `scanFloor` records
addresses per branch to check on every refresh regardless of the gap, raising
that wallet's per-branch limit up to 5,000 (two branches stay within the 10,000
addresses a wallet may hold; the 50,000 workspace-wide wallet address budget is
unchanged and checked again at import). Wallet identity everywhere compares
`sameWalletDerivation` (key plus both branch types), and analysis fingerprints
include the override only when present so existing findings stay current.

Both fields are optional and absent for ordinary wallets, so saved workspaces
load unchanged and the schema version stays 8. An older build drops the unknown
fields and then rejects a workspace with hybrid change addresses during
derivation verification, instead of misattributing them.

`lndAccounts.ts` reads `lncli wallet accounts list` JSON (snake_case as lncli
prints it, or camelCase), maps address types to policies, sets each scan floor
to the reported key count plus 100, skips m/1017' channel key families, rejects
private keys and other-network exports as a whole, and reports other problems
per account. The LND wallets share a name prefix and color rather than a stored
group. Channel key material is not kept yet; a funding-output matcher would need
its own separately validated record.

Session's `observe.walletRefresh` is the single Wallet intention: bounded history
and admitted transaction loading, coin batches for discovered addresses with
history, then the existing analysis scan/merge path when material inputs change.
Discovery, changed coin sets, findings and completion are accepted in one
workspace edit at the end; on failure or cancellation that edit still carries
discovery and completed coin batches. A background refresh (`activeOnly`) rereads
only addresses with history and the gap after the last used one, and skips the
coin query for an address whose history did not change since its saved check.
An address over the server's history limit is skipped and listed in the wallet's
`historyLimitAddresses` instead of failing the scan. `analysis: false` defers
analysis; `observe.walletAnalysis` then runs it once over the union of several
wallets. Session/key/address bindings reject late results. Analysis
fingerprints are transient per acquisition/session; findings remain in the existing
analysis collection. An unchanged completed fingerprint skips recomputation; failed
tools are eligible for retry. Wallet `refreshedAt` records completion only after
history, coin checks and required analysis succeed; it is separate from history
scan dates and contributing coin-check dates. Old annotated transactions are not removed because
a later history omits them.

UTXO checks publish native observations into encrypted `chainData.addressUtxos`,
shared with Graph. Wallets projects them over verified scripts; there is no second
persisted balance or coin collection. An address whose discovered history is empty
is not queried and has no stored observation: its empty history at the wallet's
scan time is the coin evidence. A refresh records an observation only when the coin
set changed, not for a renewed check date. Refresh automatically continues
100-address batches. Exact amount/script matching governs loaded outputs. Failed checks retain
prior observations and dates. The aggregate date is the oldest contributing check.
Loaded exact spenders exclude saved coins from current candidates while preserving
the historical observation and review decision. Coverage distinguishes conflicts,
missing data and incomplete discovery and points to Refresh recovery.

`useWalletActivity` schedules the existing Session intention through its private
`WalletScanQueue`, one per unlocked session. Newly added wallets are scanned
together as an import with analysis deferred to the end, even with monitoring
off. Monitoring defaults on up to 10 wallets and off above that; the encrypted
view's `automaticWalletRefresh` and `walletRefreshIntervalSeconds` (default 15
minutes) win when set. A tick (at most a minute) refreshes the single most
overdue wallet, selected first, measured from the later of the session attempt
and the saved scan time. Lock/switch disposes the queue, cancelling its scan.
`WalletScanPanel` shows imports and multi-wallet scans from every workbench.

#### Decision: wallet scans run beside foreground work

Importing about 30 real wallets made the app unusable. Measured causes: each
refresh made three or more workspace edits plus one per 100 addresses; every
edit re-derived the entity projection and Flow's provenance even while Wallet
was shown; quiet refreshes changed wallet identity and re-derived provenance;
monitoring checked every wallet and every address's coins each minute; autosave
re-encrypted after almost every wallet; selecting a wallet cancelled the scan;
one failing wallet ended it. Numbers are in
[performance-notes.md](performance-notes.md#many-wallets).

- **Queue instead of the operation slot.** `useWorkspaceOperation` admitted one
  operation and let foreground work preempt background refreshes, so selection
  or a lookup threw away a running scan. Wallet scans moved to a queue owned by
  `useWalletActivity`, the existing owner of monitoring; the operation slot keeps
  only foreground work and lost its background mode. Refresh edits merge into
  the latest snapshot, so the two never conflict; removing or replacing a wallet
  is still caught by the Session bindings. Pause aborts the current wallet and
  requeues it; Cancel ends the run. Both keep accepted wallets.
- **Per-wallet isolation.** A failure is recorded on that wallet's row with its
  reason and the queue continues; Retry requeues it. A history over the server
  limit is a skipped-address warning, not a failure.
- **One edit per wallet and bounded saves.** Accepting a refresh in one edit and
  holding the autosave throttle during a run keeps a 30-wallet import at about one
  edit per wallet and a save every 8 seconds at most.
- **Heavy projections key on what they read.** The entity projection and Flow's
  provenance keep their last shown snapshot while neither Graph nor (for the
  entity projection) Analysis is shown. Wallet matching and the shared provenance
  cache ignore refresh dates; provenance reads only wallet-address coin
  observations. Wallet objects still carry `scannedAt` and `lastActivity`, so
  persistence and the wallet model are unchanged.
- **Coin observation cap.** `addressUtxos` and `addressBalances` stay capped at
  10,000 records while wallets may hold 50,000 addresses. Rather than raising the
  caps, refresh stops storing empty results for addresses with an empty history.
  This keeps documents readable by earlier versions that enforce 10,000 (a
  workspace syncs between machines), avoids up to 50,000 mostly empty records and
  as many requests per refresh, and keeps the evidence: the empty history is the
  observation. If changed coins still would not fit, redundant stored empty
  results are dropped first and anything left is reported as unsaved coin checks
  on that wallet instead of failing the refresh.
- **Not changed.** The one-job codec worker stays: reusing it would keep the
  password and decrypted copies alive in a long-lived worker, and the throttle
  already removes most saves. A persistent worker with a session key, a shared
  chain index and incremental provenance remain structural work.

### Request scheduling

`src/Core/ChainData/transactionScheduler.ts` coordinates transaction fetches: 12 physical jobs
globally, 8 per network, at most 3 per network for background work so explicit
navigation keeps capacity. Navigation precedes visible input evidence, which
precedes refresh and counterparty lookups. The queue holds 128 jobs with the
last 16 reserved for navigation; each job fans out to at most 64 consumers, each
receiving a deep copy. Identity includes the session token, network, transaction
ID, history height and an observation token, so a refresh never joins an earlier
observation. Each session owns a fetch scope whose abort cancels every leaf
request on lock. There is no resolved-transaction cache or TTL.

## Graph

The Graph workbench is Flow in the centre, Entities, Tags and Wallets on the
left, and the Inspector and Scan on the right. The address list groups imported BTC movements from the trade records by network-validated script and uses the existing wallet-script and loaded address history indexes. CSV associations stay outside chain membership, routing evidence and FIFO. Opening Flow with both
booking directions and a live session starts a scoped endpoint lookup, then the existing connection
scanner searches upstream between exact outpoints. The browser checks each spending input before
displaying a route. Results are transient until a user opens their transaction evidence in Flow.
Aborting, editing relevant bookings, changing networks or ending a session invalidates pending work.
Each booking is checked against the transaction data available for its address. A single confirmed
candidate in a partially retrieved history remains visible for inspection. A route requires a unique
output at each end, and the result records whether a pair of endpoints was actually checked.
Bitcoin.de booking references narrow the transaction candidates only when the address history
corroborates the reference. The node-enabled backend validates the optional address against the
requested script hash before using it for paginated history on its configured mempool instance.

### Decision: the transaction flow panel was removed

A panel above Flow listed the selected transaction's inputs and outputs with
decorative connectors, an address's history, and a small-amount filter. Flow's
open boxes and sidebar and the Inspector showed the same facts, so the panel
only took height. Its address history and unspent outputs moved into the
Inspector (`Address/AddressHistoryView.tsx`); loading previous, creating and
spending transactions stays in the Inspector; following an input or output and
listing all ports happen on Flow's boxes. The background hydration of a
selected unknown outpoint's creator (`useFlowInputs`) is unchanged. The saved
`view.panels.flow` and `view.flowAmountThreshold` fields stay in the schema for
compatibility and are no longer shown.

### Decision: the WebGL graph was removed

Until this change the workbench drew a Three.js 3D/flat graph of the workspace
membership, with a layout worker, a camera saved in the encrypted view, orbit,
Repack, size-by modes and a grouped-output glyph, plus Flow as a second view.
It is removed completely; Flow is the only graph. Reasons:

- **One way to follow funds.** Flow answers the question users bring (where did
  this come from, where did it go) one transaction at a time, with port rows,
  connection search and auto-trace. The canvas showed the shape of everything
  added and needed its own layout, camera and selection model to do it. Two
  views of the same selection duplicated navigation, legends and help.
- **Less to own.** The renderer was the largest App subsystem (renderer, layout
  worker, skeleton and grouped layouts, picking, particles, camera framing and
  snapshot persistence) and pulled in three, d3-force-3d and 3d-force-graph.
  Removing it removes a GPU requirement, a context-loss path, a worker and the
  autosave pause for camera gestures.
- **Nothing factual depended on it.** Membership, hiding, filters, annotations,
  analysis and scans never read canvas geometry, so they stay as they were.

Consequences: `view.graphNodeIds` is now the workspace entities concept that
feeds Entities and Flow's default roots. The saved 3D settings (`dimensions`,
`sizeBy`, `glow`, `showLabels`, `showTags`, `showIcons`, `lockToSelection`,
`highlightMode`, `smallAmountThreshold` and `graphSnapshot`) left the view
schema; older documents still parse because zod drops unknown keys, so no
migration or version bump is needed. Hover cards, **Center**/**Lock**, the
context toolbar's side and branch actions and the separate Entities filter link
went with the canvas; their remaining jobs live in Entities, the Inspector and
the selection toolbar. The Inspector's raw transaction and script disassembly
view was removed in the same pass.

### Membership, visibility and removal

Workspace entities are only what was explicitly added. Schema v2+ stores
`view.graphNodeIds`; selection admits the selected entity, tracing admits
requested transactions and connecting outpoints. Flow browsing never admits; **Add to workspace** does, explicitly. Address
entities enter only through explicit selection or lookup.

Manual hiding (`visibility.ts`) stores canonical IDs in the encrypted view and is
independent of filters: resetting filters never unhides. `graphBranch.ts`
computes hide/remove closure over a batch: an outpoint leaves with its
transaction only when no other participating connection survives. Hiding checks
membership minus hidden nodes; removal checks full membership. `entityRemoval.ts`
plans workspace-level transaction deletion and address unwatching, counting
affected annotations for confirmation; inputs and outputs are never deleted
individually.

### Workspace entity projection

`useGraphProjection` derives the complete loaded graph once from chain evidence,
then the admitted entities, the listed entities (filters and hiding applied) and
the Entities listing for the chosen visibility. It keeps chain topology separate
from human metadata: `GraphMetadataProjection` applies labels and icons for the
Inspector and Entities without rebuilding chain, wallet or scan indexes, and
bookmarks and notes only change the listing when a metadata filter is active.
Filter changes go through `useDeferredValue`, so controls commit first and a
large listing can yield. While neither Graph nor Analysis is shown, the
projection keeps its last snapshot (`shownSnapshot.ts`) and reports `live: false`;
selection pruning waits for a live projection, since an earlier snapshot is not
evidence that a newer entity is gone. `loadedSpenders.ts` and `connectionScanNeighbours.ts`
index observed links once for output navigation and scans.

### Flow: transaction explorer

Flow is the 2D transaction explorer from am-i-exposed (MIT), vendored under
`Graph/Explorer/vendor/` with its analysis, storage and network code removed
(see its `VENDOR.md`). Decisions:

- **Vendored, not rebuilt.** The explorer already solves click-to-expand
  layout, port rows, connection search and auto-trace for one transaction at a
  time. Vendoring keeps it diffable against upstream; Map Your Sats owns only the
  contract, the adapter and a few documented seams.
- **One data seam.** `explorerContract.ts` is everything the explorer sees: a
  `GraphExpansionFetcher` for transactions, outspends and address history, and
  a `GraphStyleProvider` for colours, badges and the legend. The adapter
  (`useExplorerDataSources`) serves workspace transactions first, then session
  reads from the user's own node, and colours edges from the shared provenance
  snapshot; `styleProvider.version` changes with each recomputed snapshot.
- **No workspace writes on browse.** The fetcher never uses `observe`; what it
  reads stays in a bounded per-session cache dropped on lock or switch.
  **Add to workspace** in the explorer sidebar is the one way in: it takes the
  cached transaction, records it through `observe.transactions` (an accepted
  observation, kept on Undo and Redo) and admits it with one undoable edit,
  then selects it.
- **Roots.** `flowRoots.ts` picks, in order: explicitly requested transactions
  (`useFlowFocus.showTransactions`, used by an added scan path and by handoffs
  that show several transactions) while the selection is still the one they
  came with; the selected transaction, an output's creating and loaded spending
  transactions, or an address's loaded transactions; else up to 25 listed
  entity transactions, wallet matches first, newest first. Choosing roots never
  fetches. When every new root is already in the explorer's graph, it keeps the
  graph and opens a single root instead of rebuilding.
- **Selection both ways.** Opening a transaction the workspace holds selects
  it with `admit: false`, so the Inspector follows without changing membership
  or moving the view. A selection made elsewhere (Entities, Inspector, lookup,
  handoff) centres the explorer on it once laid out; a focus request on the
  current selection reaches the explorer as `rootRequest`, and a single root
  rebuilt by such a request opens in the sidebar.
- **Flow layouts.** Timeline lays transactions out as a time graph: block
  order from left to right, one lane per workspace wallet, an In band above and
  an Out band below, sub-rows instead of overlapping boxes and edges routed
  between boxes. Lane membership is workspace knowledge, so the host supplies it
  through the style provider (`lanes`, `laneOf`): the adapter puts a
  transaction in the lane of the wallet whose coins it spends (most own
  inputs), a pure inflow in the receiving wallet's lane, and gives each
  confirmed unknown wallet a lane after the wallets. The explorer stays
  generic: it only places the ids it is given and works out the outside bands
  from the graph. Compact uses the earlier columns by expansion depth for one root
  and by block for multiple roots. Switching changes node placement and framing, sharing
  the current transaction graph and keeping dragged positions separate for each layout.
- **Bands and chips.** Sources and destinations are workspace knowledge too,
  so the host supplies them per transaction (`endpoints`): labelled senders and
  recipients become chips in the In and Out bands, unknown ones in their "?"
  rows, undecided possible own wallets as unknowns with their suggestion,
  CoinJoin participants' outputs as one chip, and a confirmed link as a `swap`
  pair the explorer joins with a connector when both ends are shown. Chips are
  not transactions: they never enter the graph state, only the layout. Bands
  grow to fit their chips, lane groups (`account`, `wallet`,
  `unknown-wallet`) fix the lane order, and the open box lists three ports per
  side (`ownPorts` first) until "+N more" asks for all.
- **Black box lanes.** Each own account (`Trades/blackBoxes.ts`) becomes a lane in the
  `account` group with its balance events; Flow draws it hatched, without transactions, with
  edges to the wallet transactions of its deposits and withdrawals. Endpoints of those
  transactions that name the account, or a swap through it, are dropped so the payment
  connects to the lane instead of a chip. Its details open beside Flow (`FlowBoxPanel`) and lead
  to Provenance's Accounts and swaps, where the account is edited.
- **Amounts.** Edges show the sum of the outputs they spend, in the column gap
  before the receiving box. Open ends (`openEnds`) and lane balances come only
  from coins a coin check found unspent; a coin with an unknown spend status
  makes a lane's balance unknown. The host formats amounts (`formatAmount`) in
  the unit chosen in the Flow toolbar, remembered in browser storage.
- **Following coins.** The fetcher says whether the node can be reached
  (`online`) and what it knows locally (`hasLocal`, `localSpender`), so a follow
  button that would need the node is disabled before the click; a follow that
  fails is reported beside its box.
- **Picking.** While connection scan targets are being picked, a Flow click on
  a workspace transaction goes through the selection's pick handler, like an
  Entities row.
- **Keyboard.** Explorer shortcuts are scoped to its element and ignore Ctrl,
  Cmd and Alt combinations, so app shortcuts such as quick lookup and save keep
  working with focus inside it.
- **Unknown is never unspent.** An outspend is unspent only with positive
  evidence (a current UTXO-set check or an unspendable script). An output of a
  confirmed transaction that is absent from the UTXO set is
  `{ spent: true, unknown: true }`; a failed or partial search, a missing entry
  or a short outspend array is unknown and stays expandable.
- **Network at the boundary.** `explorerNetwork` maps the workspace network to
  the explorer's `'mainnet' | 'testnet4'`; anything else shows a not-supported
  message instead of rendering.

Flow is a lazily loaded chunk with its own vendor group. Its focus state
(`useFlowFocus`) is session-only and never saved.

### Filtering, selection and batch edits

`GraphFilters` holds every user-visible dimension: entity type, label and tag
state, wallet membership, satoshi bounds, loaded spend and funding evidence,
bookmarks, focus hops, isolation and connected context. One filter set scopes
the Entities list, Flow's default roots and the listed-entities scan scope; it
is saved with the view. Membership dimensions resolve to
`includeIds`/`excludeIds` in the workbench using the tag and wallet-match
indexes; the domain filter never derives membership. `activeFilterChips` and
`clearFilterKey` back the removable chips in Entities. **Show connections** adds
one-hop loaded neighbours nonrecursively, respecting hiding and the path scope.

`useEntitySelection` holds selection mode and an ordered ID set as UI state,
cleared on workspace change and pruned only when entities disappear. `batchEdits.ts`
contains pure operations that return the same workspace when nothing changes,
canonicalize IDs and write only the targeted field; `batchMetadata.ts` wraps
them for wallet records with preserve-by-default semantics and affected counts.
One batch is one workspace update, one autosave and one Undo step.
`MetadataEditors` and `MetadataPopover` provide the shared quick editors used by
Wallet, Graph and the Inspector; `tagColors.ts` owns the 16 presets.
Single-record controls accept one entity ID. Batch controls accept an explicit
ID list, even for a batch of one, and retain their preserve-existing policy until
the user selects replacement. The label and tag variants share private forms
and the existing annotation operations. Wallet's `WalletMetadataFields` and
`WalletIconEdit` attach those single-record editors to their reading fields;
`BatchMetadataBar` exposes explicit batch scope and replacement controls.
The unused single-record toolbar has been removed. The batch toolbar owns one
open-editor state, including its icon palette.
`IconPickerControl` accepts that state and replaces capture-event coordination
between the toolbar and picker. The standalone `IconPicker` retains local state
and programmatic opening for Inspector fields. Both use the same trigger and
palette, with the existing focus and annotation operations.

BIP329 inspection, profile mappings, scope, budgets and atomic application belong
to the existing Annotations capability. `labels.ts` replaces immediate label
import/export with inspection and reviewed plans. App supplies options and applies
one metadata mutation; it does not sequence annotation, tag and wallet setters.
File decoding and projection run in cancellable, short-lived Web Workers.
Export's serialized content is the single source for download and both file
preview views. The UI decodes only the visible table page; the JSONL view uses
those exact lines in their original order. Export plans retain only changed text
for the separate original/exported review, replacing the former representative
metadata preview. Import issues distinguish protected existing text from values
already up to date, and carry the text comparison needed to explain preservation.
Conflict issues carry candidate text and origin for comparison before selection.
The reviewed plan retains its main-thread source references so application can
reject changed metadata or evidence and preserve unrelated current state.
The worker returns reviewed wallet-name changes instead of cloned wallet definitions;
App applies those changes to the original definitions and restores unchanged
annotation/tag identities. Annotation-only imports therefore retain wallet evidence
identity. Native text boundaries share Annotations' Unicode-safe clamp.
The transfer is bound to the existing unlocked session's fetch scope, including
same-ID reopenings. One completed plan supplies retained review content during
recalculation; only a plan for the current source and settings can be applied or
downloaded. Close releases both transfer and preview, and Retry uses the same
inspection/options with a fresh cancellable job.
Origins, profiles and transfer previews live only for the dialog; no persistent
per-account labels or alternative wallet-name source of truth are introduced.
Equivalent public key encodings share a canonical BIP32 payload identity while
explicit script-policy encodings still constrain wallet matching. Exported key
labels are opt-in, and wallet-name fallback is separate from explicit key labels.

## Wallet workbench

The product contract is [wallet-experience.md](wallet-experience.md). The existing
list/detail layout renders Transactions, Coins, Addresses, Counterparties and
Review. Sources/Destinations remain scopes under Addresses. `view.ts` owns
validated encrypted per-tab browsing positions, plus the automatic refresh
preference. Optional `tabs` entries load older `browsing`/`review` positions as a
compatibility fallback; subsequent presentation writes use only per-tab entries.
Background updates preserve inspected records and editors.

`walletRecords.ts` owns wallet-relative accounting from canonical scripts and
loaded prevouts. Missing/co-input evidence stays unknown. It exposes matching
inputs/outputs, signed net change, direction and whole transaction fee without
allocating collaborative fees. Shared `Amount` renders monetary values.

`walletReview.ts` derives annotation goals and finding assessments, grouped around
exact records. Transaction label, note or tag satisfies the purpose goal;
counterparty associations satisfy the separate sender/recipient goal. Neither
fabricates a judgment. Findings
enter through explicit subjects; broader evidence is not an assessment subject.
Encrypted decisions distinguish reviewed, cannot-identify, not-needed and later.
`walletReviewEvidence.ts` owns material support fingerprints. Changed support can
reopen attention while preserving the decision; routine dates do not. Migration
retains historical acknowledgments and establishes baselines only from eligible
validated finding support. Removing a wallet prunes its decisions, not reusable
counterparty identity or concrete associations.

The existing review generator also owns `address-context` goals, presented through
the new `address-description` reason rather than reusing legacy address
acknowledgments. Verified wallet addresses become eligible through reported history,
script-matching loaded/attached outputs or verified coin observations on either
derivation branch. One canonical address goal retains its transaction context but
groups under the address itself. Its support fingerprint represents the question
and stable network/script identity; more activity does not invalidate an explicit
address-purpose disposition. The address's own label, note or tag supplies context.
Coin context reuses that exact address subject through the existing bounded receipt
links, without copying metadata or satisfying transaction purpose. The saved decision
shape is unchanged; no second queue or completion state is added.

`WalletRow.walletAddress` reuses the verified prepared address record for list and
inspector derivation facts, branch filtering and Review presentation. View retains
an optional `addressBranch` choice separately in browsing and Review; the existing
Addresses selector combines it with the Wallet/Sources/Destinations scope. Missing
choices default to all branches, so older documents require no format migration.
Only account-relative paths are shown, with no inferred master origin.

`Counterparties/` owns identities and exact receipt/payment, address and output
association validity. `Annotations/` owns their ordinary human metadata through
`annotationReferences.ts`; chain entity references remain factual. Party names
never prove ownership. Exact association lookup is reused by review goals and
Wallet display/search. Entity removal distinguishes associations from identity
and reports concrete association consequences. `counterpartySelectionLinks` finds
editable links for one exact wallet-anchor group. `setCounterpartySelection`
changes that group's checklist selection or output scope atomically, preserving
other anchor groups and inherited receipt links. UI callers express the selection
without coordinating removals and additions. Persistence validates schema
version 8 and migrates earlier workspaces without replacing observations.

`CounterpartyPicker` keeps name selection and optional output assignment inside
one anchored popover. Its private scope editor holds unsaved choices locally;
Back/Cancel discard them and Apply uses `setCounterpartySelection`. The optional
`walletScripthashes` display input reuses prepared verified wallet scripts from
the inspector and row-action callers to separate wallet outputs from other
payment outputs. It adds no ownership inference, persistence state or review rule.

`walletRows.ts` links factual rows to exact goals/assessments. Context navigation
uses exact keys and transaction scopes rather than search. Decision mutation
deduplicates persisted keys. `WalletItemDetail` is the single inspector used by
factual and Review tabs. Its private frame owns evidence and transaction-flow
state; `WalletMetadataFields` owns the common reading layout and inline editors.
Transaction facts move into the header, with Metadata and independent Review
findings in two responsive columns below. Confirmations remain saved placement
observations; the inspector does not infer them from loaded block heights.
`RelativeTime` owns a disposable display clock, isolated from its containing
inspector, and uses the shared Formatting calendar-age helper.
Transaction flow remains in the same
private frame, starts expanded for transactions, and spans the content width
without an enclosing card. Addresses share the header and metadata/findings
styling, with account-relative derivation and activity in their own factual header.
Address balance uses the latest matching-network balance or UTXO observation in
`chainData`; zero is established by a successful observation, never by absent
loaded activity. `ChainData/observations.ts` owns the shared balance projection
used by Graph and Wallet. The existing address-evidence balance action accepts
an exact address for Wallet while retaining Graph's selected-address default;
both publish through session acquisition and the existing operation owner.
Coins and outputs share the same factual header and metadata/findings columns.
Coin dates come from exact matching address-UTXO observations; the existing
wallet-record block projection reconciles their heights with loaded timestamps.
Counterparty details use the same header/facts and metadata styles, with their
existing related transactions beside metadata. Their counts remain projections
of saved associations and wallet activity. No new persisted summary is added.
Values derive from annotations and exact association sources,
with no stored answer state. Automatically satisfied annotation goals disappear;
explicit decisions retain compact reopening controls. The separate factual and
review detail variants and single-record toolbar have been removed.
`WalletReviewInteractions` owns reusable field review indicators and the compact
independent checklist, plus the existing decision controls shared with batch
review. `WalletItemDetail` maps exact annotation goals to their editable fields:
record-local description goals attach once to Label, while relationship goals
attach to the matching sender/recipient or counterparty field. Other annotations
can still satisfy a goal through the existing Core rules. No answer state or
review mutation owner is added. Explicit decisions remain discoverable at their
field; automatically satisfied goals disappear.
One outer Review disclosure retains independent findings and linked review
navigation, with status icons and direct assessment actions per finding. Existing
decision controls supply the same outcomes in batch, inline and annotation-context
presentations. Annotation popovers put the preferred edit shortcut above a row of
alternative resolutions. Finding rows use concise presentation of saved analysis
classifications, with longer evidence in the existing help tooltip. No analytical
rule or stored finding is changed. The
field editor shortcut invokes the ordinary trigger in the same annotation row,
preserving the editor owner and exact association source. Popovers and tooltips
remain local UI state, not a second review-state source. Address/coin navigation
calls the panel's existing exact-key review operation. A focused review jump opens
its field context or the outer section; there is no nested disclosure per item.

`WalletReviewPanel` consumes its Wallet-owned `WalletNavigation` through
`useSyncExternalStore`. This replaces its individual tab, filter, selection and
trail states with one presentation owner and atomic navigation intentions.
`useRecordSelection` owns the shared range/toggle rules, reused by Wallet navigation.
The workspace controller retains Wallet navigation per wallet in a session map keyed by the
existing unlocked fetch scope, pruned on lock and wallet removal; Core Session
does not acquire UI types or navigation responsibilities. `walletNavigationFor`
owns lazy creation and reuse for both
mounted panels and external entries, so Graph bookmarks can enter Wallet before
its panel mounts. A counterparty handoff selects the current wallet's Counterparties
tab and identity through one navigation intention, clearing a search that could
hide it. Workspace owns the cross-workbench return point. Inspector links retain
canonical references and contextual jumps retain the origin and destination's
normal presentation, replacing any suspended temporary destination. The named
context return restores those positions directly, while inspector Back pops one
record. Both restore keyboard focus without
rolling back annotations or evidence. Only normal per-tab positions enter View;
temporary scopes, checked IDs, range anchors and return trails are not persisted.
Back labels derive from the subscribed immutable snapshot, not an implicit read
of the navigation instance. Wallet panel interaction tests use the app's React
compiler so memoization regressions are covered alongside state transitions.
Counterparty inspector activity uses prepared wallet transaction records and
review context regardless of the active tab, building its transaction projection
on demand when that tab has not already built it.
The panel resolves related wallet records from current rows and the verified
loaded output index. Navigation stores no chain-data snapshots. External or unavailable
records retain explicit Graph navigation. State changes keep the inspected record
available for reversal. Batch selection retains its existing exact related-row
shortcuts and preserve-existing metadata policy, including a batch of one.
Counterparties composes the same inline field and list/detail styles; category
drafts and removal confirmation remain local UI state. Its overflow menu retains
bookmarking and removal. Record links inspect records, while checkboxes and modifier
clicks retain batch selection.

`walletRelationships.ts` continues to project observed one-hop addresses using
raw scripts and loaded prevouts, excluding wallet scripts. Histories do not prove
direction or ownership. `useWalletCounterparties` resolves missing source inputs
in bounded batches. `walletSelectionIndex.ts` shares snapshot indexes.
`reviewCategoryDefinitions.ts` owns filter copy and order; `reviewCategories.ts`
owns OR matching and counts. Session-owned Refresh runs default wallet analysis
when its inputs change and retries failed tools. Wallet has no separate scan
controller; custom scopes and tool options remain in the Analysis workbench.

Each unlocked session owns `WalletPreparationCache`. Immutable references
invalidate dependent indexes, relationships, goals and coin projections, including
counterparty context. Workbench changes do not. Warm returns reuse prepared
results. Transaction/address accounting and material finding support survive
human context edits; chain snapshots and derivation anchors invalidate them.
Finding support includes every wallet for wallet-intersection evidence. Checked
and unchecked review projections are prepared only when requested. These are not serialized; locking disposes them, while save failure keeps
the unlocked session. There is no second metadata store, findings collection or
operation runtime.

## Provenance

`src/Core/Workspace/Provenance/provenance.ts` derives, on demand, where each
wallet output's value came from across all wallets in the workspace. The user
labels only inflows (sender counterparty, KYC/noKYC tags) and outflows
(recipient); one pass in height and spend order carries the union of sources
and tags through internal transfers, adds pseudo-sources for co-spent outside
inputs and missing funding data, and reports contamination events, per-source
reached recipients, labelling worklists and current coins. It reuses verified
wallet scripts, previous-output resolution, counterparty association lookup,
tag membership semantics and Wallets' coin reconciliation. It persists nothing
and adds no schema: results are a pure function of the snapshot, inherited
context rather than proof of ownership, and missing evidence stays unknown.
Rules and the editing paths are in the module README.

The Provenance workbench lives under the Wallet area because it edits through
Wallet's counterparty picker and the shared tag editors; it is a fourth
workbench because it spans all wallets rather than one. Its selection is not
saved (the view reopens in Wallet) and Graph's provenance highlight is
session-only, so neither adds view schema. One snapshot cache shares the
result between the workbench, Graph and Wallet records; a worker was rejected
because cloning the result costs more than deriving it. Wallet review treats
moves between workspace wallets as answered by inheritance.

**Ramps and bridges (decision).** On/off ramps are described on the
counterparty, not in a new record: optional `rampKind` and `platform` fields
on the version 8 definition, so older documents load unchanged and no
migration or version bump was needed. A counterparty's default KYC/noKYC class
is not a third field; it is written as the counterparty's own `party:` tag,
which provenance already inherits, so there is one source of truth for the
class. Fiat records gained optional fee, method, trade date, reference and
evidence fields; evidence keeps only a name and a browser-computed SHA-256,
never the file. Since version 9 they are trades (below).

Value that returns off-chain keeps provenance through bridges. An
`own-account` counterparty is a pool: its withdrawals inherit the union of
every deposit up to their block height. This is deliberately conservative
until lots or account ledgers exist; FIFO is out of scope and will be an
opt-in layer. A withdrawal from a KYC venue stays KYC because the venue knows
the address, and noKYC deposits to a KYC counterparty are reported as
disclosures rather than as mixing. A deposit into an own account is not a
recipient its sources reached; it is reported separately as a deposit. Swaps
and pegs are not pooled: a `swap-service` counterparty (Boltz, SideSwap) has
no usual class, and the user confirms 1:1 or N:M links in
`annotations.bridges`, the only persisted bridge state (pools need none).
Wallet Review treats an inflow a link or an own-account withdrawal explains,
or one from a confirmed own wallet, like an internal transfer and does not ask
who sent it. Candidates are ranked by fee band and time but never
linked automatically, keeping human annotations separate from heuristics.

The engine stays one pure pass. `bridgeProvenance.ts` plans the extra
ordering edges (a bridged inflow after the outflows it inherits) and resolves
pooled and linked profiles through a small interface over the engine's
internal profile type, so `provenance.ts` changes only at the inflow and
outflow steps and the topological order. Pools keep running unions in rank
order, shared by later withdrawals; with no own accounts or links the step is
inert and the 5,000-transaction budget is unchanged. Cycles created by
inconsistent links resolve as missing data, as spend cycles do.

### Lightning pools, transfers and round trips (decision record)

A Lightning account stays a pool, but entries can now be explained. Saved in
`lightning` (schema v11): `settings.ignoreBelowEur` (0 = off by choice;
absent = never chosen, treated as off; the first ledger import writes 100),
`explanations` (a sender for a receipt, or a recipient or
`sentToSomeoneElse` for a payment) and `transfers` (user decisions only).
`Lightning/transfers.ts` derives own transfers by a ladder: equal payment
hash on two accounts counts without a click (exact evidence, rejectable);
equal amount within 10 minutes, unique both ways, needs one click. Anything
else is manual. A derived hash match is never stored, only its rejection.
For v10 ledgers a hash pair stays pending until an import adds an entry on
either participating ledger or the user accepts a review of the proposed
transfers and affected FIFO trades. Adding an unrelated ledger or importing
only duplicates leaves the proposals pending.
Provenance carries the paying pool into the receiving one along confirmed
transfers in event order. Explained receipts are sources; an own-account
sender or recipient acts as a transfer. Payments under the threshold (EUR
value at the entry's time, fee excluded; no price means never small) ask
nothing and add no class but count in balances; when small receipts exceed 5%
of what entered the account, withdrawals carry a `small-receipts`
unclassified source. Removing a ledger keeps settings, explanations and
transfers, so a re-import with the same entry IDs restores them.

Round trips are `BridgeLink`s with a `medium` (monero, other-asset, ecash,
custodial, other), an optional name and tag, `inherit: false` for "do not
inherit" (inherit is the default and is not stored), and Lightning entries as
link sides. Either member list may be empty as long as the side has one
member. `Annotations/roundTrips.ts` owns the edits; they re-derive the
`asset-swap` tax suggestions.

### Outside payments (decision record)

`trades.fiatPayments` stores fiat payments made or received outside an
exchange (status open, matched or dismissed; `tradeId` exactly when matched).
Bank readers in `FiatPayments/import/` (camt.053, Revolut, preset and mapped
CSV, paste) run in the browser, refuse XML document type declarations, and
have no field for IBAN, BIC, owner or balance; only ticked rows are saved.
`FiatPayments/matching.ts` is pure and offline: it collects candidates from
loaded on-chain, Liquid and Lightning activity, leaves out what a trade
already records, swaps, CoinJoins and own transfers, and scores by log-odds
with named factors (premium against the local price series, settlement window
and rail per platform profile, escrow shape, Bisq 1 deposit). Without a local
price for the payment date it returns `no-price` and never fetches one.
Confirming writes a `bank-match` trade and marks the payment matched in one
edit; undo reverses both. Rejected candidates are stored by a `btc:`,
`liquid:` or `ln:` key.

### Buys & sells (decision record)

**Context.** Fiat values were per-transaction records keyed by `tx:<txid>`.
Users also buy on exchange accounts, meet for cash before a payout is
visible, and need a ledger, totals, cost basis and tax-tool exports. A second
store beside the fiat records would have given a purchase two sources of
truth.

**Decision.** `src/Core/Workspace/Trades/` owns a `trades` collection in the
version 9 document: `entries` (trades), `venueAccounts`, `paymentAccounts`
and `settings.costBasis`. A trade is linked to a transaction (`txid`), booked
on a venue account (`accountId`), or neither; kind, BTC amount and date may be
left to a linked transaction. The version 8 to 9 migration turns every fiat
record into a trade linked to its transaction with a deterministic UUID built
from the txid, converts a BTC fee from BTC to sats (the unit `TradeDraft`
uses) and validates records with the version 8 rules first, so malformed data
fails as before. `transactionTrade.ts` is the per-transaction view the
existing trade details editor reads and writes (`transactionFiat`,
`setTransactionFiat`), so Provenance, Wallet and the inspector edit the same
trade. Removing a transaction drops a trade that is only its fiat record and
unlinks any other trade, which then asks for a link again.

A venue account is a record pointing at an `own-account` counterparty rather
than a parallel pool. On-chain deposits and withdrawals are the pool members
provenance already derives for that counterparty; confirming a withdrawal's
match (`linkTradeToTransaction`) writes the trade link and assigns the account
as the inflow's sender in one update, so the existing pool carries the
account's class. The account's balance and class (`venueAccountSummaries`) are
derived from trades plus the pool, counting a linked movement once.

`ledger.ts` derives the rows; "?" (`issues`) means missing information and
"!" (`warnings`) a contradiction, matching the app's markers. Matching
(`tradeMatching.ts`) only suggests: reported txid, then address, then amount
(optionally less the BTC fee) within -1 h to +72 h. German FIFO
(`pooledFifo.ts`) runs over one pool for all bitcoin from the recorded buys,
sells, BTC credits and BTC fees; deposits and withdrawals are ignored unless a
withdrawal is marked `sentToSomeoneElse` (a disposal at the market price), and
same-time bookings keep their import order. Deposits, withdrawals and their
BTC fees never enter it. Questions never block the result: a booking without a
EUR value uses the market price until the user confirms or enters a value, and
sats sold beyond the recorded purchases cost 0 within one year until the user
enters the purchase or accepts cost 0. The moving average uses `computeLots` (`lots.ts`), an Austrian
moving-average engine after rp2's method with a pool per venue account and one
for the wallets; `ledgerLots.ts` feeds it trades, uncovered pool movements and
unrecorded inflows and payments with unknown cost or proceeds. Unknown cost
basis stays `undefined`.
The one-year flag counts by calendar (sold after the first anniversary).
Prices are an optional `priceAt(date)` input to the ledger, totals and charts;
the workbench builds it from the cached EUR series in `view.prices`
(`seriesPriceAt`), and a price implied by an entered premium wins, as in
`resolvePrice`. Refreshing or importing prices stores a series with
`withPriceSeries` outside the undo history, since it is disposable public
data. The collapsed **Trades overview** and **Tax** sections are presentation in
`view.trades.collapsed`, optional within version 9 and also written outside the
undo history. The Import CSV dialog hands reviewed drafts to `addTradeDrafts`, one
undo step; `findDuplicates` (`import/registry.ts`) is the only duplicate rule,
used by the preview against `ledgerTradeIdentities` and by `addTradeDrafts`,
which keeps duplicates the user chose in the review and reports rejected rows.
Export columns follow Kassiber's generic import reference and dali-rp2's
manual reader indexes; both are pinned by tests. Charts are
plain SVG with `@visx/text`; no dependency was added.

**Consequences.** The workbench state other than the cost basis method is
session-only and reopens in Wallet, like Provenance. Exports are plain text,
warned as unencrypted, and never contain IBAN digits. German FIFO reports allocate sale proceeds to acquisition lots, group by Berlin civil year, and carry unresolved ledger items into affected years. The sales list starts from dated ledger entries and joins the FIFO slices by sale ID,
so skipped bookings remain visible. An explicit or uniquely matched venue transfer travels with the
quantity moved through the lot queue. This keeps the statement references attached
to the correct portion when one purchase is split across locations. Annual totals,
sale details and transfer paths are derived from the workspace. Automatic matches are recalculated from the statement evidence. A user can exclude a booking from matching. Unknown deposit origins and credit bases follow the consumed lot into its disposal year. Austrian old holdings are not modelled.

An imported debit can include a recorded BTC fee. A uniquely matched deposit determines
the principal used by the ledger while the original withdrawal and fee remain available
for inspection. Amount and time alone supply a suggestion that the user can confirm.
For an isolated ambiguity in FIFO order, the report compares both admissible orders
for the connected inventory. It tracks uncertainty in an individual sale even when both
orders give the same annual holding-period totals.

### Black boxes (decision record)

**Context.** Users keep bitcoin in places the app cannot watch: exchange
accounts, Lightning wallets (Phoenix, Wallet of Satoshi, Breez, Zeus, Strike),
Liquid wallets (Aqua, Green), ecash mints and other custodial wallets. Two
concepts already described them: the `own-account` counterparty (a provenance
pool) and the venue account in Trades, which points at such a counterparty.
Users want one view per account with a balance, a net outcome and room for
the balance the account itself shows, and Flow will later draw each account
as a lane.

**Decision.** A black box is an `own-account` counterparty, plus any
counterparty a venue account points at. The counterparty is the single record
every such account has, so it owns the new optional fields: `boxKind`
(`exchange`, `lightning`, `liquid`, `ecash`, `custodial`) and
`balanceChecks` (`{ date, sats, note? }`, one per day). A venue account only
adds trades. An absent kind is derived when read (`blackBoxKind`): the kind of
the template the name starts with (Phoenix and Wallet of Satoshi: Lightning;
Aqua and Blockstream Green: Liquid; Kraken and Bitpanda: exchange), else an
exchange when trades are booked on it, else custodial. Both fields are optional
on the version 9 definition, so older documents load unchanged and no version
bump or migration was needed; ramp edits and renames keep them. A confirmed
link (`annotations.bridges`) may name the account its value sat in between
(`viaCounterpartyId`): provenance still follows the link exactly, and the
account counts the linked payments as deposits and the payouts as
withdrawals. Removing the counterparty keeps the link without the account.

`Trades/blackBoxes.ts` is the pure derivation. It takes the movements the
venue account summary used to collect (trades booked on the account, pooled
payments and receipts that no trade describes, now also links through the
account), applies the recorded balances and derives the balance series, in,
out, net, fees, spent and received inside, the class (the venue's own class
combined with every deposit's, as before) and issues. `venueAccountSummaries`
is now a projection of it, so the Trades balance, lots and the black box view
share one computation. Between two recorded balances the movements run from
the first; the difference to the second happened inside. A receipt inside is
placed at the start of its stretch and a payment inside at its end, the
placement that keeps the balance from going below zero. If it still does, the
earlier balance is flagged `overdrawnAfter` (or the box
`withdrawal-before-deposit` before any balance), never silently clamped.
Lightning channel opens and cooperative closes are assigned with the existing
counterparty links (`assignOwnAccountTransaction`), so pools need no new
record and nothing is detected automatically.

`blackBoxLanes(boxes, colors)` is the stable interface for Flow: one lane per
box (`box:<counterpartyId>`, label, kind, colour, class, `incomplete`), events
placed in time with direction (`in`, `out`, `inside`), signed sats, the balance
after each event and the txid that ties it to a wallet lane, and a one-line
summary. Colours come from the caller (`blackBoxKindColors` in App), as tag
colours do.

The non-graph view lives in Provenance, **Accounts and swaps**, because
provenance is what the boxes explain and its link rows edit `viaCounterpartyId`;
Buys & sells keeps its venue account cards and links there.

**Consequences.** Internal Lightning, Liquid and ecash activity stays
invisible; recorded balances are the only way to account for it, and a
balance reads as net inside activity, not as gross payments. A Liquid box can
be opened later: with Liquid watch-only support (a CT descriptor such as
`ct(slip77(...),elwpkh(xpub/<0;1>/*))`, which Green exports), its L-BTC
movements become loaded observations, peg-ins and swaps can be matched to
their Liquid side, and a box would then derive inside movements from those
observations instead of from recorded balances, keeping the same lane and
event interface.

### CoinJoin detection

`src/Core/ChainData/coinJoin.ts` is upstream am-i-exposed's structural CoinJoin
check (MIT, re-vendored with attribution): Whirlpool, Wasabi 1.x, WabiSabi,
JoinMarket with its participant arithmetic and generic equal outputs, with the
Whirlpool tx0 excluded. It lives in Core rather than the vendored explorer so
Provenance and the Flow explorer share one detector without Core importing App;
the explorer's `analysisStubs.ts` converts its transactions and delegates.
Stonewall shapes are left out because a Stonewall is usually built by one
wallet and two equal outputs are too common to stop a trace at. Provenance's
`likelyCoinJoin` used to mean three equal outputs and two outside inputs; it now
means the detector matched (with at least one outside input), which drops
batches whose change returns to an input address and names the kind.

### Possible own wallets (decision record)

**Context.** Users move coins between their wallets through addresses no
workspace wallet derives (old devices, wallets never added, Lightning
nodes). Provenance then shows a payment and an unlabelled inflow instead of an
internal move, and labels stop propagating.

**Decision.** `Provenance/possibleOwnWallets.ts` (Tier 0) walks forward from
every outside output a workspace wallet paid, through loaded spenders only, to
a transaction that spends into or out of a wallet, over at most three
intermediate addresses. It never fetches: forward search is free locally
because the spender index is built from loaded inputs. Transactions with more
than 20 inputs, more than 10 outputs or a CoinJoin shape end a path.
Intermediate addresses are grouped with union-find over co-spending (spent by
one transaction) and forwarding (consecutive hops). Forwarding into an address
that addresses of several co-spending groups pay does not join them: a shared
downstream address, such as a service collecting payments, says nothing about
who owns the recipients upstream of it. Such an address stays on the paths but
belongs to neither cluster, so suggestions never overlap. Each cluster gets a
log-odds score from a prior of -1.5 plus visible factors: forwarded in full
within fees (+1.5), all inputs traced to known wallets with nothing else
received, only together with full forwarding (+2), the source wallet's script
type (+0.5), forwarded within 6 blocks (+0.5); an outside input joining (-3,
the path stays as a mixed edge), value leaving a hop to outputs that are
neither own nor on the path (-3: payments, batch payouts, refunds), a spend
with own inputs that also pays an outside output (-3, payjoin-like), inputs
that are not loaded (-0.5) and a round amount paid in (-2). Without full
forwarding a lone path stays below 50%; a clean sweep scores about 95%. A
hypothesis, never proof.

Only decisions are stored, in the optional `annotations.ownWallets` (version 8,
no migration, encrypted with the workspace), each with its addresses and keyed
by the smallest one. Suggestions are recomputed and memoised on the snapshot
like provenance (`usePossibleOwnWallets`). A suggestion sharing an address with
a rejected decision is hidden, so a rejection survives re-detection after more
history loads, including when a later grouping splits the decided addresses
into several suggestions; confirming merges overlapping decisions. A confirmed decision
enters Provenance through one call (`Provenance/unknownWallets.ts`) that adds
its scripts to the own-script set as the pseudo-wallet `unknown:<key>`; a script
a workspace wallet already derives stays with that wallet, and pseudo-wallets
never become counterparty subjects. Unconfirmed suggestions do not change the
computation. The hook is isolated so other own-script sources can sit beside
it. It runs before facts are built, so every later step, bridges included, sees
the same own-script set: a payment into a confirmed unknown wallet is internal,
never pooled, never a link candidate and never a recipient question. Bridges
and own wallet decisions are independent annotations that persist and validate
side by side.

**Rejected alternatives.** Storing suggestions would go stale whenever chain
data changes; keying decisions by a hash of all members would lose a decision
whenever the cluster grows. Running detection inside `computeProvenance` would
couple two independent results and slow every recomputation.

**Later tiers.** Tier 1 and Tier 2 are the deep search below.

### Possible own wallets deep search (decision record)

**Context.** Tier 0 sees only loaded transactions. A transfer from wallet 1
through two addresses of a forgotten wallet to wallet 3 stays invisible when
only wallets 1 and 3 are added, because the middle transaction was never
loaded. Finding it needs requests to the user's node, so it must run in the
background, stay bounded and never turn fetched data into workspace evidence
by itself.

**Decision.** `Provenance/possibleOwnWalletsDeepSearch.ts` searches backward
from inflows: input txids and Core verbosity-2 prevouts make the parents of
outside inputs free to name, so each level costs one `getrawtransaction` per
new parent. It goes up to a chosen depth (1-4, default 3), checks a loaded
ancestor one level further for free, and ends a path at the Tier 0 stops
(CoinJoin, coinbase, more than 20 inputs or 10 outputs). Address history size
is not used as a stop: knowing it costs an Electrum history request per
address, more than the transaction it would save. A run is bounded by a
request budget (default 3,000, failures count) and a per-level fan-out cap of
1,500. Forward search needs spender lookups, so Tier 2 runs only when the node
reports a spender index: outside outputs of wallet payments go to
`gettxspendingprevout` in batches of 200 through a new index-only
`read.indexedSpenders`, and only spenders that meet an unexpanded backward
parent are downloaded, which keeps the forward hop at a handful of batch calls.
Without the index the hop is skipped and the run summary says so; the
Electrum history fallback of `read.spending` is deliberately not used.

The result is context, not evidence. `findPossibleOwnWallets` takes it as an
optional argument and treats it exactly like loaded transactions, so scoring is
unchanged and a fetched path scores as it would if loaded; paths through
context are flagged and may be longer, up to depth plus one or two hops.
Confirming such a suggestion admits its path transactions through
`observe.transactions` together with the decision, using that method's new
`edit` option, so it is one Undo step.

Execution follows the wallet scan queue: one job per unlocked session
(`App/.../possibleOwnWalletsDeepSearchJob.ts`, owned by
`usePossibleOwnWalletsDeepSearch` in `useWorkspace`), beside the foreground
operation, with reads at background priority so the scheduler's navigation
reservation stays intact. It makes no workspace edit while it runs; the
result is one non-undo edit at the end. Pause aborts requests in flight, keeps
the search in memory and also saves a compact checkpoint (txid lists and links,
at most 5,000 ids per list and 512 KiB), bound to a fingerprint of the wallets;
a larger search resumes only within the session, and a changed set of wallets
restarts it with a notice. A lock or reload during a run, without Pause, loses
that run; a new search reuses the kept transactions.

The workspace stores `deepSearch` beside `chainData`, not inside it: the
search's transactions are not loaded evidence, must not reach Graph,
Provenance or analysis, and need their own bound. It holds transactions with
6+ confirmations (immutable) and the last run's path transactions, LRU-capped
at 5,000 transactions, 150,000 inputs and outputs and 4 MiB, plus stop records,
the last run summary and the checkpoint. `assertWorkspaceBudget` checks the
counts on every edit. The field is optional within schema version 9 and needs
no migration. History carries it through Undo like scan results. The session
also keeps up to 10,000 immutable transactions in memory, since the transaction
scheduler deliberately has no resolved cache. The hosted build has no node of
its own and keeps the search off, so the panel is disabled with a self-hosting
hint.

**Measured cost.** On the synthetic chain of 1,000 hidden three-transaction
transfers (3,000 fetches, all found at depth 3 plus the free check), the search
itself takes about 0.4 s against an in-memory node and the derivation over
3,000 loaded and 3,000 context transactions about 0.3 s (vitest perf test).
Real cost is dominated by node round trips at three concurrent background
requests.

**Rejected alternatives.** Admitting fetched ancestors into `chainData` would
bloat the workspace with unrelated history and make every heuristic treat it
as evidence. Running the search inside the connection-scan worker would reuse
its budgets but not its single-source, four-front model. Writing checkpoints
during the run would break the one-edit-per-run rule and the autosave
pattern for a nice-to-have.

## Analysis

`analysisTools` in `src/Core/Workspace/Analysis/analysis.ts` is the public registry view.
`toolRegistry.ts` composes one file per tool and owns functional scan order;
`toolGroups.ts` separately owns filter grouping and display order, so presentation changes
do not change execution. A tool declares metadata, source reference and typed parameters;
`analyze(workspace, transactionIds?, options)` returns findings, scope,
summary, coverage and a no-match explanation. Findings carry a stable identity,
algorithm version, explanation, explicit factual subjects, affected evidence
nodes and supporting transactions.
Tools are pure and make no requests. `analysisScan.ts` resolves the selected
transaction, output, address or wallet (or the whole workspace) into loaded
transaction IDs and runs the registry with independent reports and cancellation
between tools. Exclusions survive reruns only with matching support. Analysis
compares each finding's relevant inputs, outputs, resolved previous outputs and
wallet bindings. Observation timing or another confirmation alone does not
invalidate a structure-only finding. Session history carries accepted observation
deltas through Undo and Redo while preserving user-owned membership. See
[analysis-heuristics.md](analysis-heuristics.md).

The workbench mode (`wallet`, `graph`, `analysis`) is an encrypted view field.
Graph stays mounted while hidden so Flow keeps what it has expanded.
Analysis controls and reports live in a Workspace-owned map pruned on lock or close.
Workspace navigation distinguishes a direct workbench switch from a contextual
handoff and return. A handoff keeps one transient return point containing the
origin workbench and focused control. The destination workbench resolves its own
semantic entry target, such as Graph's stage or Inspector, without exposing its
DOM to Workspace. Show and Isolate promote compact Graph context before
selecting and then focus Flow on the selection; when several transactions are
shown, Flow starts from all of them. If an outpoint has no loaded creator,
navigation opens a supporting transaction and says so rather than fetching.

## Connection scans

`src/Core/Workspace/ConnectionScan/connectionScan.ts` runs in the worker beside
it. The same concept owns live/retained run models, result classification,
identity, deduplication, support retention and endpoint rechecks. Graph consumes
these rules rather than maintaining separate copies. Automatic
scopes (`connectionScanNeighbours.ts`: breadth-first over loaded
creates/spends links, up to 1,000 nearest nodes; the listed entities, saved as
`visible`; all workspace entities, saved as `added`) and custom picks
(`App/Workspace/Selection/connectionScanTargets.ts`: exactly the picked transaction/outpoint IDs,
deduplicated, source excluded, at most 1,000) freeze their targets and the
loaded-link baseline before the run. FIFO fronts alternate source and target
admission per requested direction, with up to four neighbour lookups in flight.
Ready responses are applied serially; a front finishes its current breadth level
before advancing deeper, while other fronts remain free to progress. The worker
bridge reserves transactions against one shared run budget, including overlapping
requests and failed lookups. Pending transaction and UTXO lookups are deduplicated
within the run and aborted on completion. Exhausting the transaction budget stops
admission while allowing already-admitted lookups to finish within the deadline.
Shared ancestors/descendants join
same-direction walks at a meeting point. Automatic connections must add an
observed edge and, for targets in the source's component, retain a distinct
existing route (bounded to 8 transactions) so Add closes a loop; merely loading a
known creator is not a finding.

Defaults are 3 hops, 200 transactions, 30 seconds and a 1,000-branch boundary;
hard limits are 8 hops, 1,000 transactions, 60 seconds, 1,000 branches, 1,000
targets and 50 results, with at most 10 endpoint and 10 evidence-problem paths
per run. Time and depth limits produce a run-level reason, never cards.
Run details show grouped connections found and optional deepest transaction-hop
distance reached from either search side; older saved runs omit unknown depth.
`connectionScanFetch.ts` reuses loaded evidence and the scheduler's background
priority. Downstream indexed spender requests collect up to four exact outpoints
over a 2 ms window, validate the returned evidence against the requested points,
and distribute each spender and unresolved point to the matching lookup.
Candidates beyond the shared budget are skipped without discarding admitted
spenders from the same batch. Script
histories share pending and completed requests by script hash within this run;
failed requests are evicted for retry. This transient lookup state stays in browser
memory and is discarded with the run. An unspent endpoint needs a validated
`gettxout` observation with
creator proof; coinbase and OP_RETURN endings need the actual script bytes.
Typed error codes separate outages from local failures and no upstream text
enters a result.

Core `ConnectionScan/updates.ts` upserts runs in stable order; its record rules deduplicate paths
across runs by source, kind, endpoint, meeting point and directed path
(reconnections by undirected edge union). The encrypted collection is bounded
to 20 runs, 50 results each, 200 extra path transactions and 2 MiB; hitting a
bound rejects the write instead of evicting. Frontier and transport state never
enter the schema. `ConnectionScan/connectionScans.ts` owns the run and collection schemas;
the same validation is reused for live writes and imported documents.
Custom targets are picked through the selection's pick handler, from Entities
rows or Flow clicks on workspace transactions.
Graph `connectionScanAddition.ts` plans Add and Add prefix as one
Undo step using existing membership APIs, and Flow then starts from the added
path's transactions; `connectionScanActionEvidence.ts`
fetches at most 20 missing transactions per action with a 30-second deadline;
`connectionScanRetry.ts` rechecks one endpoint under the original bounds without
resuming traversal. Interrupted runs restore as interrupted, never as jobs.
Regression suites and an independent path oracle are described in
[connection-scan-testing.md](connection-scan-testing.md).

## Smaller contracts

**Amounts.** `amountFormat.ts` renders integer satoshis (number or bigint) as
BTC with eight decimals grouped 2/3/3 by thin spaces; `Amount.tsx` adds tabular
digits and the sats tooltip. Nothing else formats money. Fee rates stay sat/vB.
See [references.md](references.md#product-direction).

**Transaction metadata.** `TransactionBlockTime.tsx` provides explicit block,
separated block and timestamp variants, with named fee variants. They compose
one private markup frame rather than combining display-mode flags. Status,
timestamp and fee interpretation remain in their existing display helpers.
Missing timestamps stay absent, and incomplete fee evidence stays unknown.

**Tags and wallet matches.** `tags.ts` indexes tag membership (canonical
transaction/output/address references, address members projecting onto loaded
outputs) and wallet-script matches (raw script over decoded address;
transactions associated through matching outputs or loaded prevouts, never a
heuristic). Both are presentation inputs and do not touch annotations.

**Panels.** The workspace persists the left and right tabs and collapse state
and the mobile panel choice under `view.panels`; the toolbar's combined action
changes only the two side panels. A selected unknown outpoint may hydrate its
one missing creator; navigation never changes panel presentation to trigger data
loading. Transaction connectors in the Wallet detail are decorative cubic curves
owned by `WalletReviewFlow`.
Wallet measures its independent lane scrollers, observes paging and annotation
changes, and uses vertical curves when the detail container stacks its lanes.
Geometry stays transient; neither workbench shares a layout coordinator or stores it.
Wallet flow cards are informational and retain exact copy actions. Their Graph
handoff stays in the enclosing detail disclosure header. Wallet's transaction
card arranges the existing status, timestamp and fee projections independently,
so an absent block timestamp cannot hide a known fee. The flow component no
longer consumes wallet names, active-state help or Graph navigation callbacks.
`WalletReference` exposes the existing responsive identifier expansion for flow
inputs/outputs; local card styling uses available width while retaining the
suffix and copy action. Other reference callers retain their compact display.
Arrows express input/transaction/output relationships, never ownership or an
input-to-output allocation. CSS rails, branches and endpoint caps are removed.
The Inspector derives selected transactions and their loaded relationships through
`relatedTransactions.ts`. Sources are in [references.md](references.md).

**UTXO status.** `useUtxoStatus` binds an abortable `gettxout` (with mempool)
to workspace, network and outpoint; results are timestamped, cleared on
selection change and never written to the workspace. See
[spender-index.md](spender-index.md).

**Legacy synthetic workspaces.** A persisted legacy `demo` flag only stops
previously saved synthetic IDs from reaching upstreams. New workspaces are
created empty with `demo: false`.

**Guided tour.** `src/App/Help/steps.tsx` lists steps with stable IDs,
copy, target selectors, fallbacks and optional `when` predicates; order is the
array order. `useTour` owns first-use admission and scopes the active topic to
the current workspace visit. Switching workspaces or returning home dismisses
the tour without resuming it on return. The origin-local seen flag records the
first automatic offer; manual starts remain available. Workspace presentation
reset does not close the tour, so first use is independent of effect order.
`GuidedTour.tsx` overlays a measured spotlight and never launches
scans or edits data. Add a `data-tour` anchor and a step; test direct jumps,
missing targets and narrow viewports.

**Password dialogs.** Create, unlock and import use explicit buttons and Enter
handling rather than form submission, with autocomplete off, to reduce browser
save-password prompts. No guarantee is claimed. See
[encryption-and-storage.md](encryption-and-storage.md#password-dialogs).

## Verification boundaries

`npm test` covers protocol and security boundaries, derivation and encryption,
domain behavior, persistence coordination and scheduler/worker contracts with
synthetic or public fixtures. `npm run build` proves types and bundling. Push
and PR CI run these plus formatting, portability and license checks; no
browser is launched.

`tests/integration/devWorkers.test.ts` also exercises the real Vite development
transforms without a browser. It checks every worker's transitive source imports
for React instrumentation. React Compiler and Fast Refresh target JSX and `use*.ts` hook modules,
not all of `App`: pure App-owned helpers can also run in workers. The test guards
hook compilation coverage so the narrower filter cannot silently drop existing
memoization. Production builds and SSR tests alone do not cover this
development-only boundary.

The transform checks use a temporary dependency cache separate from development
sessions. React's Vite plugin still adds optimized runtimes when the checks
disable discovery; sharing the normal cache would replace a running server's
Flow dependencies. A second real Vite server verifies that its deferred
`@visx/text` request remains available after the checks optimize React. Both
test caches and the loopback listener are removed when the suite finishes.

Release verification adds `npm run test:production`: HTTP checks of built
assets, CSP and security headers and network discovery, then a narrow browser
run of the bundled encryption worker under production CSP, the Flow view, and
encrypted save/reload/unlock/export of a synthetic workspace. `npm run test:e2e`
is a deliberately small smoke suite (the app renders, a workspace opens and
shows Flow and its entities).

None of this establishes visual usability, live upstream health, complete
wallet coverage or mobile performance. Those need explicitly scoped browser QA
and read-only checks against real services (`npm run test:live`).

## German FIFO over one pool

**Decision.** German FIFO runs over one pool for all bitcoin, and its questions
never block the result. Per-wallet and per-account queues needed the user to trace every
deposit to its source withdrawal and to confirm booking orders; for private
holdings that effort rarely changes the result and blocked the report. The pool
takes only buys, sells, BTC credits and BTC fees from the imports, plus trades
whose `source` records a user confirmation (schema v11): `bank-match` while
the trade stays matched to the same Bitcoin or Liquid transaction or Lightning
entry, `tax-confirmed` for a
trade typed on a transaction, `lightning-payment` for a payment explained as
sent to someone else, and `asset-swap` for each payment of a round trip
through Monero or another asset (market price out and back; none for ecash or
custodial).

`WorkspaceStore.patch` reconciles each changed document before publishing it,
including on open and after restoring history. The optional `trade.taxEvidence`
keeps the original confirmation when its effective `source` leaves FIFO.
A bank match with a returned security deposit keeps the gross payment in
`matchedSats` separately from the traded amount. The Bisq import itself
provides the booking evidence. A reported transaction ID is a suggestion.
Both sides of a confirmed Lightning transfer are excluded. When a payment
becomes part of an asset swap, confirming the new leg reuses the sale.

Ignored and unanswered Lightning payments stay outside the
pool and are reported per Berlin year in one method line; a withdrawal
counts only when the user marks it `sentToSomeoneElse` (a per-trade field on
the version 9 record, optional, so no version bump or migration), and a
rejected address decision counts the same way unless the trade says otherwise:
`true` is sent to someone else, `false` keeps it the user's over that decision,
and only an absent field falls back to it. The Buys & sells checkbox shows the
effective state and writes `true` or `false`. A buy, sell or BTC credit without
a EUR value is a question; the calculation uses the market price meanwhile and
marks the affected years. The answer is stored on the trade with an optional
`fiatAmountSource` (no version bump), which freezes the value for the tax record
when the price series changes. A sale beyond the recorded purchases is a warning
with a question; the answer is a manual buy (`source: 'manual'`) or the optional
`uncoveredAcknowledged` on the sale. Deposits and withdrawals play no role,
including their BTC fees and separate fee bookings for them. A separate fee
booking counts only as a trade's own fee, tied by the trade's account and exact
time or by its reference; one tied to no buy, sell or credit is left out with an
`unlinked-fee` note, since the pool counts no fee beyond the trades' own.
Ties keep the position in `trades.entries`, which is the import order. Gaps are
resolved conservatively and listed as notes. The earlier exchange history
declaration (`exchangeHistoryDeclaration`) and deposit funding answers
(`depositFunding`) still parse so older workspaces load. Nothing reads them, and
saves keep them unchanged so earlier answers are not lost.
