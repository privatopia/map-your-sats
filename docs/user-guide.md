# User guide

This guide explains every part of Map Your Sats. For a short walk from an
empty install to your first source-of-funds overview, start with
[Getting started](getting-started.md).

Map Your Sats is watch-only. You import public wallet information, look at
transactions and record what you know, without ever supplying a seed or private
key. Amounts are shown in BTC with eight decimals grouped for reading, for
example `0.00 025 000 BTC`; hover an amount for its exact satoshi value. Amount
inputs take whole satoshis and fee rates use sat/vB.

New workspaces open in **Transaction view**. Use the workspace bar to switch between **Transaction view**, **Buys & sells** and **Wallets**. In the workspace menu (…), **Investigation tools** opens **Graph**, **Analysis** or **Provenance**.

| Workbench        | What it is for                                                                |
| ---------------- | ----------------------------------------------------------------------------- |
| **Wallet**       | Add wallets, refresh them, and review their transactions, coins and addresses |
| **Graph**        | Look up activity and follow it in **Flow**, the transaction timeline          |
| **Analysis**     | Run local pattern checks over loaded transactions                             |
| **Provenance**   | See where your coins came from and label what is missing                      |
| **Buys & sells** | Keep a ledger of purchases and sales, with prices and exports                 |

Choose a light or dark theme and an accent colour in **Help**. Both choices are
remembered in this browser.

Contents:

- [Workspaces](#workspaces)
- [Wallets](#wallets)
- [Provenance](#provenance)
- [Graph and Flow](#graph-and-flow)
- [Annotations](#annotations)
- [Buys & sells](#buys--sells)
- [Analysis](#analysis)
- [Connection scans](#connection-scans)
- [BIP-329 labels](#bip-329-labels)
- [The hosted version](#the-hosted-version)
- [Freshness and limits](#freshness-and-limits)
- [When something fails](#when-something-fails)

## Workspaces

A workspace holds your wallets, loaded transactions, labels, trades, analysis
results and view. Create one with a **Name (public)** and a password of at
least eight characters. The name stays visible while the workspace is locked;
the optional description and everything else are encrypted. When your server
serves both networks, choose mainnet or testnet4 at creation; every lookup in
that workspace uses that network's node.

Open several workspaces and switch between them with the tabs in the header.
Edits save automatically; the status bar confirms when the encrypted copy has
reached browser storage, and Ctrl/Cmd+S finishes a pending save. Reloading the
page locks every workspace because the password is never stored. Reopen a saved
workspace from the **Workspaces** screen, or delete a locked browser copy
there. The **…** menu in the header holds **Workspace details**, **Export
encrypted workspace**, the BIP-329 label import and export, and **Lock
workspace**.

**Without a chain connection** you can still inspect saved transactions, edit
labels, use Provenance and Buys & sells, run local analysis and scan
connections between loaded records. Missing data stays missing: a coin with no
saved check is unknown, while a dated empty check means no coins were observed
at that time.

**Guided tour.** The first-use tour covers the main controls. Restart it from
**Help > Show guided tour**, and use **Tour contents** to jump to a topic. The
tour only previews panels and never changes your data.

### Backups

**Export workspace** in the header writes an encrypted `.chaingraph` file with
the whole workspace. Open it in another browser with **Open file** on the
Workspaces screen and the same password. If that server does not serve the
workspace's network, it opens for offline inspection and editing. There is no
password recovery. Workspaces from earlier versions open unchanged, but once
saved by this version they no longer open in Map Your Sats 0.1.0, which
refuses the newer format instead of dropping data. Keep an export from 0.1.0 if
you may need to go back.

Browser storage belongs to one origin: the development server on port 3001 and
a production build on port 3000 have separate workspace lists. Small saves live
in localStorage and larger ones move to IndexedDB automatically. Saving needs
Web Workers, Web Crypto and native gzip support; without them, existing saves
stay intact and new saves report an error. Clearing site data deletes saved
workspaces, so keep an export.

## Wallets

### Add a wallet

Open **Wallet** and choose **Add wallet**. **One wallet** takes an
account-level extended public key: depth 3 (for example `m/84'/0'/0'`) or, for
Electrum SegWit wallets, depth 1 (`m/0'`), or a descriptor (see below).
Receive and change addresses are derived directly beneath it.

| Network  | Accepted encodings     |
| -------- | ---------------------- |
| Mainnet  | `xpub`, `ypub`, `zpub` |
| Testnet4 | `tpub`, `upub`, `vpub` |

Pick the script type your wallet uses: legacy, nested SegWit, native SegWit or
Taproot. `ypub`/`upub` and `zpub`/`vpub` fix the choice; `xpub`/`tpub` do not.
Compare the previewed first receive addresses with your wallet before scanning.
A pasted private key or seed phrase is rejected and not kept.

**Where is this wallet from?** picks a source. Each source lists its accounts
with their path and fixes the address type, and a key at the wrong depth or
index gets a warning:

| Source                         | Accounts                                                                                                | Always checked                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **Bisq 1**                     | BTC segwit `m/44'/0'/1'` (zpub), BTC legacy `m/44'/0'/0'` (xpub), from **Account > Wallet info**        | First 200 receive and change     |
| **Samourai / Ashigaru**        | Deposit (native, nested, legacy), Whirlpool premix, postmix, bad bank and ricochet, each its own wallet | Postmix: first 40 of each branch |
| **Wasabi**                     | SegWit `m/84'/0'/0'` and Taproot `m/86'/0'/0'`                                                          | First 114 change addresses       |
| **Electrum**                   | SegWit seed (zpub, `m/0'`) and standard seed (xpub, master key)                                         |                                  |
| **Other wallet or descriptor** | Any account key or descriptor                                                                           |                                  |

Bisq reserves addresses per offer and trade, and coinjoins skip change
addresses, so those floors are checked on every scan regardless of the gap
limit. The floors for Bisq and Samourai and the wallets' menu names are
assumptions from their source code, not checked against a real wallet. For
the Samourai postmix account, **Also add the same key as nested and legacy
wallets** adds the change those spends can create. PayNym payments use other
keys and are not found.

**Descriptors.** The key field also takes a single-signature output descriptor:
`pkh`, `sh(wpkh)`, `wpkh` or key-path `tr`, written with `/<0;1>/*`, as a
receive and change pair, or with only `/0/*` (change is then taken as `/1/*`).
Sparrow's text export with its comment lines works too. The checksum, the key
origin (`[fingerprint/path]`), the network and the key's encoding are checked,
and the origin is saved with the wallet. Multisig descriptors belong in
[Multisig and address-list wallets](#multisig-and-address-list-wallets).
Descriptors with private keys, script trees, single fixed keys or hardened
steps after the key are refused.

**Master and other non-account keys.** A master key (depth 0) or a key with
unhardened steps is accepted only through a descriptor, or after you tick
**This key derives receive branch 0 and change branch 1 directly** (for
example an Electrum standard wallet). Compare the previewed addresses with your
wallet before adding it.

**Several wallets** takes one wallet per line as `Name | key`, `Name<TAB>key`
or `Name;key`, optionally followed by a script type (`legacy`, `nested`,
`segwit`, `taproot`, `hybrid`, or `p2pkh`, `p2sh-p2wpkh`, `p2wpkh`, `p2tr`).
Blank lines and lines starting with `#` are ignored. **Load BIP329 file** adds
a file's `xpub` records, named by their labels, so a Sparrow label export can
bring its wallets along. **Review wallets** shows each row's type, first
receive address and status before anything is added. For a plain `xpub` or
`tpub` without a type, the first addresses of each script type are looked up
through your node; pick a type when several or none have activity. Keys already
in the workspace, in any encoding, are skipped.

### Umbrel and LND

An Umbrel node's on-chain wallet is LND's wallet. LND uses three accounts, so a
single xpub misses part of the activity:

- `m/49'/0'/0'`: LND's hybrid account, with nested SegWit receive and native
  SegWit change addresses;
- `m/84'/0'/0'`: native SegWit;
- `m/86'/0'/0'`: Taproot, where newer LND versions send change;
- `m/1017'/0'/…`: Lightning channel keys, which are not address wallets and
  are not imported.

On testnet4 the coin type is `1'` and the keys are `tpub`/`upub`/`vpub`.

To export the account list, open a terminal on the Umbrel and run `lncli`
inside the LND container:

```sh
docker ps --format '{{.Names}}' | grep -i lnd
docker exec -it <lnd container> lncli wallet accounts list
```

The container name varies with the Umbrel version, for example
`lightning_lnd_1`. The command is read-only and prints JSON with each account's
type, extended public key, path and key counts. It holds no private keys, but
it identifies the whole wallet: treat it like an xpub.

In **Add wallet**, switch to **LND / Umbrel**, paste the JSON or use **Load
file**, choose a name and select **Review accounts**. The review lists one
wallet per account (for example `Umbrel LND · nested`, `· segwit` and
`· taproot`), the accounts that are skipped and why, and the channel keys that
are left out. The JSON is read in the browser and only the created wallets are
saved. Without the JSON, choose **Account keys** and paste the three account
keys, keeping **Hybrid m/49' (LND)** selected.

LND hands out addresses that are never used, so gaps of more than 20 unused
addresses are common. Wallets imported from the JSON therefore check LND's
reported key counts plus 100 addresses on every refresh, up to 5,000 per
branch, regardless of the gap limit. With account keys only, raise the **Gap
limit** in **Refresh settings** if activity seems to be missing. Channel opens,
closes and sweeps appear as transactions with your wallet's inputs or outputs
next to channel outputs Map Your Sats does not recognise.

### Multisig and address-list wallets

In **Add wallet**, switch to **Multisig** and paste a multisig descriptor or the
contents of a wallet file: BSMS, a Coldcard or BlueWallet vault export, a Caravan
or Specter file, or Electrum cosigner keys. `wsh`, `sh(wsh)` and `sh` over
`sortedmulti` or `multi` are supported. Compare the previewed receive and change
addresses with your wallet before adding it.

For a wallet that exports only addresses, switch to **Address list** and paste
the addresses, `addr()` descriptors or a Sparrow or Specter address CSV. Every
address of the list is checked on each refresh. Both kinds appear under **Your
wallets** with Refresh, Rename and Stop watching, and their coins count as yours
in Provenance and Flow like a single-key wallet's.

### Liquid wallets

In **Add wallet**, switch to **Liquid** and paste the wallet's watch-only CT
descriptor, for example `ct(slip77(...),elwpkh([fingerprint/84'/1776'/0']xpub.../<0;1>/*))`
as Blockstream Green or LWK export it. Single-signature `elwpkh` and
`elsh(wpkh)` with receive and change (`<0;1>/*`) are supported. The blinding
key is accepted in two forms:

- `slip77(<master blinding key>)`, the standard form. Use it when your wallet
  offers it.
- An ELIP-150 extended private view key, either alone (`ct(xprv...,...)`) or
  per branch and index (`ct(xprv.../<0;1>/*,...)`). The ranged form is a Map
  Your Sats extension: LWK refuses it. Map Your Sats reads it as BIP 389 does,
  as `xprv.../0/*` for receive and `xprv.../1/*` for change, and checks its
  derivation against addresses elements-miniscript derives for that reading
  (see [references](references.md)). Prefer `slip77` where you have the choice.

The blinding or view key reveals amounts and assets but cannot spend. It stays
in this browser and in the encrypted workspace and is never sent to the server
or written to an export. Recognised spending keys are refused.

### Multisig and address-list wallets

Open **Add wallet** and pick the **Multisig** or **Address list** tab. Added
wallets appear under **Multisig and address-list wallets**, next to the Liquid
wallets, with **Refresh**, **Rename** and **Stop watching**.

A **multisig wallet** takes the watch-only text your coordinator exports: a
descriptor (Sparrow, Bitcoin Keeper, Bitcoin Core), a BSMS file, a Coldcard or
BlueWallet vault export, a Caravan or Specter file, or the cosigner keys of an
Electrum multisig wallet. Supported are native SegWit (`wsh`), nested SegWit
(`sh(wsh)`) and legacy (`sh`) multisig, with `sortedmulti` or `multi`, up to 20
keys (15 for legacy). When the file does not say how many signatures are
required or which script type it uses, you are asked. The preview shows the
policy (for example **2 of 3 · Native SegWit**), each key's fingerprint and
the first three receive and change addresses: compare them with your wallet.
A file that names its first address is checked against it. Checksums, the
network and the address paths (`/<0;1>/*`, `/**`, `/*`) are checked; a key
origin that does not fit its key is left out, since addresses do not depend on
it. Files with private keys or a recovery phrase are refused. A workspace holds
up to 20 multisig wallets. They scan like single-key wallets, with the same gap
limit.

An **address-list wallet** is a fixed list of addresses, for a wallet whose
keys you cannot or do not want to import. Paste one address per line,
`addr(…)` descriptors, Bitcoin Core's descriptor JSON or the address export of
Sparrow or Specter. Repeated addresses are merged, and lines that are not an
address of this network are listed with the reason. A list holds up to 10,000
addresses, an address can be in one list only, and a workspace holds up to 100
lists. Every refresh reads every address in the list, since there is no gap to
stop at. Labels in a Sparrow or Specter export are not read; import them
afterwards as [BIP-329 labels](#bip-329-labels).

Both kinds count towards the workspace limit of 50,000 wallet addresses, and
both count as your own wallets in Provenance, Flow and Holdings. The Wallet
workbench's transaction, coin and address tabs, wallet review and BIP-329
label exchange still cover single-key wallets only.

### Importing many wallets

New wallets are scanned one after another. A progress panel stays at the
bottom of every workbench while the import runs, and the wallet list shows each
wallet as queued, scanning, done, partial or failed. **Retry** scans a partial
or failed wallet again, **Pause** and **Resume** restart the current wallet,
and **Cancel** ends the import. Finished wallets are kept, and one failing
wallet does not stop the others. You can keep working meanwhile; analysis runs
once when the import ends.

### Refresh

Adding a wallet starts its first refresh. **Refresh** finds history, loads
transaction details, checks coins and updates analysis. Scanning reads receive
and change histories through your node in bounded batches, using a gap limit,
a maximum index (up to 1,000 per branch) and a transaction budget. Your key
never leaves the browser, but your node sees the script hashes it is asked
about. Reaching a limit or cancelling leaves the view incomplete, not empty. An
address whose history exceeds your server's limit is skipped and shown as a
warning on the wallet.

**Automatic refresh** is on by default for workspaces with up to 10 wallets.
It checks one wallet at a time, at most one per minute, and each wallet again
after the refresh interval (15 minutes by default), pausing in hidden browser
tabs. A background check rereads only addresses with history and the gap after
them. Turn it on or off, and change the interval and discovery limits, in the
wallet's **…** menu (**Automatic refresh**, **Refresh settings**). The choice
is saved with the workspace.

### Review a wallet

The **Wallet** workbench shows one wallet at a time, with the wallet picker,
the observed balance, **Refresh** and **Last refresh** in its header. Problems
and incomplete checks appear in a notice with the available recovery action.
**Your wallets** lists every imported wallet and, under **Your addresses**,
every address you confirmed as yours outside them, wherever you confirmed it.
Each address shows its last checked balance and loaded history when known,
opens in the Transaction view, and **Remove** withdraws the confirmation.
Five tabs share one list and one detail panel:

- **Transactions** lists known history, newest first. Received, Sent, Transfer
  and Unknown describe the wallet's net effect; an ordinary payment includes
  its fee. Sent and received rows show the provenance class of their coins, with
  **?** when something needs a label and **!** for a warning.
- **Coins** lists unspent outputs found by the last coin checks, with their
  dates. A failed check keeps earlier observations without renewing them.
- **Addresses** offers **Wallet (all)**, **Wallet (receive)**, **Wallet
  (change)**, **Sources** and **Destinations**. Sources and destinations are
  the outside addresses one hop away; they are evidence, not identities.
- **Counterparties** manages the people and services you deal with. See
  [Counterparties](#counterparties).
- **Review** collects open questions: transactions without a purpose, payments
  without a sender or recipient, used addresses without a description, and
  analysis findings to assess. Answer a question by filling the field, or mark
  it **Unknown**, **Not needed** or **Later**. Moves between your own wallets,
  withdrawals from an own account and linked swaps never ask who sent them,
  because their history is inherited.

Select a row to open its details: amount, fee, block, labels, counterparties
and review state, with **Transaction flow** below showing inputs and outputs
around the transaction. **Show on graph** and **Isolate** open the record in
Flow. Checkboxes, Ctrl/Cmd+click and Shift+click select several rows for batch
edits, each one Undo step. Each tab remembers its filters, selected record and
scroll position per wallet.

### Counterparties

A counterparty is a reusable name for whoever sent or received coins: an
exchange, a friend, a merchant. Assign one from a row's Sender/Recipient field
or the counterparty icon; **Choose coins…** or **Choose outputs…** narrows it
to specific outputs. Associations describe who was involved, not who owns what.

Select a counterparty to edit its **Name**, **Category**, **Kind**, **Class**,
**Tags** and **Note**. **Kind** says how money moves with it: exchange, broker,
P2P cash, P2P online (with a **Platform** such as Bisq), ATM, mining,
employer, gift, merchant, person, **Own account** or **Swap service**. An
exchange, broker or ATM sets the class **KYC** and a P2P kind **noKYC**, unless
you chose a class yourself; a swap service has no usual class. The class
applies to every inflow from that counterparty. **Show in Transactions**
filters the wallet list to its activity.

## Provenance

**Provenance** follows each coin across all wallets in the workspace. You label
only the edges: who sent money in, with a **KYC** or **noKYC** class, and who
received money going out. Every move between your own wallets, including
change, inherits the senders and classes of the coins it spends. Inherited
values come from your labels; they are not proof of ownership, and anything not
labelled stays unknown.

Each coin gets one status:

| Status                                             | Meaning                                                                          |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| **KYC**                                            | Only from sources you marked KYC                                                 |
| **noKYC**                                          | Only from sources you marked noKYC                                               |
| **Mixed**                                          | KYC and noKYC coins combined                                                     |
| **KYC + outside coins**, **noKYC + outside coins** | One class plus unclassified coins from outside your wallets (**Partly unknown**) |
| **Unknown**                                        | Only from sources you have not classified                                        |

Each class has its own shape as well as its colour, here and in Flow.

### Overview

Provenance opens on **Overview**: one bar splits your current coins by class,
with the BTC amount, share and number of coins for each, and a table breaks the
same classes down per wallet. Click a class or a wallet to open **Coins**
filtered to it. **Next steps** counts what is left, such as **Label 5 incoming
payments** or **Review 3 possible own wallets**, and opens the matching
section; **Start in Flow** opens the oldest open question in Flow with its
quick labels instead. Every section has a one-line description under the tabs.

### Inflows to label

Each row is an incoming transaction that still needs a sender or a class,
across every wallet, with its date, amount and receiving wallet. Click **Add a
sender…** to pick or create a counterparty, and press **KYC** or **noKYC**
(press the active one again to clear it). The tag button opens the full tag
editor and can tag one output of a transaction that paid several. A row leaves
the list once it has both a sender and a class. With a row focused, ↑ and ↓
move between rows, **S** opens the sender picker and **1** / **2** set KYC /
noKYC; **Shortcuts** lists these keys. **Oldest first** switches the order.

**Templates.** The sender and recipient picker offers ready-made
counterparties, such as **Kraken** (exchange, KYC), **Cash meetup** (P2P cash,
noKYC), **Bisq** (P2P online, noKYC), **Phoenix** (own Lightning wallet) and
**Boltz** (swap service, no class). Type to find more, such as **SideSwap**,
**Mining** or the merchants **Proton** and **Bitrefill**. A template creates
the counterparty with its kind and class and assigns it in one step.

**Bisq escrows to link.** After a [Bisq 1 import](#bisq-1) with its
`transactions.csv`, each Bisq payout that returns your security deposit is
listed with the deposit transaction it came from. **Link** (or **Link all**)
links the payout to that escrow. Only loaded transactions appear here.
You decide which links to confirm.

### Outflows to label

**Outflows to label** lists payments to addresses outside your wallets that
have no recipient yet, with the paid output and the coins that funded it. **Add
a recipient…** opens the same picker, with an output choice that separates
payments from change; **R** opens it from the keyboard. **Shared transaction**
marks transactions that also spent other people's coins (**Shared transaction
(CoinJoin)** when it is shaped like one), where an output may belong to one of
them.

### Accounts and swaps

Coins you send to your own exchange account or Lightning wallet and later
withdraw are still yours. Set that counterparty's **Kind** to **Own account**.
Payments to it then count as deposits, and every withdrawal it sends inherits
everything you paid in up to that block, plus the account's own class: a
withdrawal from a KYC exchange is always KYC, because the exchange knows the
address. A withdrawal before anything was paid in inherits nothing and stays in
**Inflows to label** until you classify it.

For a swap or peg (Boltz, SideSwap, Liquid), press **Link to outflow…** on the
inflow row. It lists outflows from the 48 hours before that paid out about the
same amount, less a 0.1 to 1% fee; tick the ones that belong to this swap,
choose the service and press **Link**. Nothing is linked automatically. A
linked inflow inherits exactly those outflows and leaves the list, and the
linked payment no longer needs a recipient.

**Black boxes.** The top of **Accounts and swaps** has one card per own
account: exchange accounts, Lightning wallets (Phoenix, Wallet of Satoshi,
Breez, Zeus, Strike), Liquid wallets (Aqua, Blockstream Green, SideSwap),
ecash (a Cashu mint, Fedimint) and other custodial wallets. Map Your Sats
only sees what crosses the chain, so each account is a black box: deposits
from your wallets, withdrawals into them, swaps and pegs linked through it and,
for an exchange account with trades, the buys and sells booked there. Payments
inside the account, such as Lightning or Liquid payments, stay out of sight.

Each card shows the kind, the class of what comes out, what went in and out,
the net, the balance and a small balance chart. **Deposits and withdrawals**
lists the movements; **Add** there assigns a payment from your wallets as a
deposit or a receipt as a withdrawal, for example a Lightning channel open as
a deposit and a cooperative close as a withdrawal. **Recorded balances** takes
the balance the account itself showed on a day (**Record balance**, with an
optional note). The difference to what went in and out on chain counts as
**Spent inside** (paid over Lightning, for example) or **Received inside**.
When more left after a recorded balance than it and later deposits explain,
that balance is marked; record another balance or add the missing deposit.
**Add account** creates an account from a template or by name, the kind menu
on a card changes its kind, and the graph button opens its transactions in
Flow. Every change is one Undo step.

**Lightning history.** A Lightning wallet's card takes its payment history as a
file: **Import Lightning history** reads a Phoenix CSV export, LND `lncli`
JSON (`listpayments`, `listinvoices`, `listchannels`, `closedchannels`), a
Core Lightning bookkeeper CSV (`bkpr-dumpincomecsv`, harmony or koinly), or the
CSV export of Blink, Zeus, Alby Hub or the Bull Bitcoin wallet. The preview
shows the new entries, those already imported and every row it could not read,
with the reason. When a file writes times without a time zone, choose the zone
of the device that exported it; nothing is assumed. LND channel lists have no
dates, so their entries
take the block time of the channel transaction; **Look up dates** fetches
transactions that are not loaded from your own node by txid. Imported payments
then appear inside the account: the balance and chart follow the history, a
recorded balance in its period only checks it and is flagged when it
differs, and **Lightning history** lists the entries. A channel open, close or
swap the history names that is not yet a deposit or withdrawal is offered for
adding, and a payment that arrived in another of your Lightning wallets is
shown as a transfer between your accounts. Nothing is added without you.
Payments to others appear as a note beside **Buys & sells**; only recorded
sales count in the tax calculation. Importing and removing a history are each
one Undo step. Removing a history keeps your answers and transfer decisions, so
importing the same file again brings them back.

The Blink, Zeus, Alby Hub and Bull Bitcoin formats were checked against
those wallets' source code, not against a real file. Check the preview
against your wallet before importing. What each one reads:

- **Blink**: Lightning and on-chain rows of the bitcoin wallet. A fee refund
  lowers the fee of its payment. Dollar-wallet (Stablesats) rows change no
  bitcoin balance; they are kept without an amount, with their payment hash
  and the dollar amount in the note.
- **Zeus**: export the invoices and the payments file; the on-chain file
  belongs to the wallet itself. The invoices file does not say whether an
  invoice was paid, so hide unpaid invoices in Zeus's activity filter before
  exporting. Zeus does not export payment fees, and invoice times are creation
  times. Cashu rows without a payment hash are skipped.
- **Alby Hub**: settled rows only. A missing payment hash is computed from the
  preimage, and the preimage is not kept.
- **Bull Bitcoin**: only Lightning payments, which the wallet makes through
  swaps. Add the wallet itself as a Bitcoin and a Liquid wallet for its other
  transactions. Received payments carry no payment hash in this export.

Destinations, invoices, node keys, user names and wallet IDs in these files
are never read.

**Small Lightning payments.** Once any Lightning history exists, **Ignore
Lightning payments under** appears above the cards: off, 1, 10, 100 or
1,000 EUR. The first Lightning history imported into a workspace sets 100 EUR;
a workspace that already had a history keeps it off and shows **Not chosen
yet** until you pick a value. An ignored payment asks nothing and adds no
source or class, but counts in every balance in full. Its value is the market
price at the payment's time, so the threshold needs EUR prices in **Buys &
sells**; without them nothing is ignored, and a payment without a price is
never ignored. A card then shows **N small payments under the threshold**
with the sats in and out. When small receipts make up more than 5% of what
entered the account, its withdrawals carry **+ small unclassified receipts** as
an unclassified source.

**Explaining Lightning payments.** Each Lightning card lists **To explain**:
payments above the threshold that are not a transfer, a link or already
answered. A receipt asks **From whom?**: another of your accounts (it then
counts as a transfer) or a sender, whose class the receipt then carries. A
payment asks **Where did it go?**: **Own account (a transfer)**, **Someone
else** (optionally with a counterparty), or **Ignore (still mine, no
recipient)**. Select several receipts or several payments to answer them
together. Ignored payments are counted in one line with **Ask again**. A
receipt cannot be ignored; it stays in the list until it has a sender or falls
under the threshold. An answer counts even when the payment is under the
threshold.

**Transfers between your accounts.** A payment from one of your Lightning
wallets or exchange accounts to another links the two accounts, and the
receiving account inherits what the paying one held at that time. The section
**Transfers between your accounts** works in steps:

1. The same payment hash on two accounts is linked at once, as exact evidence.
   **Not mine** undoes it.
2. Where a wallet exports only the preimage, the hash is computed from it on
   import, and step 1 applies.
3. The same amount within 10 minutes on two accounts is listed under **Likely
   transfers** when it is the only fit both ways; **Confirm** or **Not mine**.
   When several fit, they are listed together and you pick **This one**;
   nothing is linked by itself.
4. **Pair a payment with a receipt by hand…** for anything else.

Strike and River Lightning withdrawals and deposits take part through their
payment hash. **Confirmed transfers** and **Not transfers** list your
decisions, each with **Undo**. Flow draws a confirmed transfer as an edge
between the two account lanes.

**Round trips.** Coins you sent through Monero, another coin, ecash or a
service and got back are linked under **Round trips** with **Link a round
trip**:

1. **What went out**: on-chain outputs or Lightning payments, found by date
   range, BTC amount, txid, label or note.
2. **What came back**: inflows or Lightning receipts, found the same way.
3. **In between**: **Monero**, **Another coin or asset**, **Ecash**, **A
   custodial service** or **Something else**, with an optional name.

Then choose what the returning coins carry: **The sources and class of what
was sent** (the default; they are marked "via Monero" or "via" the name you
gave), the same plus a tag, or **Nothing: ask for a sender like any other
incoming payment**. Each card shows what was sent and returned and the
difference, and can be edited or removed. **Link to outflow…** on an inflow
also offers **Search all earlier outflows…** beyond the usual 48 hours, and
the same choice of what was in between. A round trip through Monero or
another coin can be recorded as a sale and a purchase for tax (see
[Tax events you confirm](#tax-events-you-confirm)); one through ecash or a
custodial service is no tax event.

For a swap or peg whose value sat in one of your accounts between the payment
and the payout, such as L-BTC in Aqua between a peg-in and a peg-out, choose
the account under **Through** on the linked inflow. The account then counts
the linked payments as deposits and the payouts as withdrawals; the payouts
still inherit exactly what the link says.

**Coins that came back** lists every inflow explained by an own account or a
link, with where it came from (such as **From Kraken**) and what was paid in,
or **No deposits before this withdrawal** or **Source unknown**. **Unlink**
removes a link.

### Coins

**Coins** lists current coins with their status. The totals at the top filter
by status, and the wallet menu narrows to one wallet, including confirmed own
wallets. A coin shows **Unspent** with a date when a check found it unspent;
otherwise a note counts the coins whose spend status was not checked.
**Incomplete** means a funding transaction is not loaded, so more sources may
apply.

### KYC + noKYC combined

This section lists the transactions that first combined KYC and noKYC coins,
including merges inside an own account or a swap link, and coins made mixed by
a class you placed on them. Moving an already mixed coin again is not a new
event. Below them, **noKYC coins revealed to a KYC service** lists payments of
noKYC coins to a counterparty classified KYC, or to one that sent you an inflow
you classified KYC.

### Sources

**Sources** shows each sender with its classes, the value it still holds in
current coins, the recipients its value reached and the EUR recorded as paid
and received. Payments into an own account appear separately as **Deposited
into own account**. The arrow on a row opens the record, and the graph button
opens it in Flow.

### Possible own wallets

Coins sometimes move between your wallets through an address none of them
holds, such as an old phone wallet or a wallet you never added. **Possible own
wallets** lists outside addresses that received coins from one of your wallets
and passed them on to another, through up to three such addresses, using only
loaded transactions. Each group shows its addresses, the path and how likely it
is to be yours: **Very likely** (85% or more), **Possible** (40 to 85%) or
**Unlikely** (below 40%). **Why?** lists the reasons: moving everything on in
full, coins only from your wallets, the same address type and a quick forward
raise the score; value going elsewhere, a payjoin-like spend, an outside input,
unloaded inputs or a round amount lower it. Paths stop at CoinJoins and at
transactions with more than 20 inputs or 10 outputs.

Press **This is mine** (optionally with a name) to treat the group as your own
unknown wallet: transfers through it become moves between your wallets and pass
their history on. **Reject** hides the group, even when more history is loaded
later. Both decisions appear under **Decided**, where **Undo** removes them and
the pencil renames a confirmed wallet. Inflow and outflow rows that a
suggestion explains offer **This is mine** directly. A suggestion is a
hypothesis, not proof of ownership.

**Search deeper (uses your node)** finds transfers whose middle transactions
are not loaded, for example wallet 1 to an old phone wallet and on to wallet 3
when only wallets 1 and 3 are added. It follows the outside inputs of the
payments your wallets received back through earlier transactions, asking only
your own node, and stops at the same CoinJoins and large transactions. Choose
how many levels to go back (1 to 4, 3 by default) and how many transactions it
may fetch (3,000 by default), then press **Start**. It runs in the background
while you keep working; **Pause** keeps its progress, also across locking and
reopening the workspace, **Resume** continues and **Cancel** discards the run.
The panel shows the depth, the transactions fetched and the connections found
so far, and afterwards when the last search ran and how many suggestions it
found. When your node has a spender index, the search also looks one step
forward from your payments. Suggestions it found are marked **Found by deep
search** with the number of hops on each path and are scored the same way as
the others. **This is mine** on such a suggestion also loads its path
transactions into the workspace; **Undo** reverses both. Fetched transactions
that can no longer change are kept, encrypted with the workspace, so a second
search is faster. The hosted version has no node of its own, so the panel is
disabled there.

![Possible own wallets with the Search deeper panel](screenshots/possible-own-wallets-deep-search.png)

### Trade details

**Add trade details** on an inflow row opens **EUR paid**, and on an outflow
row **EUR received**, each with an optional **Premium %** (zero or negative is
fine). Enter the euros that actually changed hands, premium included; a comma
works as the decimal separator. The **€/BTC** price is worked out from that
amount and the BTC received or paid, and is never stored. A blank field means
not recorded, not zero. **Trade details** adds the fee (EUR or BTC), payment
method, trade date, an order or withdrawal reference and evidence files. For
evidence, only the file name and a SHA-256 fingerprint computed in your browser
are kept; the file never leaves your device. With a EUR fee the price also
shows **incl. fee**, and with a premium the implied **market** price. The same
fields appear in the transaction details in Graph and Wallet, and they edit the
trade that **Buys & sells** shows for the transaction.

### Outside payments

**Outside payments** holds fiat payments for bitcoin you bought or sold outside
an exchange, such as a bank transfer to a seller on Bisq, RoboSats or Peach,
and matches each with the bitcoin that arrived or left. The tab counts the
open payments; **Buys & sells** links to it.

**Adding payments.** **Add payment** takes the date, amount, currency (EUR,
USD, CHF or GBP), **I paid (a purchase)** or **I was paid (a sale)**, and
optionally the platform, counterparty and a note. **Paste rows** takes rows
from online banking or a spreadsheet: date, amount, optional currency and text.
**Import bank file** reads a camt.053 XML statement, a Revolut CSV, the CSV
exports of N26, DKB, ING, Sparkasse and Volksbank, or any CSV whose columns you
map. Choose the time zone of times in the file; it starts at this device's
zone. The preview marks rows already saved and lists rows it skipped, such as
unbooked or reversed bookings. Tick the rows that were bitcoin trades: only
ticked rows are saved. The statement text is kept only when you tick **Keep as
note**. IBAN, BIC, account owner and balance columns are never read. The file
is read in this browser and not sent anywhere. The Revolut and bank formats
were built from public documentation and were not checked against a real
file, and the preview says so; check the rows before saving.

**Matching.** Select a payment to see the bitcoin that may have arrived or
left for it: on-chain inflows and outflows, Lightning receipts and payments,
and L-BTC. Each candidate has a match score and its reasons, such as the
premium against the market price, the time between payment and arrival, the
platform's way of settling and an escrow-shaped transaction. The platform comes
from the payment or its counterparty and sets the expected premium and time
window, for example Bisq 1 up to 7 days with a returned security deposit, Bisq
Easy up to 8 days, Peach 2 to 3% above market, RoboSats on chain 0.8 to 11%.
These bands are assumptions until real cases tune them. Scoring uses only the
price history saved in the workspace; without one in the payment's currency,
or without a price for that date, the payment shows **No price** and asks you
to load or import prices in **Buys & sells**. Prices are never fetched for a
single date. Transactions a trade already records, linked swaps, CoinJoins,
transfers between your own accounts, Lightning payments and receipts linked
in round trips, and hidden Liquid amounts are not offered. A returning
payment stays out of matching even if you turn off inheritance for the link.
If the bank payment names a seller and you have labelled the receipt, that
seller must be among its external senders. If the payment names no seller,
you can label the receipt later without losing the match.

For a Bisq 1 escrow, enter the BTC trade amount shown in Bisq without the
security deposit. Check the resulting deposit and premium before confirming.
The deposit must be 15 to 50% of the trade, with a 30,000 sat minimum.
For a sale funded together with the buyer, the card shows the possible
deposit range. It allows for both the deposit and payout fees if you took
the offer. If the mining fee is unknown, it uses the platform fee estimate.
If the deposit or premium falls outside the allowed range, check the amount
and the selected transaction. Only the trade amount counts for tax.

**This is it** confirms a candidate. It records a purchase or sale on that
transaction or Lightning entry with the payment's amount, the premium and the
counterparty, and for an on-chain purchase sets the counterparty as the
sender. **Undo match** removes that trade and the sender again. **Not this
one** hides a candidate; **Offer rejected again** brings them back. **Not a
bitcoin trade** dismisses a payment, **Open again** reopens it. A matched
payment's date, amount, currency and direction are locked until you undo the
match. Each of these is one Undo step. A payment that is not matched is a
record only and does not count for tax.

### Export inherited labels

**Export inherited labels** warns that the file is not encrypted and downloads
a BIP-329 file with one `output` record per wallet output, such as
`[MIXED] Coinbase, Joe`, current coins first, up to 10,000 records. An
incomplete output says so, such as `[KYC +unknown] Coinbase, missing data`.
Import it into Sparrow or another BIP-329 wallet for coin control. Your
workspace labels are not changed; importing the file into another wallet may
replace labels you set there.

## Graph and Flow

**Transaction view** opens Flow. Choose **Timeline** for wallet and exchange lanes or **Compact** for connected boxes. Compact opens with the transfer rows expanded. Each exchange deposit or withdrawal with a reported Bitcoin address or transaction ID has its own venue star. Deposits enter the star from the left and withdrawals leave it to the right. A CSV booking is a statement record. Dotted lines identify its reported address and wallet associations. A dashed transfer arrow identifies a statement pair. The board expands the observed outputs between a matched withdrawal and deposit. Solid arrows connect successive spends. You can inspect the path under **On-chain paths**. Loaded wallet payments also show sender and recipient stars, including identified on-chain movements into or out of a Lightning account. Buys, sells, fees and other internal exchange entries are available in **Buys & sells**. Click a booking star to inspect it. Browser Back returns to the previous board or address list and Forward reopens the booking. Yellow **?** markers identify missing information. Use **Show** to find reported addresses with an open ownership question or a positive balance at their most recent check. In the **Scan** tab, select an address or wallet, load its address history and choose a transaction. Use **Check balance** for a fresh observation when connected. **My wallet** can represent an address you marked as yours without naming a wallet. Choose **Fit** to frame the whole board. When the graph also has Bitcoin transactions, use the **records** count in the toolbar to move to the imported records. The toolbar remembers your choice in this browser. In Timeline, an imported exchange account has its own lane even before a Bitcoin transaction has been loaded. Click its name to see the recorded movements. Over the canvas, Ctrl + mouse wheel zooms around the pointer. Open **Address list** for statement addresses, bookings, ownership decisions and address lookups. **Import CSV** adds another statement. Once transaction data is available, follow its inputs and outputs on the same canvas.

Choose **Pan** to move the whiteboard. Choose **Select** and drag across the canvas to select the cards your rectangle touches. Shift-drag adds another area. Click individual cards to toggle them, or use **Select all on board**. In **Address list**, **Select all addresses** includes every page. A search or location filter narrows that action to the matching addresses. Choose **Mine**, **Not mine** or **Unknown** to update the selected addresses with editable ownership. Addresses derived from an imported wallet keep their wallet association. **Label**, **Tags**, **Bookmark** and **Comment** apply to the full selection. Comments append to each existing note. Undo reverses a batch in one step.

With a connected node, opening the view automatically checks the recorded BTC outputs and searches
backwards from each deposit to the withdrawals. It uses blockchain IDs when available, or a unique
output matching the network-valid address, BTC amount and a block time within 72 hours of
the booking. A Bitcoin.de booking reference can narrow this search when the address history contains the same transaction ID. The app still checks the output, amount and timing. If Electrum cannot serve historical data, the node-enabled laptop package can use the configured mempool instance. The failed-lookup group identifies which operation needs another attempt.
An address lookup covers up to 100 history transactions per address. Each path scan
covers up to six transaction steps (including five intermediate transactions), 200 examined
transactions and 30 seconds per target group. If part of an address history fails to load,
**Bookings without an on-chain match** groups the bookings by reason and shows any single matching output found so far. **Retry lookup** checks
the node again. The search needs a uniquely matched output for both ends of a path. Select **Open path in Flow** to inspect the actual
spent outputs. No custody decision, trade linkage or cost basis is recorded by this search.
In **Address list**, filter by exchange or search by address or wallet name. Reused addresses appear once. Each address shows its dated bookings, amounts and exchange references. A deposit can list the exchange's receiving address. Open a loaded transaction to follow its inputs and outputs in Flow. Bookings without a network-valid address have a separate list.

The **Graph** workbench puts **Flow**, the transaction timeline, in the centre.
**Entities**, **Tags**, **Wallets** and **Bookmarks** sit on the left, and the
Inspector and **Scan** on the right. **Hide panels** in the Flow toolbar gives
Flow the whole width.

### Look up activity

Type a transaction ID, an address or an outpoint (`txid:index`) in the lookup
field (Ctrl/Cmd+K). Something already loaded is selected and opened in Flow
immediately, even offline. **Previous** beside the field also loads one or two
levels of earlier transactions; it is off by default.

With a transaction selected, **Load previous txs** adds one earlier level. For
an output, **Open creating tx** loads the transaction that created it and
**Find spending txs** looks for transactions that spent it, up to 500
candidates per action; repeat to continue. If the optional Core spender index
is configured, its answer is used directly. An empty result is not proof that
an output is unspent. The refresh icon in the Inspector checks an output's
current UTXO status on demand.

Links ending in `#?s=txid`, `#?s=txid:index` or `#?s=address` show a banner;
open or unlock a workspace, then click the reference to add it and open Graph.

### The workspace's entities

The workspace keeps the transactions, outputs and addresses you added: what you
looked up, loaded or added from Flow or a scan. **Entities** lists them, and
Flow starts from them when nothing is selected. Loaded evidence you never added
stays available to analysis and scans without being listed. **More filters**
narrows the list by type, labels, tags, wallet, amount, loaded evidence and
bookmarks, and **Show connections (+N)** adds loaded one-hop neighbours. The
eye control switches between **Shown**, **Hidden** and **All**.

### Flow

Flow starts from the selection: a selected transaction, the transactions that
create and spend a selected output, or the loaded transactions of a selected
address. Without a selection it starts from the transactions listed in
**Entities**, wallet transactions first and then newest first, up to 25.

Each box is a transaction. Its headline is your label, or the sender or
recipient, or the txid; badges mark **IN**, **OUT**, **MIX** (KYC and noKYC
combined), **UW** (your unknown wallet) and CoinJoins by implementation
(Whirlpool, Wasabi 1.x, WabiSabi, JoinMarket or CoinJoin). There are three ways
to open more:

- Click a box to open its details in the sidebar. The box then lists up to three
  inputs and three outputs, your own coins first and then the largest.
- **+N more** in an open box lists all of its inputs or outputs; Flow makes room.
- The arrows beside a box or a listed input or output follow the coins: to the
  transaction that created them (**Follow these coins back**) or the one that
  spent them (**Follow these coins**). Without a connection to your node, an
  arrow whose next transaction is not already known is dimmed and says **Needs a
  connection to your node**; one that is known still works. If following fails,
  the reason appears beside the box.

What Flow fetches is kept for the session only; a transaction the workspace does
not hold offers **Add to workspace**.

Time runs from left to right under a header of dates and block heights. Long
stretches without transactions shrink to a marker such as "… 1,785 blocks".
From top to bottom Flow shows:

- **In**: where coins came from. A labelled sender is a chip with its name, the
  amount and the class colour, at the time of the payment, with a line down to
  the transaction that received it. Several payments from one sender at one
  time share a chip ("Kraken ×5"). Outside transactions you followed that fed
  your wallets sit here too.
- **? Unknown source**: payments without a sender, shown as "?" and the amount.
- Your own accounts outside the chain (exchange accounts, Lightning, Liquid and
  ecash wallets), one hatched lane each with the kind's icon, its name and what
  moved through it (in, out, net, spent or received inside). The lane draws the
  account's balance over time; deposits from your wallets run up into it and
  withdrawals come down out of it at their transactions, and swaps and pegs
  through the account pass through it. Payments to and from an account connect
  to its lane instead of appearing as chips. Click the lane's name for its
  movements and **Open in Provenance** (**Accounts and swaps**).
- Your wallets, one lane each: a transaction sits in the lane of the wallet
  whose coins it spends, and an incoming payment in the lane of the wallet that
  receives it. A lane shows the wallet's balance when every coin's spend status
  is known. Confirmed unknown wallets follow, as **Unknown wallet: name**.
- **? Unknown destination**: payments without a recipient. The outputs of
  other CoinJoin participants share one chip, **CoinJoin participants (N)**.
- **Out**: where coins went, as recipient chips, and outside transactions you
  followed.

Every lane and band grows to fit what it holds, so boxes and chips never
overlap. A confirmed swap link (Boltz, SideSwap) is drawn as a dashed connector
labelled **⇄ Boltz** from the payment to the coins that came back. **Fit** or
**0** shows every lane.

Edges and box borders are coloured by provenance (KYC, noKYC, Mixed or outside
wallets). A dashed edge carries coins of partly unknown origin, a dotted edge
coins in your unknown wallet, and a thicker edge more bitcoin. Each edge shows
the amount it carries beside the transaction it enters, hidden when zoomed far
out. A small coin to the right of a box marks your outputs that a coin check
found unspent, with their amount and class; outputs whose spend status is
unknown get none. **BTC** and **sats** in the Flow toolbar switch the unit, and
the choice is remembered in this browser. The **Legend** explains the colours,
and the toolbar switches edges to script-type colours. The minimap sits under
the legend, beside the canvas.

Drag to pan, scroll to zoom, and use the arrow keys and **Enter** to move
between transactions. **Previous selection** and **Next selection** step
through what you visited, and **Back to selection** returns after a multi-item
view. Flow's own select, hide, labels and connection search act on the
explorer for this session; workspace labels are edited in the Inspector.

### Label what is unknown from Flow

A round **?** on a transaction means something only you can tell: who sent an
inflow, whether it was KYC or noKYC, or who received an outflow. A **!** marks
a warning: KYC and noKYC coins combined, or noKYC coins sent to a KYC service.

Click a mark, or a "?" chip in the **Unknown source** or **Unknown
destination** row, to open the transaction with its quick labels. Once
labelled, the chip moves to the **In** or **Out** band. For an inflow,
**Where did this come from?** offers ready answers (exchanges such as Coinbase,
Kraken, Bitpanda or Bitstamp, a cash meetup, Bisq, RoboSats or Peach, mining
or a gift), **Link to outflow…** for coins from your own wallet or a swap, a
search for any other counterparty, **KYC** and **noKYC**, and **Add trade
details**. For an outflow, **Where did this go?** offers a merchant, your
Lightning wallet, your exchange account, a swap, a P2P sale or a person. The
answers are saved exactly as in the Provenance worklists and undo the same way.
A warning explains what happened, and **Open in Provenance** shows the list of
such events.

A chip with a dotted outline and a wallet, **Possibly your wallet**, is a
suggested own wallet at that end, with its confidence (**Very likely**,
**Possible** or **Unlikely**); a dotted line joins its two ends when both are
shown. Clicking it offers **This is mine** with an optional name, **Reject** and
**Why?**, the same as in **Possible own wallets**, each one Undo step. Confirmed,
its addresses become an **Unknown wallet** lane; rejected, its ends are plain
unknowns again.

The Flow toolbar counts what is left (**11 to label · 3 possible own
wallets**). **Next unknown**, or **N** with focus in Flow, opens the next one in
time order and centres it with its quick labels; the arrow before it (or
**Shift+N**) goes back.

### Addresses in the Inspector

Selecting an address shows its **Transactions** and **UTXOs** in the Inspector,
under its details, loading history in the background. UTXOs come from the
server's current unspent-output check, not from loaded outputs. A history limit,
an unloaded detail or a missing balance is shown as partial or unknown; it never
means the address has no other activity. OP_RETURN outputs show decoded text in
the Inspector when possible.

### Select, hide and remove

**Select** in the Flow toolbar or in **Entities** turns on selection mode, and
Ctrl/Cmd+click toggles an item. The floating toolbar offers **Label**,
**Tags**, **Icon**, **Hide**, **Isolate** and **Clear**; **Isolate** lists only
the selection and starts Flow from it. Hiding keeps annotations; **Show in
Flow** in the Inspector brings an item back. The remove button deletes a loaded
transaction or stops watching an address, asking first when annotations would
be lost. Every batch is one Undo step.

## Annotations

Select an item and use the Inspector's **Annotations** section for its label,
notes, tags, icon and bookmark. Labels record your observations and never
change chain data. **Tags** group items with a name, colour and optional
description; create them from **Add or choose tags**, the batch toolbar or the
**Tags** panel. Tagging an address can include all of its outputs. **Group
existing labels** creates tags from matching labels, including imported ones.

The **Wallet** section below lists imported wallets whose addresses match the
selected item. For a transaction this means a matching input or output, not
ownership of the whole transaction.

**Imported descriptions.** Exchange, trade and Lightning exports often carry
a description, such as a note on a Bisq or Strike trade. These can become
transaction labels after a review. **Imported descriptions…** in the
workspace menu (also offered after an import that brings new ones, and linked
from the BIP-329 import) lists each transaction with its current and new
label and note. **Take over N descriptions** fills empty labels only; an
existing label is never changed, and the text goes to the note instead unless
the note already holds it. Payment hashes, invoices, addresses, amounts, fee
remarks and generated booking texts are left out. It is one Undo step.
Descriptions of Liquid transactions are not covered yet.

**Undo** and **Redo** in the header keep up to 15 steps for the current
session. Chain refreshes keep this history: Undo and Redo restore your edits
while keeping new observations.

## Buys & sells

**Buys & sells** lists every purchase and sale you recorded: the EUR values
entered in Provenance or a transaction's details, trades on your exchange
accounts and trades you add by hand. The Tax view counts trades from imported
files, purchases you enter to answer **Sold more than bought**, and the trades
you confirm (see [Tax events you confirm](#tax-events-you-confirm)); other
trades you enter by hand stay in this list and, with their fee bookings, appear
in the Tax view's notes as not counted. Each row is linked to a transaction (chain
icon), booked on a venue account (bank icon) or marked **?** when a buy or sale
is missing something, such as the BTC amount, the date or the link. Deposits and
withdrawals between your own places need nothing. **!** means the recorded
type does not match the linked transaction. **Next missing** opens the next
**?** row in its editor.

Select a balance in the **Holdings** sidebar to open the address list for that exchange or wallet in Flow. The sidebar can be hidden and reopened across the workspace. Under **Buys & sells**, **Trades overview** and **Tax** are sections you can collapse by their heading; both start open and the workspace remembers your choice. The section links jump to a section and open it. In the profit chart, **Review unresolved sales** opens the affected bookings and any identified source records. The panel lists each exchange account and the wallets with a positive recorded BTC balance.
Exchange balances use the account activity in the workspace. Wallet balances use the last saved
address checks. The view also lists wallets with incomplete or missing checks. If you only imported
exchange files, add your watch-only wallets and refresh them in **Wallet** to see their balances.

**The table.** Columns cover date, type, BTC, fiat amount, fee, price per BTC,
premium, wallet or account, counterparty with its kind, class, payment account
and reference. Click a heading to sort. A trade linked to a transaction takes
its type, amount, date, wallet, counterparty and class from the transaction
unless you enter them. Filters narrow the table, totals and charts by year or
date range, type, counterparty, kind, class, payment account, wallet or
account, and **Needs information**.

**Editing.** Click a row to open its editor; every field saves when you leave
it and can be undone. For a trade without a transaction, the editor suggests
wallet transactions that match by an imported transaction ID, by address, or by
amount (less a withdrawal fee) from an hour before to three days after the
trade; **Link** confirms one, or paste a transaction ID. Evidence keeps only a
file name and its SHA-256 fingerprint.

**Adding trades.** **Add trade** offers templates for a cash meetup, a P2P
online buy, a buy on a venue account, a cash sale and a withdrawal from a venue
account, or a blank trade.

**Venue accounts.** An exchange account such as Kraken is a custodial account,
not one of your wallets. **Add account** creates one on an own-account
counterparty with its class. Buys on the account and on-chain deposits add to
its balance; withdrawals subtract their amount and fee. Linking a withdrawal to
its inflow also names the account as the inflow's sender, so Provenance carries
the account's class to the coins. **!** on an account means more left it than
its recorded buys and deposits explain. Click an account to filter the table to
it. **All black boxes** opens every own account, with recorded balances, in
Provenance.

**Payment accounts.** **Payment accounts** keeps a list of how you paid or were
paid, such as cash, a bank account or a card. For a bank account only the last
four IBAN characters are kept, inside the encrypted workspace; exports name the
account and never include them.

### Import CSV

**Import CSV** recognises exports from Kraken, Binance, Coinbase, Strike,
21bitcoin, River, Cash App, Revolut X, Bitpanda, Bitstamp, Bitcoin.de and Bitvavo,
and the trade history of [Bisq 1](#bisq-1). Choose the venue
account or wallet the rows belong to under **Add to**; **Counterparty and
payment account** links every row to one of yours or a new one. **Map columns
instead** treats the file like any other CSV.

For a recognised exchange the app selects its matching venue account. If it has none,
the preview suggests a new account with the exchange name. You can edit the name or
choose an existing destination under **Add to**. The account is created when you
confirm the import. If several accounts match, choose which one to use. An existing
import template can supply a different destination. Reopening a file marks
previously imported rows as duplicates when you add it to the same account or to a
new one. Rows with the same reference on another existing account are not
duplicates, since two exchanges can use the same order number. Bisq trade IDs
are checked across all wallets and accounts.

For an exchange import, review the KYC classification of the destination account. New exchange accounts default to KYC. Existing accounts keep their recorded class unless you choose another. The classification applies to the exchange account and its withdrawals.

Bitvavo deposits and withdrawals record the asset, amount, separate fee and any
reported bitcoin address. Fiat funding, affiliate credits and rebates have
their own ledger types. A reported bank IBAN is reduced to its last four
characters. Open the entry to select its payment account once you have
verified the bank statement. A blank status requires you to verify settlement
and select the row. Pending movements stay out of the ledger. Review any
rebate applicable to an earlier purchase or sale when reconciling that trade's
cost or proceeds. The statement alone cannot identify which bank deposit funded
a particular purchase. A bitcoin address alone does not establish wallet ownership.

Bitcoin credited as River interest, a Bitvavo staking reward or a Bitcoin.de
Partnerprogramm, Welcome Btc or Kickback credit is imported as a BTC affiliate
credit (Kickback as a BTC rebate), with the statement's entry type as its note.
Like other credits it counts as acquired at its EUR value on the day received;
confirm the proposed market value or enter the documented one.

Bitcoin.de's **Rücküberweisung der Einzahlung** keeps its original description.
The signed account movement and currency determine whether bitcoin or fiat
came in or went out. The reference distinguishes the return from the original
deposit and any separate fee.

Any other CSV is mapped by hand:

- **Columns** lists each column with sample values. Map it to date and time,
  type, BTC amount, fiat amount and currency, fee and fee currency, transaction
  ID, address, reference, note, counterparty, payment account, wallet or venue
  account, or premium %, or leave it ignored. Suggestions come from column
  names in English and German.
- Beside the columns, set the **BTC unit** (BTC, mBTC or sats), the number
  format, whether negative amounts mean an outflow, the date order and the time
  zone of times written without one (UTC unless you choose another). Without a
  currency column, one fiat currency applies to every row.
- **Values** lists every distinct value of the type column, such as Kauf,
  Verkauf, Auszahlung or Purchase, with a suggested meaning: buy, sell,
  withdrawal, deposit, fee, buy or sell by sign, deposit or withdrawal by sign,
  or ignore. Counterparty, payment account and account names are listed the
  same way: link each to an existing one (close spellings are suggested), to a
  new one, or to none.

The preview shows every row as ready, to check (such as a buy without a fiat
amount, or a duplicate), error with the reason, or ignored. Rows already in the
ledger start unchecked, and errors are never imported. A buy of the same BTC
amount as a purchase you entered to answer **Sold more than bought**, dated on or
before that sale, is marked to check but stays chosen; tick **Replace the purchase
entered for a sale** to remove your entered purchase when the import adds the
imported one, so it is not counted twice. Rows for other assets and
Bitcoin.de account entries without an amount, such as Registrierung, are left out
and listed in one line with their row counts; they are not errors. A row where an
other asset was traded against bitcoin stays an error to review. Open **Why rows were skipped** to see the reason and source line numbers across the entire CSV, including rows beyond the preview limit. **Import** adds the
chosen rows, creates the new counterparties, payment accounts and venue
accounts, and saves the template, all as one Undo step.

**Templates.** **Save as template** keeps the mapping, value meanings, links
and **Add to** choice in the encrypted workspace. The next file with the same
header row uses it automatically (**Using template**); **Edit mapping** opens
it again and **Forget template** starts from suggestions. **Saved templates**
renames or deletes them.

### Bisq 1

**Import CSV** reads Bisq 1's `tradeHistory.csv` (English or German) as
**Bisq 1 (trade history)**. Each completed trade in a fiat market becomes a
purchase or sale on a Bisq counterparty (P2P online, noKYC), with the BTC
amount, the fiat volume, the deviation from the market price as premium, the
Bisq trade fee, and the short trade ID as reference. A fee paid in BSQ is named
in the note. Bisq writes local times without a time zone, so choose the zone
of the computer the export was made on; there is no default.

Add `transactions.csv` from the same Bisq with **Add transactions.csv**. It
finds each trade's transactions: a purchase gets its payout transaction, a
sale its deposit transaction, offered as links in the trade's editor. It also
checks each payout: a payout that is not the trade amount plus your security
deposit (for a purchase) or your deposit (for a sale) is reported, which
catches trades settled by mediation that Bisq still shows as completed.
Without `transactions.csv` such trades cannot be detected, trades get no
transaction ID, and the dialog says so.

After you [link the escrow](#inflows-to-label), open **Provenance > Accounts
and swaps > Coins that came back**. For a purchase, the amount you bought
comes from Bisq (P2P, noKYC). The rest of your payout is your security
deposit and keeps the history of the coins you paid in. The seller's coins
do not add any other sources to your payout. For example, if you bought
1,000,000 sats and received 1,150,000 sats, 150,000 sats are your own deposit.
If the imported trade doesn't tell the app how to split the payout, it shows
**Incomplete** and leaves both amounts unknown.

Correcting a Bisq purchase or sale keeps it in FIFO at the corrected amount.
The original trade ID still identifies duplicates when you import the file
again, even if you edit the displayed reference or move the trade. If you
clear the BTC amount, enter it again to complete the calculation. The app
leaves the payout split incomplete and never uses the full payout as the
purchase amount.

Cancelled offers are ignored. Mediated and arbitrated trades, disputes,
refunds, BSQ swaps and altcoin markets are reported, not imported. Bisq
trades count for tax like other imported trades. The importer was built from
Bisq's source code and was not checked against a real export; other languages
than English and German may show **Date not recognised**. For the security
deposits, see [Bisq escrows to link](#inflows-to-label).

### Prices, totals and charts

Opening the trade overview in the node-enabled app loads missing EUR market prices.
**Refresh prices** fetches one EUR history for all trades and saves it in the workspace. The laptop price package uses mempool.space. **Market prices** shows the source and available date range. Older observations can be weekly. A self-hosted installation can use its own mempool instead. If no price source is configured, a note links to the
[setup](deployment.md#optional-historical-prices-from-your-mempool-instance).
**Import prices** reads a price file instead: a mempool price JSON, a Kraken
OHLCVT CSV or a plain `date,price` CSV. A market price implied by a premium you
entered always wins.

The totals show BTC bought, sold and net, euros spent and received, average buy
price with and without fees, average sell price, recorded fees and the share
bought as KYC and noKYC. Trades in other currencies count in BTC but not in the
euro figures. The charts show net BTC bought over time, the price of each trade
and each trade's premium; with market prices, trades without an entered
premium get one derived from them, marked with \*. A premium is derived only
for a trade with a time and hourly market prices around it; a trade with only
a date, or in a period with daily or weekly prices, shows no derived premium.
**Refresh prices** replaces a saved history with the finest prices the source
offers.

Use the information button at the top right of a metric for its calculation.
**Fees & execution prices** shows recorded fees. Its information button compares purchases
and sales separately with their reference price and shows how many EUR trades could be compared.

**Profit or loss on BTC sales** shows an annual EUR result. Expand a year to see the months
in which sales were recorded. FIFO uses the full history, including trades you
entered by hand, which the Tax view leaves out. An incomplete period shows the
reason and, when available, a subtotal for sales with complete amounts.

### Withdrawals sent to someone else

A withdrawal stays yours unless you say otherwise. In the trades table, check
**Sent to someone else** on a withdrawal that paid, sold or gave BTC to another
person. The Tax view then counts it as a sale at the market price on that day.
Uncheck it to undo. A withdrawal matched to a deposit on another of your
exchange accounts has no checkbox.

On the transaction board you can also record whether a withdrawal address
belongs to you. This is optional. An address marked as not yours counts its
withdrawals as sent to someone else, and their checkbox shows as checked.
Uncheck a withdrawal to keep it as yours; its own checkbox takes precedence. Times entered in the editor use UTC.

### Tax events you confirm

Some trades enter the Tax view only after you confirm them. Each confirmation
is one Undo step, and the ledger CSV names the trade's source in its `source`
column.

- **T1, outside payments.** A payment matched in
  [Outside payments](#outside-payments) counts as a purchase or sale at the
  paid amount, but only while it is linked to its transaction or Lightning
  entry. If that link goes, for example because the transaction is removed,
  the trade stops counting until it is linked again. A payment you only typed
  in, without a match, never counts.
- **T2, trades typed on a transaction.** A purchase or sale you entered by
  hand on a transaction is listed in **Notes on the calculation** as not
  counted. **Count for tax** there counts it, and Undo takes it back. A trade
  without a transaction cannot be counted this way.
- **T3, small Lightning payments.** Payments under the
  [threshold](#accounts-and-swaps) (100 EUR by default for new Lightning
  histories) are not tax events.
- **T4, Lightning payments to someone else.** A Lightning payment you
  explained as **Someone else** is offered under **Lightning payments to
  record as sales**. Once you record it, it counts as a sale at the market
  price, routing fee included. Ignored and unanswered payments stay outside
  FIFO; **Calculation method** reports them per year in one line with their
  count, BTC and EUR value at the market price, and the threshold.
- **T5, round trips through another coin.** For a round trip through
  **Monero** or **Another coin or asset**, **Round trips through another coin
  to record** offers a sale at the market price when the bitcoin left and a
  purchase at the market price when it came back, per payment or for the whole
  round trip. The holding period starts again with the purchase. Gains or
  losses while you held the other coin are not part of this report. Amounts
  that are not known are never guessed. **Link again** reuses a purchase or
  sale you previously confirmed for that transaction. A transaction already
  reported by Bisq cannot count a second time. If you marked a Lightning
  payment as still yours, review that answer before recording the sale.
  Round trips through ecash, a custodial service or
  **Something else** create no tax event.

Liquid swaps into EURx or USDt are offered the same way, as before. Recorded
values use the market price until you enter another amount.

### Cost basis

Choose **Deutsch** in the header for German ledger and tax labels, help, dates and amounts.
Open **Buys & sells → Tax** (German: **Käufe & Verkäufe → Steuern**) for the German FIFO calculation. The year table shows the profit or loss on BTC sold within one year, and the BTC quantity covered.
Select a year to see each dated BTC sale. Expand **BTC sold after one year** for the older quantity, or an individual sale for its euro result.
Open a sale to see which purchases supplied its BTC, how long each portion was held,
and its share of the proceeds, cost and gain.

**Show FIFO step by step** (German: **FIFO Schritt für Schritt anzeigen**) next to
**Tax years** opens every buy, sale, BTC credit, BTC fee and withdrawal sent to
someone else in the order the calculation processes them. Each step shows its EUR
value, where that value comes from and the fees it includes; a sale also lists the
lots it used with their cost, share of the proceeds, gain, holding period and the
date from which each lot is tax-free. Below each step, the pool after it lists the
remaining lots, oldest first, and marks lots that are new, reduced or used up. Its
average cost is for information only; FIFO does not use it. Filter by year or to
sales and other disposals, download the steps as an unencrypted CSV, or choose
**Show in FIFO steps** on an opened sale to go to its step. The view is read-only;
**Open entry** closes it and opens the booking in the editor.

FIFO runs over one pool for all your BTC, across every imported exchange. Only
buys, sales and BTC credits from imported files and the BTC fees of those trades
count, plus purchases you enter to answer **Sold more than bought**, withdrawals
sent to someone else and the [tax events you confirm](#tax-events-you-confirm).
Any other trade you enter by hand, in Buys & sells or as trade details on a
transaction, stays in Buys & sells but does not count; the notes on the
calculation list it and any fee booking tied to it. A fee paid in BTC disposes
of those BTC at the
trade's own EUR price, not at the market price; only a trade without a EUR value
is valued at the market price, its fee included. A separate fee booking, in BTC or EUR, counts exactly like a
fee on the trade when it has the trade's reference on the same account or wallet,
or the trade's account and exact time of day, unless the two carry different
references; a shared date alone does not link it. A CSV fee row with an EUR fee
and no BTC amount is imported as such a fee booking. It is then part of the
trade's cost or proceeds, and its BTC leave the pool at the trade's moment,
directly after it, also for a trade with a date only. A fee booking that belongs
to no buy, sale or BTC credit, or an EUR fee on a BTC credit, is left out and
listed in the notes on the calculation.
Deposits, withdrawals and transfers between your own wallets and accounts are no
disposals. The BTC network fee of a withdrawal, on it or as a separate network
fee booking, leaves the pool from the oldest lots at the withdrawal's moment
without proceeds and without a taxable disposal, so the pool matches what you
hold. Bookings with the same time keep the order of the imported files.

**Sold more than bought** appears at the top of the Tax view when a sale needs
more BTC than you bought before it. Until you answer, those BTC count with
purchase cost 0 and within one year, and the year shows a warning icon. Answer
**Where did these BTC come from?** with **Import the missing CSV**, **Enter the
purchase** (its date, on or before the sale, and the total EUR cost; it becomes a
manual buy with its own holding period and, on the sale's day, counts before the
sale) or **Count with purchase cost 0**, which
keeps the assumption and moves the sale to the notes. The answer covers that
booking and that quantity: a separate fee booking of the sale is asked about on
its own, and the question returns when the booking later needs more BTC.

**Questions** lists each buy, sale or BTC credit without a EUR value, with the
market price on that day times the BTC amount as the proposal. Until you answer,
the calculation uses that value and marks the year and sale **Market price used,
please confirm**. **Use market price** stores the proposal, **Enter amount** stores
the actual amount (Enter saves), and **Use market price for all** answers every
proposal at once; each is one undo step. The stored value no longer changes with
the price series, and the trades table marks it **market price**. A BTC credit's
answer covers its gross BTC; when a BTC fee booking tied to it is added later, the
question returns. For a trade in
another currency, the trade details show the stored value as **Value in EUR**,
where you can correct or clear it. Without a
market price for the day, enter the amount; until then the result for that
booking stays incomplete.

**Notes on the calculation** lists the remaining gaps and assumptions: a booking
without a EUR value and without a market price, including a BTC credit without a
known cost, stays incomplete; a booking without a date or BTC amount is left out,
and the report withholds the annual assessment for its year and later years, or
every year when its date is missing, also for an undated withdrawal network fee;
acknowledged sales beyond the recorded purchases count with cost 0; trades
entered by hand are listed as not counted. The year CSV
then states **Incomplete**. **Download all years, unencrypted (CSV)** saves every tax year in one
unencrypted file: the same rows and summary per year as the year CSV, keyed by year.
Import the missing file or complete the booking to correct a note. Sales with missing details remain visible with
the reason. Other disposals, such as BTC spent on fees, also contribute to the
annual calculation. A partial subtotal includes only calculable lots. The table distinguishes an unmatched period, an
unvalued disposal and a measured gain of €0.

For example, buy 0.10 BTC for €2,000 in 2022 and another 0.10 BTC for €4,000 in
March 2024 at the same venue. Sell 0.15 BTC in June 2024 for €9,000, with no fees.
FIFO allocates €6,000 of proceeds to the older lot (gain €4,000) and €3,000 to
half of the newer lot (gain €1,000). The remaining 0.05 BTC cost €2,000, or
€40,000 per BTC. The historical purchase average across both buys is €30,000 per BTC.

For private German holdings the BMF starts with individual identification. Where
individual assignment is unavailable it describes FIFO for the holding period
and permits FIFO for valuation as a simplification. This view calculates that
FIFO scenario over all your recorded BTC together. [BMF guidance, paragraphs 53–62](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-03-06-einzelfragen-kryptowerte.html)

A direct BTC transfer between two of your own exchange accounts does not affect
the Tax view. For the moving average and the account balances, the app pairs a
withdrawal with its deposit automatically when both imported bookings uniquely
match in BTC quantity, share a valid Bitcoin address or reported blockchain
transaction ID, and have compatible timestamps within 72 hours. If both bookings
give only the same calendar date, the pair must also be unique among the
matching records. Exchange booking references alone cannot establish a match.
For Bitvavo or mapped CSV withdrawals with a recorded BTC fee, the app also
checks whether the debit includes the fee. A matched deposit supplies the
transferred amount; the withdrawal retains its original statement amount and
fee. Open the booking in **Trades overview** to inspect or unlink the match.
Use **Trades overview → Type → Fiat deposits and withdrawals** for bank
funding, or **BTC deposits and withdrawals** for bitcoin movements.

For an unmatched transfer, open the withdrawal or deposit. Under
**Direct venue transfer** (German **Direkter Transfer zwischen Börsenkonten**),
choose the matching entry on the other account, check both statements, then
choose **Confirm direct transfer**. A match requires the same transferred BTC
quantity and compatible booking dates. Confirm the pair only if the records
identify it as one transfer. A documented EUR cost can be entered on an
affiliate or rebate credit, including an explicit zero when supported by the
records.

The holding period uses the Berlin calendar. For a purchase on 10 March 2024,
11 March 2025 is the first sale date beyond one year.

The **Cost basis** control on the trades overview also provides a moving
average calculation and can be switched off independently of the Tax view. Its
disposals and **Realised gain** include trades you entered by hand.

### Export

**Export** warns that the files are not encrypted and saves the trades the
filters show as:

- **Ledger (CSV)** with every column, naming payment accounts only;
- **Kassiber (CSV)**, its generic import columns (Kassiber imports per wallet,
  so filter to one wallet or account first). Its fee column is BTC only: fee
  bookings charged only in fiat are left out, and a trade's fiat fees are named
  in its description, not added to its fiat value;
- **dali-rp2 manual**, three CSV files for in, out and intra;
- **BIP-329 rates (JSONL)**, with the exchange `rate` and fair market value
  `fmv` of linked purchases and sales and the outputs a purchase received.

## Analysis

Open **Analysis**, choose a scope and press **Scan**. **Workspace** uses every
loaded transaction, **Selection** follows the selected item, and each wallet is
also available directly. **Options** adjusts each tool and whether missing
input data is loaded first. Analysis runs locally and makes no requests beyond
loading missing inputs.

| Tool                          | What it reports                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| Equal-output detection        | Groups of equal, spendable outputs. A pattern, not a CoinJoin verdict.                             |
| Common-input ownership        | Tentative input groups, with skipped equal-output candidates and missing evidence made explicit.   |
| Address reuse                 | Repeated destinations in the scoped history.                                                       |
| Value flow and fees           | Input/output reconciliation and fees when all inputs are known; otherwise what is missing.         |
| Consolidation and fan-out     | Transaction shapes matching your thresholds, without assigning intent.                             |
| Script-type comparisons       | Input/output script patterns and optional change-like hypotheses.                                  |
| Imported-wallet intersections | Transactions touching more than one imported wallet, distinguishing overlap from independent data. |

Findings open in review-priority order with their evidence linked. **Show on
graph** opens the evidence in Flow and **Isolate** also filters **Entities** to
it. **Exclude** hides a finding until you restore it. A finding whose inputs
change is marked stale; refreshing data is not the same as rerunning analysis.
Findings never rewrite chain data, and annotations stay independent of them.
The [analysis notes](analysis-heuristics.md) explain what each tool can and
cannot claim.

## Connection scans

In **Transaction view → Connections**, **Scan all connections** checks the histories of known addresses through the configured backend. The default is three transaction hops upstream and three downstream per address. Choose one to five. The search follows observed spends and reports address pairs whose neighborhoods meet in a transaction. A meeting can be a shared ancestor or a shared later transaction. It does not establish who owns another address or which input paid a particular output. A partial result means some histories or branches could not be checked. The search admits up to 1,200 transactions and lists up to 200 address pairs.

When a scan finds transactions, the whiteboard switches to Compact and shows the hops around every scanned address. Statement addresses without observed transactions get their own box. Gray boxes are addresses and transactions you have not confirmed as yours. Click a gray address and choose **This is mine** or **Not mine**; one Undo reverts the answer. A confirmed address and the transactions it touches are no longer gray. Addresses of an imported wallet share that wallet's color and name; an address you confirmed outside an imported wallet stays plain. To narrow the view, choose a **Focus address**, or select a connected pair to open both neighborhoods. Clear **Show hop context on whiteboard** or choose **Hide hop context** to return to the ordinary board. When you select several addresses, the toolbar counts those already marked **Mine** and offers **Mine**, **Not mine** and **Unknown** for all of them. The scan report lasts for this unlocked workspace session.

Under **Address balances**, choose **Check all balances** to refresh known addresses, including addresses found in the current scan. Funded addresses show their last check time and balance in sats, including pending changes. A failed refresh leaves the previous dated observation in place. Successful checks are saved in the encrypted workspace.

Select a transaction or output and open **Scan** in the Graph inspector. Choose
a direction (**Both**, **Sources**, **Destinations**) and targets:

- **Neighbours** (default): the nearest 1,000 loaded entities, without
  fetching anything.
- **Listed entities** or **All workspace entities**: what **Entities** lists
  with its filters, or every workspace entity (up to 1,000).
- **Custom targets**: **Pick target(s)**, then choose items in **Entities** or
  Flow; **Done** applies, **Esc** cancels.

Defaults are 3 transaction hops, 200 examined transactions, 30 seconds and a
1,000-branch stopping point; advanced controls allow up to 8 hops, 1,000
transactions and 60 seconds. Findings stream into cards while the scan runs:

| Finding                                                                            | Meaning                                                                     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Funding / spending path                                                            | An observed path links the selection to a target.                           |
| Reconnection                                                                       | The found path and an existing route form a loop; Add reveals both.         |
| Shared ancestor / shared descendant                                                | Two paths meet at an earlier or later transaction or output.                |
| Many inputs / many outputs                                                         | A branch threshold was reached; add the path and pick a branch to continue. |
| Unspent output, Coinbase origin, Unspendable output                                | Natural path endings, listed under **Endpoints**.                           |
| Transaction unavailable, Lookup failed, Spend status unknown, Conflicting evidence | Evidence problems; **Recheck endpoint** retries one.                        |

**Add (+N)** adds a path as one Undo step and starts Flow from it. Dismissed
findings stay hidden if found again, and **Clear all results** removes results
without touching the workspace. Results are saved with the workspace, up to 20
scans of 50 findings each. A scan does not list every path or guarantee the
shortest one; no connection within the limits does not prove there is none, and
a shared transaction implies neither common ownership nor which input funded
which output.

## BIP-329 labels

BIP-329 files exchange labels with other wallets. They are **plaintext**: use
the encrypted workspace export for a full backup. **Import BIP329 labels** and
**Export BIP329 labels** in the workspace **…** menu cover the whole workspace;
**Import wallet metadata** and **Export wallet metadata** in the Wallet actions
menu cover the selected wallet. Choose the other software to use its field
meanings:

| Software                 | Imported into Map Your Sats                                           | Exported by default                                                 |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Generic BIP329 / Sparrow | Literal entity labels                                                 | Populated entity labels                                             |
| BTCPay Server            | Each repeated label becomes a tag; existing entity labels stay intact | One record per tag membership                                       |
| BlueWallet               | Transaction memos become Notes                                        | Transaction Notes, falling back to the entity label                 |
| Bitcoin Keeper           | Transaction text becomes Notes; address/output strings become tags    | Transaction Notes with label fallback; repeated address/output tags |

**Import** shows the changes before applying them. Existing labels and notes
are kept by default and tags merge; **Mapping** lets you replace text or choose
where memos go. Conflicting entries for the same item are left out until you
choose one; expand **Conflicting labels** to compare them. Malformed,
unsupported and wrong-network records are listed and skipped. Confirm the
file's network yourself: addresses and keys are checked, but transaction IDs
cannot reveal it. An import never downloads transactions, and each applied
import is one Undo step.

**Export** previews the actual file as a table or as JSONL before download. Key
labels are off by default and available for Generic and Sparrow only. Labels,
wallet names and counterparty names hold up to 255 characters, notes 10,000
and tag names 100; over-long values are left out unless you choose to shorten
them, with the result shown for review. Files over 5 MB or 10,000 records are
refused (BTCPay: 1 MB). BlueWallet export is available on mainnet only, and a
Keeper export needs one selected wallet. BIP-329 files do not carry icons,
bookmarks, tag colours, layout, findings or trades. The
[BIP-329 notes](bip329-interoperability.md) describe each profile in detail.

## The hosted version

At <https://map.privatopia.de> Map Your Sats runs with no server of its own.
**Open the demo workspace** on the start page opens made-up testnet4 data
without asking for its password; your edits stay in this browser until **Reset
demo** restores the original. The demo never loads chain data.

Keep your own wallets in a new workspace. Wallets you add get their addresses
derived in the browser. The workspace stays offline until the first action
that needs chain data: adding a Bitcoin or Liquid wallet (for its first
scan), **Refresh** on a wallet, or a lookup of a transaction or address that is
not loaded yet. Then the site asks **Connect to a public server?** and explains
what Blockstream will see. **Connect to Blockstream** loads chain data for
Bitcoin and Liquid from Blockstream's public Esplora server, for this
workspace only, and the action you started continues. **Stay offline** keeps
the workspace offline; the next such action asks again. The header then shows
**Public server: Blockstream**; click it for details. **Disconnect from
Blockstream** in the workspace **…** menu or in that dialog turns it off again
and stops running requests. **Connect to a public server…** in the same menu
asks again at any time. The site also asks again if the warning text changes,
and after you open a workspace file, even one exported while connected.

Some features stay off on the hosted site: the **Search deeper** panel of
Possible own wallets, **Find spending txs** and **Refresh prices**; import a
price file instead. Connection scans use only transactions that are already
loaded. You cannot enter your own server there. Matching
[outside payments](#outside-payments) and the
[small-payment threshold](#accounts-and-swaps) need EUR prices, so import a
price file for them too. Wallets with fixed scan floors (Bisq, Wasabi,
Samourai postmix) and address-list wallets ask Blockstream about more
addresses.
For those features and for full privacy, run Map Your Sats yourself next to
your own node.

Everything you enter is encrypted in this browser and never sent to
Privatopia. The banner can be dismissed; **Help > About Map Your Sats >
Connection** explains the mode again. See
[Privacy](privacy.md#the-hosted-version).

## Freshness and limits

Loaded data is a snapshot. Confirmation counts are not recalculated against the
tip, reorganisations are not detected automatically, and the connection
indicator reports whether your server and node respond, not whether they are in
sync. Reload a transaction when its current state matters.

Address and wallet loading fetch at most 500 transactions per action, and
funding and spending searches are bounded the same way. Workspaces hold up to
10,000 transactions, 50,000 graph records, 50,000 wallet addresses (all wallet
kinds together), 5,000 outside payments and 32 MiB of data before encryption, and browser quotas apply on top. Export before an investigation
grows large.

Blockchain block times are shown in UTC as `YYYY-MM-DD HH:mm:ss`; other times
are shown in your local time in the same format.

## When something fails

- **Backend disconnected**: check that network's RPC credentials and Electrum
  endpoint. The connection indicator in the header opens **Connection
  details**, which lists each configured network.
- **Network not configured**: add `.env.mainnet` or `.env.testnet4` to the
  server's configuration directory and restart. Core and the Electrum server
  must serve the same chain.
- **Transaction unavailable**: the node may lack the transaction or `txindex`;
  Map Your Sats also tries the Electrum server.
- **Incomplete history**: a limit was reached. Do not read "no activity" into
  data that could not be loaded.
- **Autosave failed**: export the unlocked workspace immediately. Another tab
  holding the same workspace requires a reload; unavailable storage requires a
  browser with IndexedDB or Web Locks.
- **Encryption unavailable**: use `localhost` or HTTPS. Plain HTTP on a LAN
  address is not a secure context.

Server setup is covered in the [deployment guide](deployment.md).
