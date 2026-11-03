# User guide

This guide explains every part of Map Your Sats. For a short walk from an
empty install to your first source-of-funds overview, start with
[Getting started](getting-started.md).

Map Your Sats is watch-only. You import public wallet information, look at
transactions and record what you know, without ever supplying a seed or private
key. Amounts are shown in BTC with eight decimals grouped for reading, for
example `0.00 025 000 BTC`; hover an amount for its exact satoshi value. Amount
inputs take whole satoshis and fee rates use sat/vB.

The app has five workbenches, chosen in the bar below the header:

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
- [The browser-only version](#the-browser-only-version)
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
password recovery.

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
Electrum SegWit wallets, depth 1 (`m/0'`). Receive and change addresses are
derived directly beneath it.

| Network  | Accepted encodings     |
| -------- | ---------------------- |
| Mainnet  | `xpub`, `ypub`, `zpub` |
| Testnet4 | `tpub`, `upub`, `vpub` |

Pick the script type your wallet uses: legacy, nested SegWit, native SegWit or
Taproot. `ypub`/`upub` and `zpub`/`vpub` fix the choice; `xpub`/`tpub` do not.
Compare the previewed first receive address with your wallet before scanning.
Master keys, descriptors, multisig and custom derivation paths are not
supported. A pasted private key or seed phrase is rejected.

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
search is faster. The browser-only version has no node, so the panel is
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

### Export inherited labels

**Export inherited labels** warns that the file is not encrypted and downloads
a BIP-329 file with one `output` record per wallet output, such as
`[MIXED] Coinbase, Joe`, current coins first, up to 10,000 records. An
incomplete output says so, such as `[KYC +unknown] Coinbase, missing data`.
Import it into Sparrow or another BIP-329 wallet for coin control. Your
workspace labels are not changed; importing the file into another wallet may
replace labels you set there.

## Graph and Flow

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

**Undo** and **Redo** in the header keep up to 15 steps for the current
session. Chain refreshes keep this history: Undo and Redo restore your edits
while keeping new observations.

## Buys & sells

**Buys & sells** lists every purchase and sale you recorded: the EUR values
entered in Provenance or a transaction's details, trades on your exchange
accounts and trades you add by hand. Each row is linked to a transaction (chain
icon), booked on a venue account (bank icon) or marked **?** when something is
missing, such as the BTC amount, the date or the link. **!** means the recorded
type does not match the linked transaction. **Next missing** opens the next
**?** row in its editor.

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
21bitcoin, River, Cash App, Revolut X, Bitpanda and Bitstamp. Choose the venue
account or wallet the rows belong to under **Add to**; **Counterparty and
payment account** links every row to one of yours or a new one. **Map columns
instead** treats the file like any other CSV.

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
ledger start unchecked, and errors are never imported. **Import** adds the
chosen rows, creates the new counterparties, payment accounts and venue
accounts, and saves the template, all as one Undo step.

**Templates.** **Save as template** keeps the mapping, value meanings, links
and **Add to** choice in the encrypted workspace. The next file with the same
header row uses it automatically (**Using template**); **Edit mapping** opens
it again and **Forget template** starts from suggestions. **Saved templates**
renames or deletes them.

### Prices, totals and charts

**Refresh prices** loads the EUR price history from your own mempool instance
through your server, once for all trades, and keeps it in the workspace. If no
mempool is configured, a note links to the
[setup](deployment.md#optional-historical-prices-from-your-mempool-instance).
**Import prices** reads a price file instead: a mempool price JSON, a Kraken
OHLCVT CSV or a plain `date,price` CSV. A market price implied by a premium you
entered always wins.

The totals show BTC bought, sold and net, euros spent and received, average buy
price with and without fees, average sell price, premiums, fees and the share
bought as KYC and noKYC. Trades in other currencies count in BTC but not in the
euro figures. The charts show net BTC bought over time, the price of each trade
and each trade's premium; with market prices, trades without an entered
premium get one derived from them, marked with \*.

### Cost basis

Off by default. **FIFO** matches each sale with the oldest coins still held.
Each exchange account has its own queue and all your wallets share one, so
moves between your wallets keep the purchase date and a withdrawal carries the
account's oldest coins. Each disposal shows proceeds, cost, gain, the shortest
holding period and whether the coins were held for more than a year, counted by
calendar as German private sale rules do: coins bought on 10 March 2024 pass
the year when sold on 11 March 2025 or later. **Moving average (Austria)** uses
the average cost of each account and of the wallets instead. Inflows nobody
recorded as buys, such as gifts, have an unknown cost, and unrecorded sales have
unknown proceeds; unknown is never counted as zero. Trades marked **?** are left
out until complete. This is a working aid, not tax advice.

### Export

**Export** warns that the files are not encrypted and saves the trades the
filters show as:

- **Ledger (CSV)** with every column, naming payment accounts only;
- **Kassiber (CSV)**, its generic import columns (Kassiber imports per wallet,
  so filter to one wallet or account first);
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

## The browser-only version

At <https://map.privatopia.de> Map Your Sats runs with no server behind it.
**Open the demo workspace** on the start page opens made-up testnet4 data
without asking for its password; your edits stay in this browser until **Reset
demo** restores the original. Keep your own wallets in a new workspace. Wallets
you add get their addresses derived in the browser, but lookups, wallet
refreshes and price refreshes are off; import a price file instead. Everything
you enter is encrypted in this browser and never sent anywhere. The banner can
be dismissed; **Help > About Map Your Sats > Connection** explains the mode
again. See [Privacy](privacy.md#the-browser-only-version).

## Freshness and limits

Loaded data is a snapshot. Confirmation counts are not recalculated against the
tip, reorganisations are not detected automatically, and the connection
indicator reports whether your server and node respond, not whether they are in
sync. Reload a transaction when its current state matters.

Address and wallet loading fetch at most 500 transactions per action, and
funding and spending searches are bounded the same way. Workspaces hold up to
10,000 transactions, 50,000 graph records, 50,000 wallet addresses and
32 MiB of data before encryption, and browser quotas apply on top. Export before an investigation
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
