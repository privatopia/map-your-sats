# Self-hosted deployment

Map Your Sats is a single-user analysis workbench with a stateless proxy. It has no server-side workspace database or application login. Use it on a trusted machine/network, or behind your own authenticated HTTPS reverse proxy. Workspaces stay in browser storage and exported encrypted files; workspace names are public metadata. Keep encrypted exports as backups before clearing browser data or changing the site's origin.

## Upgrading from a chaingraph deployment

**Do this once before the first upgrade.** The Compose project and service are
now named `map-your-sats`. Compose no longer sees the old `chaingraph` project,
so its container keeps running and holds the port. Stop it from the same
checkout before the first `up`:

```sh
docker compose --env-file /dev/null -p chaingraph down
docker compose --env-file /dev/null up --build -d
```

Network files, `CHAINGRAPH_*` settings and a configuration mounted at
`/run/chaingraph` keep working. Workspaces live in the browser and are not
affected; keep an encrypted export before any upgrade anyway.

## Network configuration

The backend discovers `.env.mainnet` and `.env.testnet4` in the directory named by `MAPYOURSATS_NETWORK_CONFIG_DIR` (or the earlier `CHAINGRAPH_NETWORK_CONFIG_DIR`). Without either setting it uses `/run/map-your-sats` when that directory exists, then `/run/chaingraph`, then its working directory. An empty setting counts as unset. Configure one or both files using the public [.env.example](../.env.example) template. At least one valid network file is required at startup. Each file has its own Bitcoin RPC authentication, Fulcrum endpoint, connection/request timeouts and concurrency limits. The filename selects its network; an optional `BITCOIN_NETWORK` value must agree with it.

These files use dotenv syntax: quote values containing `#`, and keep any intentional quotes inside the chosen quoting style. Dollar signs are not expanded. Files are parsed independently, never sourced by a shell, merged into `process.env`, or supplied to Compose `env_file`. A plain `.env` file is not a runtime fallback. Do not load two network files with Node's `--env-file` options; that would merge their identically named settings before the application starts.

Core and Fulcrum must both serve the file's network. Their reported chain/genesis is checked before relevant requests. `GET /api/networks` reports configured networks; `GET /api/status?network=mainnet` checks one pair. The frontend uses the workspace network on every request and shows each pair's health independently. Newly created workspaces can select only configured networks. Importing or unlocking a workspace for an unconfigured network opens its saved data for offline inspection and editing, with a clear backend-network error and disabled live queries.

## Optional exact-output spender lookup

`MAPYOURSATS_USE_TXOSPENDERINDEX=false` is the default in each isolated network
file. Set it to `true` for a chosen network to use an already configured Core 31+
`txospenderindex`. Only the literal values `true` and `false` are accepted. This
application setting does not enable, build or change any index on Bitcoin Core.
The Core index requires an unpruned node and time to synchronize; index storage
and initialization remain the node operator's responsibility. Restart Map Your Sats
and reload the browser after changing its option. Enabling mainnet does not
implicitly enable testnet4, and setting this option in the shared process
environment does not override isolated network files.

Exact spending checks explicitly require confirmed-index coverage. If Core is
older, the index is missing/syncing, a request times out, or the reply/data cannot
be validated, Map Your Sats uses bounded Electrum history fallback. A failed direct
RPC pauses further upstream index attempts on that network for 30 seconds; a
later user action retries after expiry. Discovery advertises the application
opt-in, not index health. Errors are sanitized and do not distinguish missing
from syncing indexes using upstream exception text.

If that fallback exceeds `MAX_ADDRESS_HISTORY_TXS`, Map Your Sats keeps verified
spenders already loaded. When the application opt-in is absent, persistent
feedback points to `txospenderindex` and
`MAPYOURSATS_USE_TXOSPENDERINDEX=true` for the affected network. When the opt-in
is advertised but the exact lookup could not be used, feedback reports that
bounded condition without diagnosing the upstream cause.

An opted-in backend permits 64 KiB request bodies for batches up to 500 exact
outpoints; the default body limit stays 16 KiB. Normal response, queue, concurrency
and timeout settings still apply. Browser expansion uses at most 500 candidate
transactions per action, reserving history-fallback capacity. Partial work needs
explicit continuation. Graph expansion remains explicit, saved conflicting spends
are retained, and a missing spender is never proof of an unspent output. Electrum
is still required for wallet/address discovery and fallback. See [spender-index.md](spender-index.md) for reorg and coverage limits.

## Optional historical prices from your mempool instance

