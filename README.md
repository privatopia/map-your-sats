<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mapyoursats-lockup-dark.svg" />
  <img src="docs/brand/mapyoursats-lockup.svg" width="420" alt="Map Your Sats by Privatopia" />
</picture>
</div>

# Map Your Sats by Privatopia

Map Your Sats shows where your bitcoin came from and where it went, using only
your own node and the labels you add, so you can see which coins carry KYC
history and document the source of your funds.

It is a self-hosted, watch-only "personal Chainalysis" for your own wallets:
for Bitcoiners who want to understand their own coins, and for advisors who
help clients document the source of funds.

> Map Your Sats never touches private keys, cannot sign or spend, and does not
> identify people. Its results come from your labels and your node, not from a
> third-party database.

<p align="center">
<img src="docs/screenshots/provenance-overview.png" width="99%" alt="Provenance Overview: current coins split into KYC, noKYC, Mixed, Partly unknown and Unknown, per wallet" />
</p>
<p align="center">
<img src="docs/screenshots/flow-timeline.png" width="49%" alt="Flow timeline with one lane per wallet and coloured coin origins" />
<img src="docs/screenshots/flow-quick-label.png" width="49%" alt="Quick labels for an unknown inflow in Flow" />
</p>
<p align="center">
<img src="docs/screenshots/buys-and-sells-ledger.png" width="99%" alt="Buys &amp; sells ledger with venue accounts, payment accounts and premiums" />
</p>

The screenshots show the made-up [test workspace](docs/test-workspace.md).

## What you can do

- **Import watch-only wallets.** Add extended public keys or single-key
  descriptors one by one or in bulk, with presets for Bisq 1, Samourai,
  Wasabi and Electrum, bring in BIP-329 labels from Sparrow and other wallets,
  and import an Umbrel or LND node's on-chain accounts.
- **Label only the edges.** Record who sent each incoming payment, whether it
  was KYC or noKYC, and who received each outgoing payment. Moves between your
  own wallets inherit their history.
- **See your provenance.** The Provenance Overview splits your coins into
  KYC, noKYC, Mixed, Partly unknown and Unknown, with worklists for what is
  left to label.
- **Follow coins through accounts and swaps.** Exchange accounts, Lightning
  wallets and swaps such as Boltz or SideSwap carry the history of what you
  paid in, and so do round trips through Monero or another coin that you
  link.
- **Match bank payments to bitcoin.** Record fiat paid for a P2P purchase on
  Bisq, RoboSats or Peach and confirm which incoming bitcoin it bought.
- **Catch privacy mistakes.** See where KYC and noKYC coins were combined and
  where noKYC coins were sent to a KYC service.
- **Find forgotten wallets.** Possible own wallets suggests outside addresses
  that look like a wallet of yours you never added.
- **Explore the Flow timeline.** One lane per wallet, coloured by coin origin,
  with **?** markers for quick labelling and **!** for warnings.
- **Keep a ledger of buys and sells.** Record venue accounts, payment accounts
  and premiums, import exchange CSV files, compare with historical market prices, and optionally work out FIFO or moving-average cost basis.
- **Export.** Download BIP-329 labels for coin control, a ledger CSV, and files
  for Kassiber and dali-rp2.

## Privacy and security

- **Your data stays in your browser.** Wallets, labels, trades and results are
  encrypted with your password and saved in your browser. Only the workspace
  name stays readable. There is no account and no password recovery.
- **Your node answers the questions.** The small server that comes with Map
  Your Sats forwards read-only requests to your own Bitcoin Core, Electrum
  server and, optionally, mempool instance. It keeps no database and no copy of
  what you look up. Your node sees which addresses and transactions you ask
  about, just as it does for your wallet software.
- **Public market prices are optional.** The laptop price package fetches the full BTC/EUR history from mempool.space. The provider sees the server IP and currency. Addresses, transaction IDs and trade dates stay out of price requests.
- **The hosted version** at <https://map.privatopia.de> has no server of its
  own and sends nothing to Privatopia. A workspace stays offline until you
  agree to load chain data from Blockstream's public server. Blockstream then
  sees your IP address and every address of that workspace, and can link your
  wallets, KYC and noKYC alike. A VPN or Tor Browser hides only your IP
  address. The demo stays offline.
- **Self-hosting is the gold standard.** Run Map Your Sats next to your own
  node, on your own machine, and nothing leaves your network.

Labels and suggestions are your own statements and hypotheses, not proof of
ownership. Read [Privacy and threat model](docs/privacy.md) for the details.

## Requirements

- A **Bitcoin Core** node and an **Electrum server** (Fulcrum is tested;
  electrs also speaks the protocol) for mainnet, testnet4 or both.
