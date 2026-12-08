# Privacy and threat model

Map Your Sats is built so that the history of your coins stays with you. This
page explains, in plain words, what is stored where, what leaves your machine,
who can see what, and where the protection ends. The technical decisions behind
it are in [Encryption and storage](encryption-and-storage.md) and
[Architecture](architecture.md).

## What is stored where

**In your browser, encrypted.** A workspace holds your wallets and their
extended public keys, loaded transactions, labels, counterparties, trades,
Provenance decisions, analysis results and your view. It is encrypted with
AES-256-GCM using a key derived from your password (PBKDF2-SHA256, 600,000
iterations) before it reaches browser storage (localStorage, or IndexedDB for
larger workspaces). The password and the decrypted workspace live only in the
memory of the open tab; reloading the page locks everything. There is no
account and no password recovery.

**In your browser, readable.** Next to each encrypted workspace, the list of
saved workspaces keeps its **name**, an ID and when it was last saved, so you
can recognise it while it is locked. Pick a neutral name. A few display
preferences are also stored unencrypted: colour theme and accent, whether you
saw the guided tour, the Flow layout and legend state, and whether you
dismissed the browser-only notice.

**In files you export.**

| Export                                                               | Encrypted | Contains                                                 |
| -------------------------------------------------------------------- | --------- | -------------------------------------------------------- |
| **Export workspace** (`.chaingraph` file)                            | Yes       | The whole workspace, encrypted like browser storage      |
| BIP-329 labels, **Export inherited labels**                          | No        | Labels, and extended public keys only if you select them |
| **Buys & sells** exports (ledger, Kassiber, dali-rp2, BIP-329 rates) | No        | Your trades, amounts, prices and counterparties          |

Plaintext exports warn before download. Treat them like bank statements.

**Evidence files** you attach to a trade are never stored or sent: only the
file name and a SHA-256 fingerprint computed in your browser are kept. Bank
accounts keep only the last four IBAN characters, and exports never include
them.

**On the server: nothing.** The server that comes with Map Your Sats has no
database and keeps no copy of what you look up. It holds each network's
identity in memory and, when configured, a 10-minute copy of the public price
series from the configured price provider. It does not log ordinary requests; failed upstream
requests are logged without request bodies, credentials, headers or upstream
responses.

## What leaves your machine, and to whom

Address derivation, wallet scanning, Provenance, analysis and encryption all
happen in your browser. Your extended public keys are never sent to the server.

To load chain data, the browser asks your Map Your Sats server, which forwards
read-only requests to the services you configured:

| Service             | What it is asked                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| **Bitcoin Core**    | Transactions by ID, blocks and block headers, whether an output is unspent, and optionally who spent it |
| **Electrum server** | The history and unspent outputs of the script hashes of your addresses, and transactions by ID          |
| **Price provider** | Your mempool instance or mempool.space receives one request for the whole history in a currency. It sees the server IP. |

The laptop price package uses mempool.space for market prices. Wallet addresses, transaction IDs and trade dates are never included in that request. Chain lookups use your configured chain services. The app has no analytics or telemetry and serves its own fonts and scripts. External links in the app
open only when you click them. Map Your Sats never broadcasts transactions.

## What the node operator can see

Whoever runs the Bitcoin Core node and the Electrum server can see which
addresses (as script hashes) and transactions you ask about, when, and from
which IP address. Because a wallet scan asks about many addresses of one wallet
in a row, an Electrum server operator can link those addresses to each other.
This is the same thing your wallet software reveals to the server it uses.

If you run the node yourself, that operator is you. If you point Map Your Sats
at someone else's node or a public Electrum server, that operator learns which
addresses belong together and roughly how you investigate them, though not your
labels or trades.

## The browser-only version

<https://map.privatopia.de> is a static copy of the app with no server behind
it. Its content security policy only allows connections to the same site, and
the app makes none except to load the demo workspace file. Your workspaces,
wallets, labels and trades are encrypted in your browser and are never sent to
Privatopia or anyone else. Wallet addresses are derived locally, but no chain
data, network status or prices are loaded.

What remains visible: the hosting provider (Cloudflare) and Privatopia can see
that your IP address loaded the site, when, and with which browser, as with any
website. A VPN or Tor hides your IP address from them.

You also trust the code that site serves at the moment you load it. A
self-hosted install from a [verified release](deployment.md#use-a-verified-public-release)
removes that trust.

## Recommendations

- **Self-host next to your own node.** It is the gold standard: nothing leaves
  your network, and you control the code you run.
- **Use your own node and Electrum server**, not a public one, so no third
  party links your addresses.
- **Reach a remote install privately.** Keep the server on loopback and use an
  SSH tunnel, WireGuard, Tailscale or your own authenticated HTTPS reverse
  proxy. The server has no login of its own.
- **Use a VPN or Tor** for the browser-only version if your IP address matters.
- **Use a separate browser profile** without extensions for Map Your Sats.
  Extensions with page access can read an unlocked workspace, and a separate
  profile also keeps its storage apart from everyday browsing.
- **Choose a strong password** and keep encrypted exports as backups. A weak
  password can be guessed offline by anyone who gets the file or the browser
  storage.
- **Lock the workspace** (workspace **…** menu) or close the tab when you step
  away.
- **Handle plaintext exports with care**, and delete them once they have served
  their purpose.

## Limits of the protection

- **An unlocked workspace is readable** by malware on your computer, by browser
  extensions with page access and by anyone at your keyboard.
- **The workspace name, the number of workspaces and their rough size** are
  visible in browser storage without the password.
- **The server is for one trusted user.** It has no login: anyone who can reach
  it can use it to query your node (read-only). Keep it on loopback or behind
  your own authentication; public or shared hosting is not supported.
- **Encryption cannot be stronger than your password**, and there is no
  recovery if you forget it.
- **Results are not proof.** Provenance follows your own labels; Possible own
  wallets and the analysis tools are hypotheses. None of them identify a person
  or prove who owns a coin.
- **Loaded data is a snapshot.** Reorganisations are not detected
  automatically, and a missing spend means unknown, not unspent.
- **Map Your Sats cannot undo what is already on chain.** It shows where KYC
  and noKYC coins were combined; it cannot hide that from others who analyse
  the chain.

To report a security issue, see [SECURITY.md](../SECURITY.md).