Set `MAPYOURSATS_MEMPOOL_URL` (or the earlier `CHAINGRAPH_MEMPOOL_URL`) in a network
file to the base URL of your own mempool instance, for example
`MAPYOURSATS_MEMPOOL_URL=http://umbrel.local:3006` or
`MAPYOURSATS_MEMPOOL_URL=https://mempool.example/mempool`. Only `http:` and
`https:` URLs without credentials, query or fragment are accepted; a path prefix is
kept. The setting is per network file and is never read from the shared process
environment.

`GET /api/prices?network=mainnet&currency=EUR` then proxies mempool's
`GET /api/v1/historical-price?currency=EUR` without a timestamp, so one request
returns the whole series and no trade date leaves the browser. Currencies are EUR,
USD, CHF and GBP. Requests use the file's `UPSTREAM_REQUEST_TIMEOUT_MS`, refuse
redirects, stop reading past 16 MiB and require a JSON body with a `prices` list.
Each network keeps the last series per currency in memory for 10 minutes; nothing
is written to disk. Without the setting the endpoint answers 404 with
`code: "prices_not_configured"`, and `GET /api/networks` lists configured networks
under `priceNetworks`. Mempool's own data is hourly for recent years and coarser
(weekly for EUR) further back.

## Local production container

Requires Docker with BuildKit and a current Docker Compose v2. From this repository, start with a dedicated configuration directory:

```sh
mkdir -p config
cp -n .env.example config/.env.testnet4
chmod 750 config
chmod 640 config/.env.testnet4
sudo chgrp 1000 config config/.env.testnet4
# Edit config/.env.testnet4 with upstreams reachable from the container.
docker compose --env-file /dev/null up --build -d
```

For mainnet, use `config/.env.mainnet` instead, or add that file beside the testnet4 file to serve both. Apply the same file mode and group when adding it. The example's loopback endpoints need changing for container access: container loopback refers to the container itself. No runtime config files enter the build context.

If Core or Fulcrum uses a private CA, add its read-only mount and `NODE_EXTRA_CA_CERTS` to the existing `map-your-sats` Compose service. For example, a Start9 CA at `/usr/share/ca-certificates/start9/simple-strip.crt` can be configured as:

```yaml
services:
  map-your-sats:
    environment:
      NODE_EXTRA_CA_CERTS: /run/map-your-sats-ca/simple-strip.crt
    volumes:
      - /usr/share/ca-certificates/start9/simple-strip.crt:/run/map-your-sats-ca/simple-strip.crt:ro
```

Keep TLS verification enabled.

Compose mounts only this dedicated directory at `/run/map-your-sats`, read-only, and the server finds it there without a directory setting. `MAPYOURSATS_CONFIG_DIR` chooses a different **host** directory; the container path stays `/run/map-your-sats`. A plain `docker run` that mounts the configuration at the earlier `/run/chaingraph` path, or sets `CHAINGRAPH_NETWORK_CONFIG_DIR`, keeps working. Do not point the mount at the entire source checkout or a general secrets directory. The host directory must already exist. Restart the service after changing a network file.

The Linux permission example gives the container's UID/GID 1000 access without world-readable credentials. Keep the files owned by your editing user and readable by group 1000; parent directories need traversal permission. With rootless Docker or user-namespace remapping, grant access to the mapped container identity instead. Mount a configuration directory with one or both named files; do not combine network settings through `env_file`.

Open `http://127.0.0.1:3000`. The service binds to all interfaces **inside** the container, with its published port restricted to host loopback by default. `MAPYOURSATS_PORT` changes the host port; `MAPYOURSATS_BIND` changes the host bind address. For a remote browser, serve through HTTPS so browser workspace cryptography is available; plain HTTP on a LAN address is not a secure browser context. For a custom hostname or LAN address, set `CORS_ALLOW_ORIGINS` to the exact frontend origin (for example `https://analysis.example.org`); this also authorizes its Host header and HTTPS reverse-proxy origin. Loopback deployment needs no extra entry. Keep frontend and API on the same origin.

For a Linux host upstream, an explicit Compose override can add `host.docker.internal:host-gateway` under `extra_hosts`; set the RPC/Fulcrum hosts accordingly and ensure those services listen on an interface reachable from Docker. This does not make a host service bound only to `127.0.0.1` reachable. Preserve upstream authentication and firewall restrictions.

```sh
docker compose --env-file /dev/null ps
docker compose --env-file /dev/null logs --tail 50
docker compose --env-file /dev/null down
```