- On Mainnet you can also connect through your own **TLS Electrum** and **HTTPS mempool** services. See [Mainnet via Electrum and mempool](docs/deployment.md#mainnet-via-electrum-and-mempool).
- Your own **mempool** instance or **mempool.space** can supply historical prices.
- **Docker** with Compose v2, or **Node.js 24** or newer.
- A current browser on `localhost` or HTTPS, because encrypted storage needs a
  secure context.

## Install

### With Docker

```sh
mkdir -p config
cp -n .env.example config/.env.mainnet   # or .env.testnet4, or both
chmod 750 config && chmod 640 config/.env.mainnet
sudo chgrp 1000 config config/.env.mainnet
# Enter your Core RPC and Electrum details. Inside the container,
# 127.0.0.1 is the container itself.
docker compose --env-file /dev/null up --build -d
```

Open <http://127.0.0.1:3000>.

### Native

```sh
npm ci
cp -n .env.example .env.mainnet   # or .env.testnet4, or both
chmod 600 .env.mainnet
# Enter your Core RPC and Electrum details.
npm run build
npm start                          # http://127.0.0.1:3000
```

The file name selects the network. HTTPS, cookie authentication, private
certificate authorities, mempool prices and upgrades are covered in the
[deployment guide](docs/deployment.md).

### Try it first

- Open <https://map.privatopia.de> and choose **Open the demo workspace**. It
  holds made-up testnet4 data and runs entirely in your browser.
- Or run `npm run fixture:test-workspace` and open the generated file in your
  own install, without a node. See [Test workspace](docs/test-workspace.md).

### Upgrading from chaingraph

The Compose project is now called `map-your-sats`. Run
`docker compose --env-file /dev/null -p chaingraph down` once before the first
`up`, or the old container keeps the port. Network files and `CHAINGRAPH_*`
settings keep working, and workspaces saved in the browser stay where they
are. See the [deployment guide](docs/deployment.md#upgrading-from-chaingraph).

### Validating a release

Each public release is signed by GitHub artifact attestations created by the
project's Release workflow. The release files are a mapping that names the exact
immutable image digest, a source archive and `SHA256SUMS`. Do not install from a
mutable image tag.

With the [GitHub CLI](https://cli.github.com/), download the three files from
the release and check them:

```sh
TAG=v0.1.0
REPO=privatopia/map-your-sats
gh release download "$TAG" --repo "$REPO"
sha256sum --check SHA256SUMS
SIGNER="$REPO/.github/workflows/release.yml"
for subject in SHA256SUMS map-your-sats-"$TAG".release.json map-your-sats-"$TAG"-source.tar.gz \
  "oci://ghcr.io/$REPO:${TAG#v}"; do
  gh attestation verify "$subject" --repo "$REPO" \
    --signer-workflow "$SIGNER" --source-ref "refs/tags/$TAG"
done
```

Every check must succeed; `--source-ref` needs a current GitHub CLI. An
attestation proves that the file or image was built by the Release workflow for
that tag; it does not review the source. Confirm that the mapping's
`source.tag` is `$TAG`, then deploy `image.name@image.indexDigest` from the
mapping as `MAPYOURSATS_IMAGE`, as described in the
[deployment guide](docs/deployment.md#use-a-verified-public-release). Advanced
users can [rebuild and compare a native OCI descriptor](REPRODUCIBILITY.md).

## Documentation

- [Getting started](docs/getting-started.md): from zero to your first
  source-of-funds overview
- [User guide](docs/user-guide.md): every workbench in detail
- [FAQ](docs/faq.md)
- [Privacy and threat model](docs/privacy.md)
- [Deployment](docs/deployment.md) for operators
- [All documentation](docs/README.md), including notes for contributors

## Need a hand?

Privatopia helps with setting up Map Your Sats and preparing a source-of-funds
overview. Details and a waiting list for news are on the
[project page](https://privatopia.de/map-your-sats).

## Credits

- Based on [chaingraph](https://github.com/remcoros/chaingraph) by Remco Ros
  (MIT).
- The Flow graph is adapted from
  [am-i-exposed](https://github.com/Copexit/am-i-exposed) by Copexit (MIT).
- Exchange CSV parsers are ported from
  [BTC-Tracker](https://github.com/wilqq-the/BTC-Tracker) (MIT).
- The [BIP-39 English wordlist](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt)
  is used to recognise and reject pasted seed phrases.
- [Work Sans](https://github.com/weiweihuanghuang/Work-Sans) is the typeface
  (SIL Open Font License 1.1).

Every source is listed in [References and attribution](docs/references.md).

## License

[MIT license](LICENSE). Third-party notices are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The Privatopia name and logo
in this repository are also covered by the MIT license.

Made by [Privatopia](https://privatopia.de).
