# Getting started

This walk-through takes you from nothing to a first source-of-funds overview:
which of your coins are KYC, which are noKYC, and what is still unknown. It
takes about half an hour for a handful of wallets. The [user guide](user-guide.md)
explains every step in more detail.

## 1. Install Map Your Sats, or try the demo

**Just looking?** Open <https://map.privatopia.de> and choose **Open the demo
workspace**. It holds nine made-up testnet4 wallets with a two-year story, so
every screen below has something to show. The demo stays offline. You can
also open the same demo on your own install without a node: see
[Test workspace](test-workspace.md).

**No node?** On the hosted site, create a workspace and add your wallets. When
you first load chain data, the site asks whether it may use Blockstream's
public server. Blockstream then sees your IP address and all addresses of that
workspace. Read [the hosted version](privacy.md#the-hosted-version) before you
agree.

**For your own coins**, run Map Your Sats next to your node. You need Bitcoin
Core and an Electrum server such as Fulcrum or electrs; Umbrel, Start9 and
similar node systems provide both. Then follow
[Install](../README.md#install) in the README, with Docker or natively.

## 2. Connect your node

Copy `.env.example` to `.env.mainnet` (in `config/` for Docker) and fill in:

- `BITCOIN_RPC_URL` and either `BITCOIN_RPC_USER` / `BITCOIN_RPC_PASSWORD` or
  `BITCOIN_RPC_COOKIE_FILE`;
- `FULCRUM_HOST`, `FULCRUM_PORT` and `FULCRUM_TLS` for your Electrum server;
- optionally `MAPYOURSATS_MEMPOOL_URL` for prices from your configured provider.

Start Map Your Sats and open <http://127.0.0.1:3000>. The indicator at the top
right shows the network and block height when your node answers; click it for
details. If it says **Offline**, see
[When something fails](user-guide.md#when-something-fails). Running it on
another machine? Put it behind HTTPS, as described in
[Deployment](deployment.md#http-settings-and-reverse-proxies).

## 3. Create a workspace

On the start page choose **New workspace**, give it a public name (it stays
readable while locked, so pick something neutral) and a password of at least
eight characters. There is no password recovery. Everything except the name is
encrypted in your browser.

Use one workspace for all wallets whose history belongs together: Map Your Sats
can only follow coins between wallets it knows.

## 4. Add your wallets

Open **Wallet** and choose **Add wallet**.

- **One wallet:** paste the account's extended public key (`xpub`, `ypub` or
  `zpub`; in Sparrow under **Settings > Keystore**), pick its script type and
  check that the first receive address matches your wallet.
- **Several wallets:** paste one wallet per line as `Name | key`, or use
  **Load BIP329 file** with a label export from Sparrow, which includes each
  wallet's key. **Review wallets** shows every row before anything is added.
- **Umbrel or LND:** run `lncli wallet accounts list` on the node, paste the
  JSON under **LND / Umbrel** and choose **Review accounts**. The
  [user guide](user-guide.md#umbrel-and-lnd) has the exact commands.

Each wallet is scanned through your node. A progress panel shows the import,
and you can keep working meanwhile.

**Bring your existing labels.** If you labelled transactions in Sparrow or
another wallet, export them as a BIP-329 file and use **Import wallet
metadata** in the Wallet actions menu (or **Import BIP329 labels** in the
workspace **…** menu for all wallets). Labels help you recognise payments; who
sent them and whether they were KYC is still set in the next step.

## 5. Label where coins came from and where they went

Open **Provenance**. You only label the edges:

- **Inflows to label:** for each incoming payment, **Add a sender…** (an
  exchange, a person, a cash meetup) and press **KYC** or **noKYC**. Templates
  such as **Kraken** or **Cash meetup** set both in one click.
- **Outflows to label:** for each payment to an outside address, **Add a
  recipient…**.

Moves between your own wallets need nothing: they inherit what their coins
carry.

Prefer working visually? Open **Graph**, where **Flow** shows your
transactions on a timeline with one lane per wallet. A **?** marks a
transaction that needs an answer. Press **Next unknown** (or **N**) to jump to
the oldest one, pick an answer under **Where did this come from?** or **Where
did this go?**, and press **N** again. The counter (**11 to label**) shows
what is left.

![Quick labels for an unknown inflow in Flow](screenshots/flow-quick-label.png)

## 6. Exchange accounts and swaps

Coins you sent to your own exchange account or Lightning wallet and withdrew
later are still yours, and so are coins that went through a swap.

- **Exchange accounts and Lightning wallets:** set the counterparty's **Kind**
  to **Own account** (the **Phoenix** template does this). Deposits then count
  as paid in, and each withdrawal inherits what was paid in before it. A KYC
  exchange makes every withdrawal KYC.
- **Swaps and pegs** (Boltz, SideSwap, Liquid): on the incoming payout, press
  **Link to outflow…**, tick the payment that went into the swap and press
  **Link**.

**Accounts and swaps** in Provenance lists everything these explain.

## 7. Check possible own wallets

**Possible own wallets** suggests outside addresses that received coins from
one of your wallets and passed them on to another, such as an old phone wallet
you never added. Read **Why?**, then press **This is mine** or **Reject**.
Confirming one turns its transfers into moves between your wallets, so their
history carries through.

## 8. Read the Overview

Back on **Overview**, one bar splits your current coins into **KYC**,
**noKYC**, **Mixed**, **Partly unknown** and **Unknown**, and a table does the
same per wallet. Click any part to see those coins.

![Provenance Overview](screenshots/provenance-overview.png)

- **Mixed** coins combine KYC and noKYC history. **KYC + noKYC combined** shows
  the transaction where that happened.
- **Partly unknown** coins carry coins from outside your wallets that nobody
  classified, typically from a CoinJoin or a payjoin.
- **Unknown** coins come only from inflows you have not classified yet.

**Next steps** lists what is still open. Work through it until the picture
matches what you know.

## 9. Record buys and sells

Open **Buys & sells** to keep the money side:

- **Import CSV** reads exports from Kraken, Coinbase, Bitpanda, Bitstamp and
  other venues directly, and maps any other CSV column by column. Save the
  mapping as a template for next time.
- **Payment accounts** lists how you paid: cash, a bank account, a card.
- **Add account** creates a venue account for an exchange, so its buys,
  deposits and withdrawals add up.
- Enter **Premium %** for P2P trades, or let **Refresh prices** load market
  prices from your own mempool and work premiums out.
- **Next missing** steps through buys and sales that still lack an amount,
  date or link.

![Buys & sells](screenshots/buys-and-sells-dark.png)

## 10. Export and back up

- **Export workspace** in the header saves an encrypted backup file. Keep it
  somewhere safe together with your password.
- **Export inherited labels** in Provenance downloads BIP-329 labels such as
  `[KYC] Kraken` for every coin, ready for coin control in Sparrow.
- **Export** in Buys & sells writes a ledger CSV, Kassiber and dali-rp2 files,
  or BIP-329 rates.

Label and ledger exports are not encrypted; treat them like the private
records they are.

## Next

- [FAQ](faq.md) answers common questions, such as how CoinJoins count.
- [Privacy and threat model](privacy.md) explains what stays where.
- [User guide](user-guide.md) covers the Graph, Analysis and connection scans.

### German private Bitcoin sales

Import purchases back to the first lot you still held, including earlier tax years. Use
EUR acquisition costs and proceeds. In **Buys & sells**, check **Sent to someone else** on
any withdrawal that paid or gave BTC to another person; every other withdrawal stays yours.

Open **Buys & sells → Tax** and select a year. FIFO runs over one pool for all your BTC:
imported buys, sales, BTC credits and their fees count, plus purchases you enter to answer a
"sold more than bought" question. Other trades entered by hand are listed in the notes but not taxed.
Moving BTC between your own wallets and accounts changes nothing. **Notes on the calculation** lists what was assumed
for missing records. Dates and years use Europe/Berlin. Under **Sales in the tax year**, open a sale to trace each
portion to its purchase and review any missing information, or download the unencrypted annual CSV for review.

When the records are reconciled, enter other net private-sale gains or losses for that year
(enter zero explicitly if there are none). The exemption test covers the combined gain.
The report calculates private-sale gains before personal tax rates and loss carryovers.