If you chose `MAPYOURSATS_CONFIG_DIR`, export it in the shell used for each Compose command. The runtime uses Node 24, UID/GID 1000, Node's bundled public CA roots, a read-only filesystem, a bounded temporary directory and no Linux capabilities. The image contains compiled browser assets and a bundled server, without development dependencies. Its health check verifies that the UI is served; upstream readiness is reported separately. An unavailable configured upstream does not prevent opening saved workspaces. Live lookups require the matching upstream to be available.

For cookie authentication, remove both RPC user/password settings from that network's file and set `BITCOIN_RPC_COOKIE_FILE` to a read-only bind-mounted cookie path. Mount the containing directory when Bitcoin rotates the cookie by replacement. Give each pair its own path if both use cookies. Ensure UID 1000 can read it; do not broaden permissions to world-readable.

For a private certificate authority, mount its PEM file read-only and set the container's `NODE_EXTRA_CA_CERTS` environment value to that path. Add those mounts and the CA environment setting with a Compose override. Do not disable TLS verification. Neither cookies nor CA files belong in the image.

## Shared HTTP settings

The production server marks content-hashed files under `/assets/` as immutable
for one year. HTML and unversioned files revalidate on reuse; API responses are
not stored. Preserve these response headers when using a reverse proxy, and do
not apply the immutable policy to HTML or `/api/` responses.

Shared server settings come from the process environment, separately from network files. Compose forwards the origin and limit settings below, while its internal host/port remain `0.0.0.0:3000`.

| Variable | Default | Scope |
| --- | --- | --- |
| `SERVER_HOST` | `127.0.0.1` | Native HTTP bind address |
| `SERVER_PORT` | `3000` | Native HTTP port |
| `CORS_ALLOW_ORIGINS` | Empty | Comma-separated exact frontend origins |
| `SERVER_HANDLER_TIMEOUT_MS` | `120000` | Whole HTTP request budget |
| `MAX_RESPONSE_BYTES` | `5242880` | Shared response bound; each network file also sets its upstream bound |
| `RATE_LIMIT_MAX` | `0` | Inbound HTTP request maximum; zero disables rate limiting |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Inbound rate-limit interval |
| `MAPYOURSATS_NETWORK_CONFIG_DIR` | `/run/map-your-sats` or `/run/chaingraph` if present, else working directory | Network file discovery directory |

For example, `SERVER_PORT=4300 MAPYOURSATS_NETWORK_CONFIG_DIR=./config npm start` serves a built native application using that dedicated directory. The dev launcher adds its loopback frontend origin and keeps upstream settings out of Vite's environment.

### Settings from earlier chaingraph deployments

Product settings use the `MAPYOURSATS_` prefix. Each one also accepts the
earlier `CHAINGRAPH_` prefix as a fallback, so existing shells, Compose
overrides and network files keep working. When both are set, the
`MAPYOURSATS_` value wins. This covers the server, Compose, build, development
and test settings named in this guide and in `.env.example`.


## Use a verified public release

A public Map Your Sats release has a `vX.Y.Z` source tag and three GitHub Release
files: `map-your-sats-vX.Y.Z.release.json`, `map-your-sats-vX.Y.Z-source.tar.gz` and
`SHA256SUMS`. GitHub artifact attestations from the Release workflow sign each
file and the container image. The attested JSON mapping is the link from the
source tag and commit to the immutable OCI index and its explicit `linux/amd64`
and `linux/arm64` image manifests. Mutable GHCR tags are not release authority.

