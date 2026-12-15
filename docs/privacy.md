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
dismissed the hosted-site notice. Whether a workspace may use a public server
is stored inside the encrypted workspace, not here.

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

**Bank statements and wallet exports** you import (camt.053, bank CSVs,
Lightning histories, Bisq trade history) are read in your browser and never
uploaded. From a bank statement only the rows you tick are saved, with date,
amount, currency, direction and reference; IBAN, BIC, account owner and
balance are never read, and the statement text is kept only if you choose to
keep it as a note. Lightning imports leave out destinations, invoices, node
keys, user names and wallet IDs, and a preimage is used only to compute a
missing payment hash and then dropped.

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

| Service             | What it is asked                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Bitcoin Core**    | Transactions by ID, blocks and block headers, whether an output is unspent, and optionally who spent it                 |
| **Electrum server** | The history and unspent outputs of the script hashes of your addresses, and transactions by ID                          |
| **Price provider**  | Your mempool instance or mempool.space receives one request for the whole history in a currency. It sees the server IP. |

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

## The hosted version

<https://map.privatopia.de> is a static copy of the app with no server of its
own. Your workspaces, wallets, labels and trades are encrypted in your browser
and are never sent to Privatopia.

**Offline until you agree.** A new workspace on the hosted site loads no chain
data and makes no request except loading the site itself. The demo workspace
stays offline for good. The first action that needs chain data (adding a
Bitcoin or Liquid wallet, refreshing a wallet, or looking up a transaction or
address that is not loaded yet) shows this text:

> **Connect to a public server?** This site has no node of its own. To load
> your transactions it asks a public block explorer, run by Blockstream.
> Blockstream will see your IP address, that you use Map Your Sats, and every
> address and transaction of the wallets in this workspace. From that it can
> tell that these addresses belong to one person, including KYC and noKYC
> wallets you keep here together. It does not see your keys, labels, trades or
> confidential (hidden) Liquid amounts. Liquid fees and amounts that are not
> hidden are public on the chain. A VPN or Tor Browser hides your IP address,
> not the link between your addresses. For real privacy, run Map Your Sats with
> your own node.

**Connect to Blockstream** turns chain data on for this workspace only, and the
action that asked continues. The choice is saved inside the encrypted
workspace. **Stay offline** keeps it off; the next such action asks again. If
this text or the provider changes, the site asks again. Opening a workspace
file (**Open file**) drops a saved choice, so whoever opens a shared file is
asked before any request; unlocking a workspace saved in this browser keeps it. While connected, the
header shows **Public server: Blockstream**. **Disconnect from Blockstream**
(in the workspace **…** menu, or under **Help > About Map Your Sats >
Connection**) removes the choice and stops running requests; the workspace is
offline again.

**What is sent, and to whom.** After you agree, your browser asks
Blockstream's public Esplora server directly, for Bitcoin and for Liquid.
Privatopia is not in between and sees none of it.

| Service                           | What it is asked                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Blockstream Esplora** (Bitcoin) | The history and unspent outputs of the script hashes of your addresses, transactions by ID and whether their outputs are spent, blocks |
| **Blockstream Esplora** (Liquid)  | The history of the script hashes of your Liquid addresses, transactions by ID, blocks                                                  |

Addresses go out as script hashes, not in address form, so the blinding key
in a confidential Liquid address never leaves your browser. Both chains are
also asked for the current block height.

**What Blockstream can learn.** Your IP address, the time and your browser,
and that the requests come from Map Your Sats. It sees every address (as a
script hash) and transaction it is asked about. A wallet scan asks about many
addresses in a row, so Blockstream can link all wallets of the workspace to
each other and to your IP address: Bitcoin and Liquid, KYC and noKYC wallets
alike. Multisig and address-list wallets are scanned the same way, and an
address-list wallet asks about every address on each refresh. It does not
receive your extended public keys, descriptors, blinding keys, labels, trades,
outside payments or counterparties. Confidential (hidden) Liquid amounts
and assets are unblinded in your browser, so Blockstream does not see them.
Liquid fees and amounts or assets that are not hidden are public on the chain.

**A VPN or Tor Browser hides only your IP address.** The link between your
addresses stays visible to Blockstream.

**A public server can be wrong.** The app checks that each network is the one
it claims to be and recomputes transaction IDs from the raw data, but it cannot
check everything a public server says. Each loaded fact records that it came
from Blockstream.

**What stays off on the hosted site.** You cannot enter your own server
address there. The **Search deeper** panel of Possible own wallets and **Find
spending txs** are off, and connection scans use only transactions that are
already loaded, because otherwise they would send many more requests about
addresses that are not yours. **Refresh prices** is off too; import a price
file instead.

**For full privacy, self-host.** Run Map Your Sats with your own node. Then no
public server learns your addresses.

What else remains visible: the hosting provider (Cloudflare) and Privatopia can
see that your IP address loaded the site, when, and with which browser, as with
any website. A VPN or Tor hides your IP address from them.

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
- **Use a VPN or Tor Browser** for the hosted version if your IP address
  matters. It does not stop Blockstream from linking your addresses.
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
