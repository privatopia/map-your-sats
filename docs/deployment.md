# Deployment

Map Your Sats is a single-user workbench with a small, stateless server. The
server serves the app and forwards read-only requests to your Bitcoin Core
node, Electrum server and, optionally, mempool instance. It has no database and
no login. Run it on a trusted machine or network, or behind your own
authenticated HTTPS reverse proxy. Public or shared hosting of the server is
not supported.

Workspaces live in the browser and in the encrypted files users export.
Workspace names are public metadata; everything else is encrypted. Keep
encrypted exports as backups before clearing browser data or changing the
site's address, because browser storage belongs to one origin.

Contents:

- [Docker](#docker)
- [Native](#native)
- [Network files](#network-files)
- [Liquid networks from your own node](#liquid-networks-from-your-own-node)
- [Optional historical prices from your mempool instance](#optional-historical-prices-from-your-mempool-instance)
- [Optional exact-output spender lookup](#optional-exact-output-spender-lookup)
- [HTTP settings and reverse proxies](#http-settings-and-reverse-proxies)
- [Use a verified public release](#use-a-verified-public-release)
- [Hosted browser-only version](#hosted-browser-only-version)
- [Upgrading from chaingraph](#upgrading-from-chaingraph)
- [Setting names](#setting-names)

## Docker

Requires Docker with BuildKit and a current Docker Compose v2. From this
repository, start with a dedicated configuration directory:

```sh
mkdir -p config
cp -n .env.example config/.env.mainnet
chmod 750 config
chmod 640 config/.env.mainnet
sudo chgrp 1000 config config/.env.mainnet
# Edit config/.env.mainnet with upstreams reachable from the container.
docker compose --env-file /dev/null up --build -d
```

For testnet4 use `config/.env.testnet4`, or add it beside the mainnet file to
serve both, with the same file mode and group. The example's loopback
endpoints need changing: inside the container, `127.0.0.1` is the container
itself. No runtime configuration enters the build context.

Open <http://127.0.0.1:3000>. The service listens on all interfaces **inside**
the container, and Compose publishes its port on host loopback only.
`MAPYOURSATS_PORT` changes the host port and `MAPYOURSATS_BIND` the host bind
address.

**Configuration directory.** Compose mounts only this directory, read-only, at
`/run/map-your-sats`, and the server finds it there without further settings.
`MAPYOURSATS_CONFIG_DIR` chooses a different **host** directory (export it in
the shell for every Compose command); the container path stays the same. The
host directory must already exist. Do not point the mount at the whole source
checkout or a general secrets directory. Restart the service after changing a
network file.

**File permissions.** The example gives the container's UID/GID 1000 read
access without making credentials world-readable. Keep the files owned by your
editing user and readable by group 1000; parent directories need traversal
permission. With rootless Docker or user-namespace remapping, grant access to
the mapped container identity instead. Do not combine network settings through
`env_file`.

**Reaching services on the host.** On Linux, a Compose override can add
`host.docker.internal:host-gateway` under `extra_hosts`; set the RPC and
Electrum hosts accordingly and make sure those services listen on an interface
Docker can reach. A host service bound only to `127.0.0.1` stays unreachable.
Keep upstream authentication and firewall rules in place.

**Cookie authentication.** Remove both RPC user and password settings from the
network file and set `BITCOIN_RPC_COOKIE_FILE` to a read-only bind-mounted
cookie path. Mount the containing directory when Bitcoin Core replaces the
cookie on restart. Give each network its own path if both use cookies, and make
sure UID 1000 can read it without making it world-readable.

**Private certificate authority.** If Core or the Electrum server uses a
private CA, mount its PEM file read-only and point `NODE_EXTRA_CA_CERTS` at it
in a Compose override. For example, for a Start9 CA:

```yaml
services:
  map-your-sats:
    environment:
      NODE_EXTRA_CA_CERTS: /run/map-your-sats-ca/simple-strip.crt
    volumes:
      - /usr/share/ca-certificates/start9/simple-strip.crt:/run/map-your-sats-ca/simple-strip.crt:ro
```

Keep TLS verification enabled. Neither cookies nor CA files belong in the
image.

**Day-to-day commands:**

```sh
docker compose --env-file /dev/null ps
docker compose --env-file /dev/null logs --tail 50
docker compose --env-file /dev/null down
```

The runtime uses Node 24, UID/GID 1000, Node's bundled public CA roots, a
read-only filesystem, a bounded temporary directory and no Linux capabilities.
The image contains the compiled app and a bundled server, without development
dependencies. Its health check verifies that the app is served; upstream
readiness is reported separately in the app. An unavailable upstream does not
prevent opening saved workspaces.

## Native

Requires Node.js 24 or newer.

```sh
npm ci
cp -n .env.example .env.mainnet   # and/or .env.testnet4
chmod 600 .env.mainnet
# Edit the file with your Core RPC and Electrum details.
npm run build
npm start                          # http://127.0.0.1:3000
```

The server reads network files from its working directory unless
`MAPYOURSATS_NETWORK_CONFIG_DIR` names another directory, for example
`SERVER_PORT=4300 MAPYOURSATS_NETWORK_CONFIG_DIR=./config npm start`. It binds
to `127.0.0.1:3000` by default; see
[HTTP settings](#http-settings-and-reverse-proxies). To run it permanently, use
your usual service manager with the same working directory and environment.

For development, `npm run dev` starts the server and a Vite dev server
together on <http://127.0.0.1:3001>; see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Network files

The server looks for `.env.mainnet` and `.env.testnet4` (and the
[Liquid files](#liquid-networks-from-your-own-node)) in the directory named
by `MAPYOURSATS_NETWORK_CONFIG_DIR`. Without that setting it uses
`/run/map-your-sats` when that directory exists, then `/run/chaingraph`, then
its working directory. An empty setting counts as unset. At least one valid
network file is required at startup. Start from the public
[.env.example](../.env.example).

Each file configures one isolated pair of services: Bitcoin RPC
authentication, the Electrum server (`FULCRUM_HOST`, `FULCRUM_PORT`,
`FULCRUM_TLS`; any Electrum protocol 1.4 server works, Fulcrum is tested),
timeouts, concurrency limits and the optional settings below. The file name
selects its network; an optional `BITCOIN_NETWORK` value must agree with it.

These files use dotenv syntax: quote values containing `#`, and keep any
intentional quotes inside the chosen quoting style. Dollar signs are not
expanded. Files are parsed independently, never sourced by a shell, merged into
`process.env` or supplied to Compose `env_file`. A plain `.env` file is not
read. Do not load two network files with Node's `--env-file` options; that would
merge their identically named settings.

Core and the Electrum server must both serve the file's network; their chain
and genesis block are checked before requests. `GET /api/networks` lists the
configured networks and `GET /api/status?network=mainnet` checks one pair. The
app uses the workspace's network on every request and shows each pair's health
separately. New workspaces can choose only configured networks. A workspace for
an unconfigured network still opens for offline inspection and editing, with
live lookups disabled.

## Mainnet via Electrum and mempool

When your node exposes an Electrum TLS service and its own HTTPS mempool
instance, the laptop backend can use these two services directly. Put these
settings in the mainnet network file and replace the example hosts and port.

```dotenv
MAPYOURSATS_CHAIN_SOURCE=electrum
FULCRUM_HOST=electrum.example.org
FULCRUM_PORT=50002
FULCRUM_TLS=true
MAPYOURSATS_MEMPOOL_URL=https://mempool.example.org
```

Fulcrum supplies the live mainnet status, address balances, coin lists and address histories over its verified TLS connection. These reads stay available during a mempool outage. Transaction lookups use Electrum for the bytes and the configured mempool instance for block placement and timestamps. The backend checks the mainnet identity of both services before using mempool for chain data and holds a matching mempool genesis for 60 seconds. This mode does
not require Bitcoin Core credentials. Direct Core-only calls require the default
Core configuration.

This mode also answers exact-output spender lookups without a Core spender
index, so `MAPYOURSATS_USE_TXOSPENDERINDEX` must stay unset or `false`. The
backend asks your mempool instance for each funding transaction's outspends
and, when mempool is unavailable or its reply cannot be validated, searches the
output script's Electrum history instead. One request covers at most 50
funding transactions and downloads at most 100 candidate transactions from
Electrum; a larger lookup fails with `spender_search_limit`. When neither
source can resolve an output, the lookup fails instead of reporting it unspent.

Connection failures of either service are reported by category:
`upstream_tls_failed` (the TLS handshake or certificate was not accepted),
`upstream_unreachable` (refused, reset, or the host could not be resolved or
reached), `upstream_timeout` and `upstream_protocol_error` (the service answered,
but not with the expected protocol or network). The upstream message, host and
URL are never included.

## Liquid networks from your own node

Map Your Sats can also read Liquid through your own Elements node (`elementsd`)
and your own Liquid indexer: electrs built in Liquid mode, spoken to over the
Electrum protocol. There is no default and no public server: without a Liquid
network file the server has no Liquid network at all.

Each Liquid network has its own file and is paired with one Bitcoin network:

| File                 | Liquid network | Paired with |
| -------------------- | -------------- | ----------- |
| `.env.liquid`        | Liquid         | mainnet     |
| `.env.liquidtestnet` | Liquid testnet | testnet4    |

A Liquid file is accepted only when its paired Bitcoin file is configured as
well. The files sit beside the Bitcoin files, follow the same dotenv rules and
use their own setting names. The values below are placeholders:

```dotenv
# .env.liquid
ELEMENTS_RPC_URL=http://elements.example.internal:7041
# Choose exactly one authentication mode.
ELEMENTS_RPC_USER=replace-me
ELEMENTS_RPC_PASSWORD=replace-me
# ELEMENTS_RPC_COOKIE_FILE=/run/elements/liquidv1/.cookie
ELECTRUM_HOST=electrs-liquid.example.internal
ELECTRUM_PORT=50001
ELECTRUM_TLS=false
```

```dotenv
# .env.liquidtestnet
ELEMENTS_RPC_URL=http://elements-testnet.example.internal:7039
ELEMENTS_RPC_USER=replace-me
ELEMENTS_RPC_PASSWORD=replace-me
ELECTRUM_HOST=electrs-liquidtestnet.example.internal
ELECTRUM_PORT=51001
ELECTRUM_TLS=false
```

To use the indexer alone, set `MAPYOURSATS_CHAIN_SOURCE=electrum` and leave out
every `ELEMENTS_RPC_` setting. Lookups that need the node then answer 503 with
the code `elements_rpc_not_configured`; script hash histories, unspent outputs,
raw transactions, block headers and the chain tip still work.

The optional limits are the same as in a Bitcoin file, under these names:
`UPSTREAM_CONNECT_TIMEOUT_MS`, `UPSTREAM_REQUEST_TIMEOUT_MS`,
`UPSTREAM_QUEUE_TIMEOUT_MS`, `ELEMENTS_RPC_MAX_CONCURRENCY`,
`ELEMENTS_RPC_MAX_PENDING`, `ELECTRUM_MAX_CONCURRENCY`, `ELECTRUM_MAX_PENDING`,
`MAX_ADDRESS_HISTORY_TXS` and `MAX_RESPONSE_BYTES`. Bitcoin settings
(`BITCOIN_*`, `FULCRUM_*`, `CORE_RPC_*`, `MAPYOURSATS_MEMPOOL_URL`,
`MAPYOURSATS_PRICE_PROVIDER`, `MAPYOURSATS_USE_TXOSPENDERINDEX`) are refused in
a Liquid file, so a copied Bitcoin file cannot be misread. Liquid has no price
or spender lookup.

**Identity.** Each Liquid network is identified by its genesis block hash. The
server requires `elementsd` to report chain `liquidv1` or `liquidtestnet` and
that genesis hash at height 0, and the indexer to report the same hash in
`server.features`, before any lookup. A Bitcoin Electrum server, a Bitcoin node
or the other Liquid network behind a Liquid file is refused. Older electrs
builds report an all-zero genesis hash on Liquid testnet; such an indexer is
refused, so use a build that reports the indexed genesis hash.

**What the server sees.** Wallet scanning and unblinding run in the browser.
The browser asks for script hash histories and unspent outputs, transactions by
txid, block headers and the chain tip. The request schemas accept only script
hashes, txids, block hashes, heights and flags, and the history lookup takes no
address, because a confidential address carries its blinding public key.
Descriptors, extended keys and addresses are refused; the blinding key stays in
the browser. Balances are not offered, because confidential amounts are known
only after unblinding. Write methods, wallet methods and Electrum subscriptions
are refused. Nothing is cached and no credential is stored beyond the running
process.

`GET /api/networks` lists configured Liquid networks under `liquidNetworks`;
`networks` keeps listing Bitcoin networks only. The field is absent when no
Liquid file is configured. Each entry names the Liquid network, the Bitcoin
network it is paired with, and whether it is served by the indexer alone:

```json
{
  "networks": ["mainnet", "testnet4"],
  "liquidNetworks": [
    { "network": "liquid", "bitcoinNetwork": "mainnet", "indexerOnly": false },
    { "network": "liquidtestnet", "bitcoinNetwork": "testnet4", "indexerOnly": true }
  ]
}
```

On a network with `"indexerOnly": true`, every `/api/rpc` call with
`"target": "core"` is refused without contacting any upstream:

```json
{
  "error": "Elements RPC is not configured for this Liquid network",
  "code": "elements_rpc_not_configured"
}
```

with HTTP status 503. This refusal follows from the configuration and does not
change until the file does. A configured node that is unreachable or on the
wrong chain fails with other errors, never with this code.
`GET /api/status?network=liquid` checks one Liquid pair.

**Sizes.** A confidential transaction carries range and surjection proofs, so
it is larger than a Bitcoin transaction with the same inputs and outputs. The
default `MAX_RESPONSE_BYTES` of 5 MiB holds far more than Elements' largest
standard transaction, so it needs no change for Liquid.

## Optional historical prices from your mempool instance

For public prices, set `MAPYOURSATS_PRICE_PROVIDER=mempool.space` in the network file. The laptop price package supplies this setting. Only the historical-price request uses that host. `MAPYOURSATS_MEMPOOL_URL` continues to select the instance used for chain queries. Set the price provider to `local` or omit it to source prices from that instance.

A local price instance must serve `GET /api/v1/historical-price?currency=EUR`. A working spot-price endpoint can coexist with a 404 for history. In that case, use **Import a price file** in Buys & sells for historical market prices.

Set `MAPYOURSATS_MEMPOOL_URL` in a network file to the base URL of your own
mempool instance, for example `MAPYOURSATS_MEMPOOL_URL=http://umbrel.local:3006`
or `MAPYOURSATS_MEMPOOL_URL=https://mempool.example/mempool`. Only `http:` and
`https:` URLs without credentials, query or fragment are accepted; a path
prefix is kept. The setting is per network file and is never read from the
shared process environment.

Opening **Trades overview** with an empty price history, or choosing **Refresh prices**, calls `GET /api/prices`, which
proxies mempool's `GET /api/v1/historical-price?currency=EUR` without a
timestamp. One request returns the whole series, so no trade date leaves the
browser. Currencies are EUR, USD, CHF and GBP. Requests use the file's
`UPSTREAM_REQUEST_TIMEOUT_MS`, refuse redirects, stop reading past 16 MiB and
require a JSON body with a `prices` list. Each network keeps the last series
per currency in memory for 10 minutes; nothing is written to disk.

Without either price source the endpoint answers 404 with
`code: "prices_not_configured"`, and the app offers price file import instead.
`GET /api/networks` lists networks with prices under `priceNetworks`. Mempool's
data is hourly for recent years and coarser (weekly for EUR) further back.

## Optional exact-output spender lookup

`MAPYOURSATS_USE_TXOSPENDERINDEX=false` is the default in each network file.
Set it to `true` for a network to use an already configured Bitcoin Core 31+
`txospenderindex` when looking for the transaction that spent an output. Only
the literal values `true` and `false` are accepted. This setting does not
enable, build or change any index on Bitcoin Core; the index needs an unpruned
node and time to synchronize, and both remain the node operator's
responsibility. Restart Map Your Sats and reload the browser after changing it.
Enabling it for mainnet does not enable it for testnet4, and the shared process
environment does not override network files.

Exact lookups require confirmed index coverage. If Core is older, the index is
missing or syncing, a request times out or the reply cannot be validated, Map
Your Sats falls back to a bounded search through Electrum address histories. A
failed direct lookup pauses further index attempts on that network for 30
seconds. The app advertises the setting, not the index's health, and errors do
not reveal upstream details.

If the fallback exceeds `MAX_ADDRESS_HISTORY_TXS`, spenders already found are
kept. Without the setting, the app's feedback points to `txospenderindex` and
`MAPYOURSATS_USE_TXOSPENDERINDEX=true` for that network. With the setting but
an unusable index, it reports the bounded result without guessing the cause.

With the setting, or in Electrum mode, the server accepts 64 KiB request bodies
for batches of up to 500 outputs; the default limit stays 16 KiB. Other response, queue,
concurrency and timeout limits still apply. A missing spender never proves that
an output is unspent, and Electrum is still required for wallet scans and the
fallback. See [spender-index.md](spender-index.md) for reorg and coverage
limits.

## HTTP settings and reverse proxies

Shared server settings come from the process environment, separately from
network files. Compose forwards the origin and limit settings below; its
internal host and port stay `0.0.0.0:3000`.

| Variable                         | Default                                                                      | Scope                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `SERVER_HOST`                    | `127.0.0.1`                                                                  | Native HTTP bind address                                              |
| `SERVER_PORT`                    | `3000`                                                                       | Native HTTP port                                                      |
| `CORS_ALLOW_ORIGINS`             | Empty                                                                        | Comma-separated exact frontend origins                                |
| `SERVER_HANDLER_TIMEOUT_MS`      | `120000`                                                                     | Whole HTTP request budget                                             |
| `MAX_RESPONSE_BYTES`             | `5242880`                                                                    | Shared response bound; each network file also sets its upstream bound |
| `RATE_LIMIT_MAX`                 | `0`                                                                          | Inbound request maximum; zero disables rate limiting                  |
| `RATE_LIMIT_WINDOW_MS`           | `60000`                                                                      | Inbound rate-limit interval                                           |
| `MAPYOURSATS_NETWORK_CONFIG_DIR` | `/run/map-your-sats` or `/run/chaingraph` if present, else working directory | Network file directory                                                |

**Remote browsers need HTTPS.** Encrypted workspaces use browser cryptography
that only works in a secure context; plain HTTP on a LAN address is not one.
Serve Map Your Sats through your own HTTPS reverse proxy with authentication.
For a custom hostname or LAN address, set `CORS_ALLOW_ORIGINS` to the exact
frontend origin, for example `https://sats.example.org`; this also authorizes
its Host header. Loopback needs no entry. Keep the app and `/api/` on the same
origin.

**Caching.** Content-hashed files under `/assets/` are marked immutable for one
year. HTML and unversioned files revalidate, and API responses are not stored.
Keep these headers in a reverse proxy, and do not apply the immutable policy to
HTML or `/api/` responses.

**Logs.** The server does not log requests. It logs failed upstream requests
with the component, operation, network and error name, never request bodies,
credentials, headers, configured URLs or upstream response bodies. A Node
transport error message can still name the host or address the operating
system reported.

## Use a verified public release

A public release has a `vX.Y.Z` source tag and three GitHub Release files:
`map-your-sats-vX.Y.Z.release.json`, `map-your-sats-vX.Y.Z-source.tar.gz` and
`SHA256SUMS`. GitHub artifact attestations from the Release workflow sign each
file and the container image. The attested JSON mapping links the source tag
and commit to the immutable OCI index and its `linux/amd64` and `linux/arm64`
image manifests. Mutable GHCR tags are not release authority.

Follow the [release validation steps](../README.md#validating-a-release)
before using the mapping's digest. Advanced users can
[rebuild and compare a native OCI descriptor](../REPRODUCIBILITY.md). Then set
`MAPYOURSATS_IMAGE` to the verified `image.name@image.indexDigest` reference,
keep the same `MAPYOURSATS_CONFIG_DIR`, and pull and start it:

```sh
# MAPYOURSATS_IMAGE and any MAPYOURSATS_CONFIG_DIR override are exported in this shell.
docker compose --env-file /dev/null pull map-your-sats
docker compose --env-file /dev/null up -d --no-build --wait
```

Pulling matters when a tag already exists in the local image cache. Keep
encrypted browser exports before upgrades. Rollback selects and pulls a
previous verified digest; a future workspace format change may require
restoring a compatible encrypted export. No server database migration or Docker
volume backup is needed.

## Hosted browser-only version

<https://map.privatopia.de> serves a static build of Map Your Sats with no
server behind it. Visitors can open the made-up testnet4 demo workspace or
create their own workspaces, import watch-only wallets (addresses are derived
in the browser), and record labels, trades, counterparties and CSV imports.
Everything is encrypted and saved in the visitor's browser only. No chain data,
network status or prices can be loaded, so lookups, wallet scans, refreshes and
price refresh are disabled with a pointer to self-hosting. Price files still
import.

### What the build contains

`MAPYOURSATS_HOSTED=1` switches the build mode at compile time
(`src/buildMode.ts`). In that mode the app never requests `/api/networks`,
`/api/status`, `/api/rpc` or `/api/prices`, and the bundle contains no `/api`
path. `npm run build:hosted` writes `dist-hosted/` with:

- `index.html` with a `Content-Security-Policy` meta tag and
  `<meta name="referrer" content="no-referrer">`;
- `_headers` with the response headers below, read by Cloudflare;
- `demo/test-workspace.chaingraph`, generated from
  `tests/fixtures/test-workspace.ts` on every build. It is encrypted with the
  documented password `test-workspace`, which the start page uses to open it
  without asking. Nothing generated is committed.

The policy lives in `scripts/hostedSite.ts`:

| Header                                                        | Value                                                                                                                                                                                                                                              |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`                                     | `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| `X-Content-Type-Options`                                      | `nosniff`                                                                                                                                                                                                                                          |
| `Referrer-Policy`                                             | `no-referrer`                                                                                                                                                                                                                                      |
| `Permissions-Policy`                                          | camera, microphone, geolocation, payment, USB, serial and similar features disabled                                                                                                                                                                |
| `X-Frame-Options`                                             | `DENY`                                                                                                                                                                                                                                             |
| `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy` | `same-origin`                                                                                                                                                                                                                                      |

`connect-src 'self'` is needed only to load the demo file from the same site.
Liquid support needs the user's own Liquid backend, so the hosted build leaves
out its WebAssembly library and its policy keeps WebAssembly compilation
blocked. The self-hosted server adds `'wasm-unsafe-eval'` to `script-src` so
that library can load; JavaScript `eval` stays blocked in both.
`frame-ancestors` works only as a header, so the meta tag omits it.
Content-hashed files under `/assets/` are cached for a year; everything else
revalidates.

### Build, check and deploy to Cloudflare

Run these steps from a clean checkout. Wrangler is not a project dependency and
runs through `npx`.

```sh
npm ci
npm run build:hosted        # dist-hosted/
npm run check:hosted        # CSP, headers, assets, demo, no /api or outside hosts
npm run test:e2e:hosted     # optional: browser test against vite preview
cd deploy/cloudflare
npx wrangler login          # once, with the Cloudflare account that holds the zone
npx wrangler deploy
```

The hosted browser test uses port 4398, or `MAPYOURSATS_E2E_HOSTED_PORT`.

`deploy/cloudflare/wrangler.toml` deploys a Worker named `map-your-sats-hosted`
that only serves static assets from `../../dist-hosted`; there is no Worker
script. Its route `map.privatopia.de` uses `custom_domain = true`, so the first
deploy creates the proxied DNS record and certificate in the `privatopia.de`
zone. If a record for `map` already exists, remove it first or point it at the
Worker under **Workers & Pages > map-your-sats-hosted > Settings > Domains &
Routes**. `workers_dev` and preview URLs are off, so the site has one origin.
Browser storage is per origin: changing the hostname later leaves visitors'
saved workspaces behind.

After deploying, check the live headers with
`curl -sI https://map.privatopia.de/ | grep -iE 'content-security|referrer|permissions|frame'`
and open the site with the browser's network panel: only same-origin files
should load.

### Planned: optional chain data through a public Electrum proxy

Not built yet. The build mode already separates "hosted" from "chain access"
(`ChainAccess` in `src/buildMode.ts`), so a later build can add a
`public-electrum` source without changing the places that only ask whether
chain data is available. The planned design:

- **Consent first.** Chain access stays off until the visitor reads a consent
  screen and turns it on per workspace. It explains that the proxy and the
  Electrum server see the script hashes and transaction IDs looked up, together
  with the visitor's IP address, and that a VPN or self-hosting avoids that.
  Turning it off again stops all requests.
- **A hardened proxy.** A small Worker (or the existing Node server with a
  public profile) forwards only the read-only Electrum methods the app uses
  (`blockchain.scripthash.get_history`, `blockchain.transaction.get`, headers
  and fee estimates) to a fixed public Fulcrum. No Core RPC, no `/api/prices`
  unless explicitly added, request and response size limits and strict JSON
  validation.
- **Rate limits.** Per-IP and global limits with small bursts, batch caps and
  timeouts, enforced at the edge so one visitor cannot exhaust the server.
- **No logs.** No request logging, analytics or Logpush for the proxy route;
  error responses carry no upstream detail. The CSP gains exactly one
  `connect-src` entry for the proxy origin.
- **Same browser boundaries.** Derivation, scanning, analysis and encryption
  stay in the browser; the proxy keeps no state.

## Upgrading from chaingraph

**Do this once before the first upgrade.** The Compose project and service are
now named `map-your-sats`. Compose no longer sees the old `chaingraph` project,
so its container keeps running and holds the port. Stop it from the same
checkout before the first `up`:

```sh
docker compose --env-file /dev/null -p chaingraph down
docker compose --env-file /dev/null up --build -d
```

Network files, `CHAINGRAPH_*` settings and a configuration mounted at
`/run/chaingraph` keep working. A plain `docker run` that mounts the
configuration there, or sets `CHAINGRAPH_NETWORK_CONFIG_DIR`, needs no change.

Workspaces live in the browser and are not touched by the upgrade. Served from
the same address, Map Your Sats lists the workspaces chaingraph saved there and
opens them. It saves them in a newer workspace format that chaingraph does not
know, so keep an encrypted export before any upgrade if you might go back.

## Setting names

Settings use the `MAPYOURSATS_` prefix. Each one also accepts the earlier
`CHAINGRAPH_` prefix as a fallback, so existing shells, Compose overrides and
network files keep working. When both are set, the `MAPYOURSATS_` value wins;
an empty value counts as unset.

| Setting                           | Where              | Purpose                                                                     |
| --------------------------------- | ------------------ | --------------------------------------------------------------------------- |
| `MAPYOURSATS_MEMPOOL_URL`         | Network file       | [Historical prices](#optional-historical-prices-from-your-mempool-instance) |
| `MAPYOURSATS_USE_TXOSPENDERINDEX` | Network file       | [Exact-output spender lookup](#optional-exact-output-spender-lookup)        |
| `MAPYOURSATS_NETWORK_CONFIG_DIR`  | Server environment | [Network file](#network-files) directory                                    |
| `MAPYOURSATS_CONFIG_DIR`          | Compose            | Host directory mounted at `/run/map-your-sats`                              |
| `MAPYOURSATS_PORT`                | Compose            | Published host port (default `3000`)                                        |
| `MAPYOURSATS_BIND`                | Compose            | Published host address (default `127.0.0.1`)                                |
| `MAPYOURSATS_IMAGE`               | Compose            | Image to run, such as a verified release digest                             |
| `MAPYOURSATS_SOURCE_URL`          | Build              | GitHub repository shown in **About** and used for help links                |
| `MAPYOURSATS_REVISION`            | Build              | Source revision recorded in the image                                       |
| `MAPYOURSATS_HOSTED`              | Build              | `1` builds the [browser-only version](#hosted-browser-only-version)         |
| `MAPYOURSATS_PROXY_TARGET`        | Development        | Backend for a frontend-only Vite preview                                    |
| `MAPYOURSATS_E2E_PORT`            | Tests              | Port of the browser test server (default `4173`)                            |
| `MAPYOURSATS_E2E_HOSTED_PORT`     | Tests              | Port of the hosted browser test (default `4398`)                            |
| `MAPYOURSATS_E2E_PREVIEW`         | Tests              | `1` runs browser tests against a production build                           |
| `MAPYOURSATS_SMOKE_URL`           | Tests              | Origin for the production smoke checks                                      |