Follow the concise [release validation steps](../README.md#validating-a-release)
before using the mapping's digest. Advanced users can
[rebuild and compare a native OCI descriptor](../REPRODUCIBILITY.md). For normal
deployment, set `MAPYOURSATS_IMAGE` to the verified
`image.name@image.indexDigest` reference from the attested mapping. Keep the same
`MAPYOURSATS_CONFIG_DIR`, then pull and start it:

```sh
# MAPYOURSATS_IMAGE and any MAPYOURSATS_CONFIG_DIR override are exported in this shell.
docker compose --env-file /dev/null pull map-your-sats
docker compose --env-file /dev/null up -d --no-build --wait
```

Pulling matters when a tag already exists in the local image cache. Preserve browser exports before upgrades. Rollback selects and pulls a previous verified digest; future workspace format changes may require restoring a compatible encrypted export. No backend database migration or Docker volume backup is needed. The Compose default runtime configuration directory is `./config`; select another directory explicitly with `MAPYOURSATS_CONFIG_DIR`.

## Hosted browser-only version

`https://map.privatopia.de` serves a static build of Map Your Sats with no
backend at all. Visitors can open the made-up testnet4 demo workspace or create
their own workspaces, import watch-only wallets (addresses are derived in the
browser), and record labels, trades, counterparties and CSV imports. Everything
is encrypted and saved in the visitor's browser only. No chain data, network
status or prices can be loaded, so lookups, wallet scans, refreshes and price
refresh are disabled with a pointer to self-hosting. Price files still import.

### What the build contains

`MAPYOURSATS_HOSTED=1` switches the build mode at compile time
(`src/buildMode.ts`). In that mode the app never requests `/api/networks`,
`/api/status`, `/api/rpc` or `/api/prices`; the bundle contains no `/api` path.
`npm run build:hosted` writes `dist-hosted/` with:

- `index.html` with a `Content-Security-Policy` meta tag and
  `<meta name="referrer" content="no-referrer">`;
- `_headers` with the response headers below, read by Cloudflare;
- `demo/test-workspace.chaingraph`, generated from
  `tests/fixtures/test-workspace.ts` on every build. It is encrypted with the
  documented password `test-workspace`, which the start page uses to open it
  without asking. Nothing generated is committed.

The policy lives in `scripts/hostedSite.ts`:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | camera, microphone, geolocation, payment, USB, serial and similar features disabled |
| `X-Frame-Options` | `DENY` |
| `Cross-Origin-Opener-Policy` / `Cross-Origin-Resource-Policy` | `same-origin` |

`connect-src 'self'` is needed only to load the demo file from the same site.
`frame-ancestors` works only as a header, so the meta tag omits it. Content-hashed
files under `/assets/` are cached for a year; everything else revalidates.

### Build, check and deploy

The owner runs these steps from a clean checkout; Wrangler is not a project
dependency and runs through `npx`.

```sh
npm ci
npm run build:hosted        # dist-hosted/
npm run check:hosted        # CSP, headers, assets, demo, no /api or outside hosts
npm run test:e2e:hosted     # optional: browser test against vite preview on port 4398
cd deploy/cloudflare
npx wrangler login          # once, with the Cloudflare account that holds privatopia.de
npx wrangler deploy
```

`deploy/cloudflare/wrangler.toml` deploys a Worker named `map-your-sats-hosted`
that only serves static assets from `../../dist-hosted`; there is no Worker
script. Its route `map.privatopia.de` uses `custom_domain = true`, so the first
deploy creates the proxied DNS record and certificate in the `privatopia.de`
zone on Cloudflare. If a record for `map` already exists, remove it first or
point it at the Worker under **Workers & Pages > map-your-sats-hosted >
Settings > Domains & Routes**. `workers_dev` and preview URLs are off, so the
site has one origin. Browser storage is per origin: changing the hostname
later leaves visitors' saved workspaces behind.

After deploying, check the live headers with
`curl -sI https://map.privatopia.de/ | grep -iE 'content-security|referrer|permissions|frame'`
and open the site with the browser's network panel: only same-origin files
should load.

### Stage 2: optional chain data through a public Electrum proxy

Not built yet. The build mode already separates "hosted" from "chain access"
(`ChainAccess` in `src/buildMode.ts`), so a later build can add a
`public-electrum` source without changing the places that only ask whether
chain data is available. The planned design:

- **Consent first.** Chain access stays off until the visitor reads a consent
  screen and turns it on per workspace. It explains that the proxy and the
  Fulcrum server see the script hashes and transaction IDs looked up, together
  with the visitor's IP address, and that a VPN or self-hosting avoids that.
  Turning it off again stops all requests.
- **A hardened proxy.** A small Worker (or the existing Node server with a
  public profile) forwards only the read-only Electrum methods the app uses
  (`blockchain.scripthash.get_history`, `blockchain.transaction.get`,
  headers and fee estimates) to the owner's public Fulcrum. No Core RPC, no
  `/api/prices` unless explicitly added, request and response size limits,
  strict JSON validation and a fixed upstream.
- **Rate limits.** Per-IP and global limits with small bursts, batch caps and
  timeouts, enforced at the edge so one visitor cannot exhaust Fulcrum.
- **No logs.** No request logging, analytics or Logpush for the proxy route;
  error responses carry no upstream detail. The CSP gains exactly one
  `connect-src` entry for the proxy origin.
- **Same browser boundaries.** Derivation, scanning, analysis and encryption
  stay in the browser; the proxy keeps no state.
