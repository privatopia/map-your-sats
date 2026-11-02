# Using Map Your Sats

Map Your Sats is watch-only. You can import public wallet information, inspect
transactions and organize your own observations without ever supplying a seed or
private key. Amounts are shown in BTC with eight decimals grouped for reading,
for example `0.00 025 000 BTC`; hover an amount for its exact satoshi value.
Amount inputs take whole satoshis and fee rates use sat/vB.

Choose a light or dark theme and an accent color in **Help**. The light
Privatopia theme with Privatopia blue is the default; both choices are
remembered in this browser.

**Browser-only version.** At <https://map.privatopia.de> Map Your Sats runs with
no backend. **Open the demo workspace** on the start page opens made-up
testnet4 data without asking for its public password; your edits are kept in
this browser until **Reset demo** restores the original. Keep your own wallets
in a new workspace. Wallets you add get their first receive and change
addresses derived in the browser, but lookups, wallet refreshes and price
refreshes are off; import a price file instead. The banner can be dismissed;
**Help > About Map Your Sats > Connection** explains the mode again.

## Workspaces

A workspace holds transactions, wallets, annotations, analysis results and your
view. Create one with a **Name (public)** and a password of at least eight
characters. The name stays visible while the workspace is locked; the optional
description and everything else are encrypted. When the backend serves both
networks, choose mainnet or testnet4 at creation; every lookup in that workspace
uses its own Core/Electrum pair.

Open several workspaces and switch between them with the tabs in the header.
Edits save automatically; the status bar confirms when the encrypted copy has
reached browser storage, and Ctrl/Cmd+S finishes a pending save. Reloading the
page locks every workspace because the password is never stored. Reopen a saved
workspace from the Workspaces screen to unlock it, or delete a locked browser
copy there.

**Without a chain connection.** Inspect saved transactions and flows, reveal
saved neighbors, edit annotations, use bookmarks, run local analysis and scan
connections between selected loaded records. A missing transaction stays
incomplete. Coins show the dates and coverage of retained address checks;
no saved check means unknown, while a dated empty check means no coins were
observed for those addresses at that time.

**Guided tour.** The first-use tour covers the main controls. Restart it any time
from **Help → Show guided tour**; use **Tour contents** to jump to a
topic. The tour only previews panels and never changes your data.

### Backups and exchange

**Export workspace** in the header writes an encrypted file. Import it in another
browser and enter the password to reopen it. If that backend does not serve the
workspace's network, it still opens for offline inspection and editing with live
lookups disabled. Exports carry the whole workspace including its entities,
filters and annotations; they do not carry a blockchain connection. There is no password recovery.

Browser storage is per origin: the development server on port 3001 and a
production build on port 3000 have separate workspace lists. Small saves live
in localStorage, larger ones move to IndexedDB automatically. New saves use a
compressed encrypted envelope (v2); older uncompressed backups remain readable,
but older Chaingraph releases cannot open v2 files. Saving needs Web Workers,
Web Crypto and native gzip support; without them, existing saves stay intact
and new saves report an error.

**BIP329 metadata exchange is plaintext.** The workspace menu opens an import or
export dialog for the whole workspace. In Wallet, **Import wallet metadata** and
**Export wallet metadata** in the **Wallet actions** menu open the same dialog
scoped to the selected wallet. You can also choose selected
entities. Select the source or destination software to use its field meanings:

| Software                 | Imported into Map Your Sats                                           | Exported by default                                                 |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Generic BIP329 / Sparrow | Literal entity labels                                                 | Populated entity labels                                             |
| BTCPay Server            | Each repeated label becomes a tag; existing entity labels stay intact | One record per tag membership                                       |
| BlueWallet               | Transaction memos become Notes                                        | Transaction Notes, falling back to the entity label                 |
| Bitcoin Keeper           | Transaction text becomes Notes; address/output strings become tags    | Transaction Notes with label fallback; repeated address/output tags |

Generic and Sparrow support transaction, address, output and extended-public-key
labels. Unsupported types, such as input and silent-payment scan-key records,
are listed as skipped entries. Optional source fields such as `spendable`
and height are not applied to chain observations. Commas, brackets and other
punctuation remain literal text; strings are never automatically split into tags.

**Import shows Changes to apply before confirmation.** Existing nonempty labels and
Notes are kept by default; tag memberships merge. The **Mapping** section lets
you keep or replace existing text and choose where transaction memos or notes
are saved. Expand **More options** to apply explicit empty-label clears, create
labels from imported tags, choose a source account, or rename matching wallets
from key labels. Each applied import is one Undo step. Differing source
values for the same entity are excluded until you choose an account/origin or
explicitly select the first or last entry in the file. Expand **Conflicting labels**
to compare each entry's text, source line and origin before choosing. Source account
choices keep distinguishing path endings visible; expand the selected origin to
read it in full. Repeated BTCPay and Keeper tag records
merge instead. Origins are review context and are not saved as a separate
per-account annotation model.

Malformed, unsupported and wrong-network records can be excluded while you
import the valid records shown in the preview. Expand an outcome to see the
affected source lines and items. **Existing text kept** compares current and
incoming text and explains how to replace it; **Already up to date** means the
text or tag is already saved. Skipped entries are grouped by their reason, with
the relevant recovery action. **Other file fields** lists additional fields
that are left out. Confirm the file's source network: addresses
and public keys are checked, but transaction IDs cannot reveal the network.
Whole-workspace imports can retain metadata for references without a loaded
match; the count includes only items whose metadata will change. Wallet scope includes only references associated
through known wallet addresses and loaded script evidence. No import downloads
transactions or changes wallet scan coverage.

Labels, wallet names and counterparty names support 255 JavaScript UTF-16 units, Notes 10,000 and
tag names 100. BIP329 suggests 255 characters as a default rather than a universal
maximum. Over-limit values are excluded by default; explicit shortening shows
original and resulting text for review. Export shortening leaves native text intact.
Shortening preserves complete Unicode characters. Distinct names that would collide
after shortening and destination trimming are excluded. Files over
5 MB or 10,000 nonblank records are rejected as a whole. Exports use those same
safety budgets, with BTCPay's smaller 1 MB file budget; narrow the scope if the
download is blocked. BTCPay values are trimmed and limited to 50 UTF-16 units.
Sparrow ordinary labels use 255 and its key names use 16.

**Export previews the actual file before download.** Switch between **Table**
and **JSONL** to inspect the same page of records in file order. The table shows
the exported `type`, `ref` and `label`; expand a value to read it in full. JSONL
shows complete serialized lines, including escaped characters. Page controls
cover the entire export. **Text changes** compares original and exported text
when shortening or trimming applies. Oversized exports show totals and the
limit, with no file preview until the scope is narrowed.

Changing settings keeps the previous review visible while the preview updates;
Apply and Download become available when the new review is ready. Conflict and
shortening choices stay available to change back, and expanded results stay open.
If a preview cannot be prepared, **Retry preview** uses the same file and settings.
Escape dismisses an open question-mark hint first; the next Escape closes the dialog
and returns focus to its opening control or the workspace menu. The export footer
identifies the download as **Unencrypted JSONL** before you save it.

Key labels are off by default
and available for Generic/Sparrow only. Including wallet names as fallback key
labels is a separate option under **More options**. The **Content** section shows
which fields supply the destination's labels or transaction memos/notes. Its
tag choice can append readable tag names to that text; question-mark hints
explain the mapping with examples. BTCPay and Keeper can explicitly include entity
labels alongside tags. Single-string destinations can explicitly compose tags
into readable text such as `Shop payment [business, reviewed]`; on re-import
that string stays literal. BlueWallet and Keeper can use entity labels instead
of Notes for transaction text. Ordinary exports omit empty labels, so portable
clearing through other wallets is not promised.

BlueWallet is available only on mainnet for the audited release. Keeper exports
require one selected wallet: **Import into the matching wallet in Keeper**.
Map Your Sats exports origin-free records rather than inventing a descriptor with
an unknown master fingerprint or derivation path.

BIP329 files do not preserve icons, bookmarks, tag colors/descriptions, layout,
findings or the complete native metadata. Use encrypted workspace export for a
full backup.

## Look up activity

Type a transaction ID, an address or an outpoint (`txid:index`) in the quick
input (Ctrl/Cmd+K). An entity that is already loaded is selected and opened in
Flow immediately, even offline. The **Previous** selector beside the input loads one
or two levels of earlier transactions along with the lookup; it defaults to off
and both levels share a 500-transaction budget.

Links ending in `#?s=txid`, `#?s=txid:index` or `#?s=address` show a linked-lookup
banner and clear the reference from the address bar. Open or unlock a workspace,
then click the reference to add it and open Graph. The active workspace chooses
the network. If the lookup cannot complete, the banner stays so you can retry in
that workspace or switch to another. Use its dismiss button to discard the link.

With a transaction selected, **Load previous txs** adds one earlier level. For an
output, **Open creating tx** loads only the transaction that created it, and
**Find spending txs** looks for transactions that spent it (or any output of a
selected transaction). If the optional Core exact-output spender lookup is
configured for that network, a complete reply is used directly, including an
empty result. An empty result is not proof that the output is unspent. Otherwise
the search checks script histories through your backend, up to 500 candidate
transactions per action; repeat the action to continue. If that bounded fallback
reaches the configured address-history limit, the feedback explains whether the
Core lookup is not configured or could not be used, and keeps any verified
spenders already loaded. For an exact output with no loaded spender, the app can
check Core's current UTXO set and report an unspent observation, absent or
unknown. Absent is not the same as spent.

The refresh icon in the Inspector's top bar checks an output's **current UTXO
status** on demand, including mempool spends. The result is timestamped and kept
under **More details** for the current selection.

### The transaction view

Selecting a transaction or output opens a collapsible inputs/outputs view above
Flow. Inputs and outputs sit around the central transaction; long lists
start collapsed. Curved arrows connect visible rows to the transaction, with
emphasis on selected rows. They do not allocate inputs to specific outputs.
Select an input to follow its previous output while keeping the
current transaction open; select an output to see its creating transaction and
every loaded spending transaction in a chooser. A loaded spend can already show
an input's value, address and script before its parent is loaded. **Load
missing input details** fetches parents in a bounded batch where that evidence
is missing, with retry or continuation for partial results. OP_RETURN outputs
show decoded text when possible and hex otherwise. Use the expand icon to give
the view more height.

## The graph

The **Graph** workbench puts **Flow**, a 2D transaction explorer, in the centre.
**Entities**, **Tags** and **Wallets** sit on the left; the Inspector and
**Scan** on the right. **Hide panels** in the Flow toolbar gives Flow the whole
width.

**Wallets** lists the workspace wallets with **Refresh all wallets**. The
collapsed **Discovery settings** below hold the gap limit, addresses per branch
and automatic refresh that the next refresh uses; a selected wallet's
**Last check** in the Inspector shows the limits its last refresh used, and
**Transactions in this wallet** counts that wallet only, while Flow's note
counts the transactions listed in **Entities**.

### Workspace entities

The workspace keeps the transactions, outputs and addresses you added: what you
looked up, selected, loaded with **Load previous**, **Open creating tx** or
**Find spending txs**, or added from Flow or a scan. **Entities** lists them,
and they are where Flow starts when nothing is selected. Loaded evidence that
you never added stays available to analysis and scans without being listed.

### Flow

Flow starts from the selection: a selected transaction, the transactions that
create and spend a selected output, or the loaded transactions that pay or
spend a selected address. Without a selection it starts from the transactions
listed in **Entities**, wallet transactions first and then newest first, up to
25; a note says when more are listed. Filters and hiding therefore also change
where Flow starts.

Each box is a transaction with its inputs on the left and outputs on the right.
Its headline is your label for the transaction, with the txid beneath; without
a label it shows the sender or recipient name, or the txid. The bottom row names
the counterparty under a label, and carries the **IN**, **OUT** and **MIX**
badges. Expand an input or output to fetch the next transaction from your own node.
What Flow reads is kept only for the session; browsing never adds it to the
workspace. Clicking a transaction that the workspace holds selects it for the
Inspector without moving the view. A transaction your node returned but the
workspace does not hold opens with **Add to workspace** in its details, which
saves it and lists it in **Entities**; Undo takes it out of the list again
while the loaded transaction stays available.

**Timeline**, the default layout, is a time graph. Time runs from left to right
under a header of dates and block heights that stays at the top while you pan;
long stretches without shown transactions shrink to a marker such as "… 1,785
blocks", and transactions close in time may share a column, each one slightly
right of the one before. Every wallet with a shown transaction has its own lane,
named on the left. A transaction sits in the lane of the wallet whose coins it
spends, and an incoming payment in the lane of the wallet that receives it. A
confirmed unknown wallet gets a lane of its own. Transactions outside your
wallets, fetched by expanding, sit in an outside band: senders above the lanes,
recipients and later spends below. Transactions of one lane in the same block
stack inside the lane, boxes never overlap, and lines pass between boxes rather
than across them. Flow opens on the newest transactions at a readable zoom,
with every lane when they fit; **0** or **Fit** shows every lane. **Compact**
at the end of the Flow toolbar switches to the earlier column layout without
lanes, where the clock button orders columns by block instead of by expansion
step; Flow remembers the choice in this browser.

Selecting something in **Entities**, the Inspector or the lookup, or using
**Show on graph** from another workbench, moves Flow to it and centres it. A
transaction handed over from another workbench opens with its details shown.
When a scan path is added, or another workbench shows several transactions at
once, Flow starts from all of them until you select something else; **Back to
selection** returns earlier.

Edges and box borders are coloured by inherited provenance (KYC, noKYC, mixed
or outside wallets), in the same colours as the Coins chips. A dashed edge has
coins of partly unknown origin, and a thicker edge carries more bitcoin. The
legend beside Flow explains the colours, line styles and badges; it is open the
first time and remembers in this browser whether you closed it. The toolbar switches edges
back to script colours. Coins held by a confirmed unknown wallet keep their colour with a
dotted line, and transactions that touch one carry a **UW** badge. Transactions
shaped like a CoinJoin carry a badge naming the implementation (Whirlpool,
Wasabi 1.x, WabiSabi, JoinMarket or CoinJoin); **Find connection** stops at
them unless **Stop at CoinJoins** is cleared under its budgets, and auto-trace
stops there too. An output is shown as unspent only when the node confirms it is
in the UTXO set; otherwise it is marked spent with an unknown spender, or its
spender is unknown.

Drag to pan, scroll to zoom, and press **0** to fit. With focus in Flow, the
arrow keys move between transactions and **Enter** opens one. Ctrl/Cmd
shortcuts such as quick lookup keep working there. Flow's own select, hide,
isolate, labels and connection search act only on the explorer for this
session; workspace labels and tags are edited in the Inspector.

**Previous selection** and **Next selection** in the Flow toolbar step through
the entities you visited.

### Label what is unknown from Flow

A round **?** on a transaction's top-right corner means something only you can
tell: who sent an inflow, whether it was KYC or noKYC, or who received an
outflow. A **!** marks a real warning: KYC and noKYC coins combined, or noKYC
coins sent to a KYC service. Wallet transaction rows carry the same marks.

Click a mark to open the transaction with its quick labels at the top of the
sidebar. For an inflow, **Where did this come from?** offers ready answers
(an exchange such as Coinbase, Kraken, Bitpanda or Bitstamp, a cash meetup,
Bisq, RoboSats or Peach, mining or a gift), **Link to outflow…** for coins from
your own wallet or a swap, a search for any other counterparty, **KYC** and
**noKYC**, and **Add trade details** for EUR paid and the premium. For an
outflow, **Where did this go?** offers a merchant (Proton, Bitrefill or any
name), your Lightning wallet (Phoenix, Wallet of Satoshi), your exchange
account, a swap (Boltz, SideSwap), a P2P sale or a person, plus EUR received. A
counterparty that already exists under that name is reused. Everything is
saved exactly as in the Provenance worklists and undoes the same way; the mark
disappears once nothing is missing, and the answers stay open for trade
details. A warning explains what happened and **Open in Provenance** shows the
list of such events.

The Flow toolbar counts what is left (**12 to label**). **Next unknown**, or
**N** with focus in Flow, opens the next one in time order, rooting Flow on it
when it is not shown, and centres it with its quick labels; the arrow before it
(or **Shift+N**) goes back.

### The transaction flow panel

The transaction flow panel above Flow has collapsed, normal and full-height
views. Its two floating arrow buttons collapse, expand or restore its height;
double arrows move directly between collapsed and full height. Clicking the
title collapses an open panel or reopens it at normal height. With no applicable
entity selected, the panel keeps its height and title, clears its content and
disables its controls.

Selecting an address replaces the transaction lanes with a small Transactions /
UTXOs view. The address is admitted and selected immediately; history and
transaction details load in the background, so the panel can show progress and
partial rows while a long history is being fetched. Transactions show the
recorded block or mempool observation, loaded details, and amounts. Select a
transaction row to load it when needed, add it to the workspace, and open it in
the panel. UTXOs are the unspent outputs observed for the address at the last
check; selecting one opens its creating transaction and output when needed.
Balance and check times are shown when available. A history bound, unloaded
detail, or missing balance is shown as partial or unknown; it does not mean the
address has no other activity, owns the transaction, or has an unspent output
beyond the observation.

The Transactions tab groups observed history into clickable, collapsible Pending
and Confirmed sections, with pending transactions first. The UTXOs tab is
populated only from the backend's current unspent-output observation, not from
every loaded output. It shows confirmed and pending totals with matching
collapsible sections, with pending outputs first. Both tabs render a bounded
first page and offer **Show more** for larger observations. Confirmed rows show the
observed block and transaction timestamp when the creating transaction detail
is loaded; pending rows are marked as Pending. Confirmed transactions show their
fee rate and total fee when all input values and virtual size are observed;
otherwise fee evidence remains unknown. An unavailable timestamp remains
unknown. Blockchain block timestamps use UTC `YYYY-MM-DD HH:mm:ss` without a
timezone suffix. Other stored timestamps are kept as canonical UTC instants and
shown in the user's local time using the same format.

### Filters

**More filters** in **Entities** restricts the list by entity type, label or tag
state, wallet membership, satoshi bounds, loaded funding or spending evidence,
and bookmarks. Active filters appear as removable chips; **Reset filters** clears
all of them but never restores manually hidden entities. **Show connections
(+N)** also lists loaded one-hop neighbours of the current matches without
fetching anything; **Hide connections** returns to the matches. A tag's **Show on
graph** and a wallet's **Show wallet** set the matching filter. The transaction
flow panel has its own amount threshold; the selected output and unknown values
always stay visible.

The eye control in **Entities** cycles between **Shown**, **Hidden** and **All**,
so you can find items that hiding has removed from the list.

### Select several items

**Select** in the Flow toolbar or in **Entities** turns on selection mode:
checkboxes appear on rows, and Ctrl/Cmd+click toggles an item in the list or in
the transaction flow panel. **Select all (N)** takes the current filter results.
The floating toolbar shows the count, how many selected items are not listed,
and offers **Label**, **Tags**, **Icon**, **Hide**, **Isolate** and **Clear**.
**Isolate** lists only the selection and starts Flow from its transactions.
Batch labels and icons keep existing values unless you tick Replace. Every batch
is one autosave and one Undo step. Selections are cleared when you switch
workspaces.

### Hide, restore and remove

Eye buttons in **Entities**, the Inspector and the transaction flow panel hide
an entity from the list while keeping its annotations; **Show all hidden**
restores everything. **Show in Flow** in the Inspector opens the selection in
Flow and adds it back to the workspace if it was hidden or removed. The remove
button deletes a loaded transaction from the workspace, including its
input/output annotations, or stops watching an address while keeping shared
transactions. Annotated data asks for confirmation, and Undo restores either
action. Removing a transaction also drops parent context that nothing else uses.

## Annotate

Select an item and use the Inspector's **Annotations** section for its label,
notes, tags, icon and bookmark. Edits save automatically. Labels record your
observations and never change chain data.

**Tags** group items with a name, color and optional description. Create or
assign one from **Add or choose tags** in the Inspector, from the batch toolbar,
or from the **Tags** panel, which also searches, edits, deletes and shows tag
members. Tagging an address can include all of its loaded outputs, present and
future. **Group existing labels** creates tags from matching labels, including
BIP329 imports; review those groups before treating them as known
counterparties.

The **Wallet** section below Annotations lists imported wallets whose derived
addresses match the selected item. For a transaction this means a matching
input or output, not ownership of the whole transaction.

**Undo** and **Redo** in the header keep up to 15 steps for the current session.
Hover either for the next action. Chain refreshes preserve this history: Undo
and Redo restore your edits while keeping accepted observations. Explicitly
adding or removing a transaction remains undoable.

## Wallets

### Add a wallet

Open **Wallet** and choose **Add wallet**, then paste an account-level extended
public key: depth 3 (for example `m/84'/0'/0'`) or, for Electrum SegWit wallets,
depth 1 (`m/0'`). Receive and change addresses are derived directly beneath it:

| Network  | Accepted encodings     |
| -------- | ---------------------- |
| Mainnet  | `xpub`, `ypub`, `zpub` |
| Testnet4 | `tpub`, `upub`, `vpub` |

Pick the script type your wallet actually uses: legacy P2PKH, nested SegWit,
native SegWit or Taproot. `ypub`/`upub` and `zpub`/`vpub` constrain the choice;
`xpub`/`tpub` do not. Compare the previewed first receive address with your
wallet before scanning. Master keys, descriptors, multisig and custom derivation
paths are not supported.

To add several wallets at once, switch to **Several wallets** and paste one
wallet per line as `Name | key`, `Name<TAB>key` or `Name;key`, optionally
followed by a third field with the script type (`legacy`, `nested`, `segwit`,
`taproot`, `hybrid` or `p2pkh`, `p2sh-p2wpkh`, `p2wpkh`, `p2tr`). `hybrid` is
LND's m/49' account: nested SegWit receive and native SegWit change addresses.
Blank lines and lines
starting with `#` are ignored. **Load BIP329 file** adds the file's `xpub`
records, named by their labels. **Review wallets** shows each row's type, first
receive address and status before anything is added. For a plain `xpub`/`tpub`
without a type, the first two receive addresses and the first change address of
each script type are looked up through your backend; pick a type when several
or none have activity. Keys already in the workspace, in any encoding, and
private keys are skipped. Names and types can be edited and rows deselected.

#### Importing many wallets

New wallets are scanned one after another in a single import. A progress panel
stays at the bottom of every workbench while it runs, for example _Importing 12
of 30 wallets · Wallet 12: 140 addresses checked · 233 transactions · 2 min_.
**Wallets** lists each wallet as queued, scanning, done, partial or failed with
the reason, and **Retry** scans a partial or failed wallet again. **Pause**
stops the current wallet and **Resume** starts it again from the beginning;
**Cancel** ends the import. Wallets that finished are kept in both cases, and
saved progress is kept if the browser closes. One failing wallet does not stop
the others. An address whose history exceeds your server's limit is skipped and
shown on the wallet as a warning, not as a failed scan; its history is not read.

You can keep working while an import runs, including selecting wallets and
looking up transactions. Wallet analysis runs once over the imported wallets when
the import ends. Graph and Provenance update when you open them, and saving
happens at most every few seconds during the scan and once at the end.

Adding a wallet opens it in the Wallet workbench and starts its first refresh.
**Refresh** discovers history, loads available transaction details, checks coins
and updates analysis when material evidence changes.

Scanning queries receive and change histories through your backend in bounded
batches, using a gap limit, a maximum index and a transaction budget. Your key
never leaves the browser, but the backend and upstreams see the queried script
hashes. Reaching a limit leaves an incomplete view; cancel means incomplete, not
empty.

### Umbrel / LND

An Umbrel node's on-chain wallet is LND's wallet. LND does not follow a single
BIP44-style account: it uses three accounts, and plain xpub imports miss part of
the activity.

- `m/49'/0'/0'`: LND's hybrid account. Receive addresses are nested SegWit
  (P2SH-P2WPKH), change addresses are native SegWit (P2WPKH).
- `m/84'/0'/0'`: native SegWit (P2WPKH).
- `m/86'/0'/0'`: Taproot (P2TR). Newer LND versions send change from their own
  transactions here.
- `m/1017'/0'/…`: channel key families for Lightning channels. These are not
  address wallets and are not imported.

On a test network the coin type is `1'` instead of `0'`, and the keys are
`tpub`/`upub`/`vpub`.

To export the account list, open a terminal on the Umbrel (SSH or the Umbrel
terminal), find the LND container and run `lncli` inside it:

```sh
docker ps --format '{{.Names}}' | grep -i lnd
docker exec -it <lnd container> lncli wallet accounts list
```

The container name varies with the Umbrel version, for example
`lightning_lnd_1`. The command is read-only and prints JSON with each account's
address type, extended public key, derivation path and key counts. It contains
no private keys, but it identifies the whole wallet: treat it like an xpub and do
not post it anywhere.

In Map Your Sats, open **Add wallet**, switch to **LND / Umbrel**, paste the JSON or
use **Load file**, choose a name and select **Review accounts**. The review lists
one wallet per account (for example `Umbrel LND · nested`, `· segwit` and
`· taproot`, all in one color), accounts that are skipped and why, and the
channel key families that are left out. Wallets already in the workspace are
marked and not added again. The JSON is read in the browser; nothing is uploaded,
and only the created wallets are saved in the encrypted workspace. Text
containing a private key is rejected and cleared, and an export from a different
network than the workspace is refused.

LND hands out addresses that are never used, so gaps of more than 20 unused
addresses are common and a normal gap limit can stop too early. Each imported
wallet therefore checks LND's reported receive and change key counts plus 100
addresses on every refresh, regardless of the gap limit and above the
**Addresses per branch** setting, up to 5,000 per branch. The review shows how
many addresses that is; together with the other wallets it must fit within the
workspace's 50,000 wallet addresses. Activity beyond 5,000 addresses on a branch
is not found. Checking that many addresses makes each refresh slower and sends
more script hashes to your backend.

Without the JSON, choose **Account keys** and paste the three account keys.
Keep **Hybrid m/49' (LND)** selected for an LND node. Key counts are unknown in
this case, so refresh uses the normal gap limit; raise **Gap limit** in Refresh
settings if activity seems to be missing. The **Several wallets** list also
accepts `hybrid` as a type.

Channel opens, cooperative closes and force-close sweeps involve Lightning
channel scripts that are not part of these wallets. They appear as transactions
with your wallet's inputs or outputs next to outputs Map Your Sats does not
recognize.

### Review a wallet

The **Wallet** workbench shows one wallet at a time. The header shows the wallet
picker, observed balance and **Refresh**, with **Last refresh** beneath the balance.
Errors and incomplete checks appear in a notice with the available recovery action.
Missing evidence is unknown; a partial balance is identified as partial.
The actions menu contains **Wallet details**, **Add wallet**, **Automatic refresh**
and **Refresh settings**. Account-key reveal/copy lives in Wallet details.
Refresh runs wallet analysis when its inputs change and retries failed tools.

Five tabs share the existing list and detail panel, with **Transactions** first:

- **Transactions** lists known history, newest first, including missing details.
  Received, Sent, Transfer and Unknown describe the observed wallet effect.
  The signed amount is wallet outputs minus wallet inputs; an ordinary outgoing
  payment includes its fee. Details show wallet inputs, outputs, net change and
  the whole transaction fee. Incomplete inputs leave the effect unknown and
  offer loading. Collaborative transactions do not allocate the whole fee to
  your wallet. The label icon opens the transaction label editor; the counterparty
  icon opens its sender/recipient editor; the review icon opens the
  selected assessment in Review.
- **Coins** shows observed unspent outputs from discovered scripts. Refresh checks
  every discovered address in bounded batches. Successful observations retain
  their dates in the encrypted workspace. A failed check preserves previous
  observations without renewing them. An exact loaded spender excludes an old
  coin from current candidates; its dated observation and decisions remain saved.
- **Addresses** offers **Wallet (all)**, **Wallet (receive)**, **Wallet (change)**,
  **Sources** and **Destinations** in its **Addresses** selector. Wallet rows show
  their branch and index. The inspector shows a derivation such as
  `account/1/7`, relative to the imported account key; its full origin path is
  unavailable. These choices combine with search, labels, tags and **To review**.
  Sources and
  Destinations group observed one-hop address relationships,
  excluding this wallet's scripts. Missing source inputs can be loaded in bounded
  batches. These relationships are evidence, not proven identities or ownership.
- **Counterparties** manages reusable identities across the workspace. Create or
  search for identities using the inline Sender/Recipient field or the counterparty icon in a row
  footer. Check several names without closing the selector. **Choose coins…** or
  **Choose outputs…** beside a selected name opens its assignment in the same popover.
  Keep **This payment** or choose specific received coins/payment outputs. Wallet
  outputs and data outputs are grouped separately; **Apply** saves the assignment,
  while Back or **Cancel** leaves it unchanged. Associations concern exact incoming/outgoing transaction
  activity or an explicitly chosen address/output; they do not allocate value or
  infer ownership. Identity names, notes, tags, icons and bookmarks are ordinary
  annotations. Related transactions use an exact scope. Unlinking one association
  and deleting an identity are separate actions. Links survive wallet removal
  and reimport when their concrete activity remains saved.
  Select an identity to edit **Name**, **Category**, **Kind**, **Class**, **Tags**,
  **Note** or its icon beside each value. **Kind** says how money moves with it
  (exchange, broker, P2P cash, P2P online with a **Platform** such as Bisq,
  ATM, mining, employer, gift, merchant, person, **Own account** or **Swap
  service**); choosing exchange, broker or ATM sets **KYC** and a P2P kind sets
  **noKYC** unless you picked a class yourself. A swap service has no usual
  class, so choosing it clears the class the previous kind set. The class applies to every inflow from
  that counterparty. **Show in Transactions** filters the wallet list to its
  related activity. The **…** menu offers **Bookmark** and **Remove counterparty**,
  with confirmation before removal. Clicking a counterparty in Graph's **Bookmarks**
  opens Wallet's **Counterparties** tab with that identity selected in the current
  wallet. The list search clears to show it, and **Back to Graph** returns to Graph.
- **Review** groups unmet annotation goals and applicable finding assessments.
  A transaction label, note or tag describes its purpose; senders and recipients
  identify who was involved. Edit these fields in the record details. Answered
  questions disappear. Who sent or received a move between your wallets is
  answered by inheritance and never asked, and so is who sent an inflow that a
  link, a withdrawal from an own account or a confirmed own wallet already
  explains (see [Provenance](#provenance)). **Needs review** appears beside the relevant field;
  click it for the question, a shortcut to its editor, and **Unknown**, **Not needed**
  or **Later**. These keep the distinct cannot-identify, no-annotation-needed and
  review-later outcomes. The purpose question appears once beside **Label**, and
  **Label**, **Note** or **Tags** can answer it. Saved identities and their output
  scopes remain visible in the fields. Inherited associations identify and edit
  their source. These annotations satisfy their question without recording **Reviewed**.
  Findings require explicit assessment. **Cannot identify**, **No annotation
  needed** and **Review later** are distinct outcomes. Material evidence changes
  can reopen attention while retaining the earlier judgment; routine check dates
  do not. Filters select state, scope and reasons with OR semantics. One finding
  has one decision even when applicable to several scopes. Historical
  acknowledgments remain inspectable with their original dates and meanings.

Used wallet addresses on both derivation branches have one **Describe wallet
address** goal each. Reported history, a verified matching output or a verified
coin observation establishes activity; unused lookahead does not create a task.
The address's own label, note or tag answers its question. The same context can
describe coins at that address or through the existing one-hop wallet receipt
links, without copying annotations or answering transaction purpose. New activity
does not reopen an address-purpose decision. Removing its description restores
the saved disposition, or the unanswered question if none exists. Choose the
**Address description** review reason to filter these tasks by receive/change
branch. Review and ordinary browsing retain their filter choices separately.

Factual lists remain available without analysis. **Transactions to review (N)**
(or coins, addresses) narrows the current list to records with outstanding linked
work; the **Review** tab count covers every open review item in the wallet. The same inspector presents facts, annotations and
review decisions in the factual tabs and Review. Explicit decisions remain visible
with **Reopen** or **Return to review**, and making a decision keeps the record open. The list displays 40 matching rows at a time; **Show more** reveals the
next group. Accounting and related evidence expand on demand. Filters, inspected
records and editors remain stable through refresh
and goal satisfaction. Each tab remembers its filters, inspected record, scroll
position and revealed rows separately for each wallet. Returning to a tab resumes
that position, including any linked inspector and checked selection. Checked
selections and Back history last while the workspace is unlocked; reopening
restores saved browsing positions with no checked rows.

IDs stay visible above labels. Dates sit on the left of each row footer, with label,
counterparty and review actions on the right. Copy controls are in the inspector;
review icons show the number of outstanding items. **Inputs (N) / Outputs (N)**
expands one section with two columns, stacked when the inspector is narrow.
All tabs use plain selectable rows and the same inspector layout. Related transaction
and address links in Counterparties also retain their IDs above any labels.
Transaction inspectors show direction and signed wallet amount on the first row,
with the stable ID/copy beneath. A **Needs review** chip appears for outstanding
reviews. Address inspectors use matching titles for receive, change, source and
destination addresses, with the address and copy action beneath. The header
shows **Balance**, with transaction count and wallet-address derivation below.
Known zero balances remain visible. **Check balance** or **Refresh balance**
checks the selected address through your backend. Until checked, the balance
shows **Not checked**. Checked balances show their age. Balances come from dated balance or coin checks, never
from summing historical receipts. An incomplete transaction count shows how many
details are loaded; pending balance changes appear only when present.
Their metadata and findings use the same columns as Transactions, with related
transactions in **Address activity**. Coin and output inspectors show their
type, amount and outpoint/copy in the same header layout, followed by the coin
check and recorded block information. The exact address opens its inspector
when available. Coin check dates apply only to matching observed coins.
Counterparties show their name below the type heading, with wallet transaction
and workspace association counts. **Metadata** and related **Transactions**
sit side by side, with address and association details below. **Show on graph** and
**Isolate** icons sit beside **Transaction flow**; the custom icon editor sits
beside **Metadata**. Transaction headers show the UTC block timestamp with its
age, block height or status with recorded confirmations, network fee and rate, and available transaction
size beneath the identity and amount. **Metadata** groups **Label**,
**Sender/Recipient**, **Tags** and **Note** on the left, with **Review findings**
on the right. Coins and outputs use the same metadata/findings columns.
The columns stack when the inspector is narrow. Annotation
names use a fixed-width column, with smaller muted labels and larger foreground
values. Click a value to edit it. In transaction Metadata, a plus marks empty
fields and a pencil identifies editable values. Empty fields show
**Add a label…**, **Add tags…** or **Add a note…**. **Name** and **Category** in
Counterparties follow the same pattern. Click a sender or recipient value to edit
its selection; the small navigation icon beside it opens the counterparty.
Its sender/recipient selector keeps multiple selections open. **Choose coins…** /
**Choose outputs…** opens a focused **Received from** / **Paid to** view. Specific
assignments show addresses, labels, output numbers and amounts; saved assignments
remain visible beside the name. Icons are visible even without a label.

Annotation review chips sit beside their fields, with quieter indicators for
postponed and resolved decisions. **Review findings** in transactions, addresses and coins
holds the collapsible status checklist. **Mark reviewed** and **Later** are grouped with
each finding, with **Reopen** for existing decisions. Rows show concise fee or
script information; the help icon reveals longer technical details. Address and
coin titles retain navigation to the exact review target. Annotation popovers put
**Add sender** or **Add label** above **Unknown**, **Not needed** and **Later**.
**Add sender** opens the existing sender selector; **Mark reviewed** records a
finding assessment. Answered
annotation questions disappear; explicit decisions stay available to reopen.
**Transaction flow** spans the width below these groups and starts expanded for
transactions. Curved arrows connect visible inputs and outputs to the transaction,
with matching line and arrow colors for the selected record. The transaction card
shows its ID and input/output counts, annotation icon, label and tags, followed by
block time and fee information when known. Input/output cards show the address,
using the available width while retaining its ending and copy action,
with **Your wallet** at the bottom left when matched and the amount at the bottom
right. **Show on graph** and **Isolate**
remain in the flow header. Narrow panels stack
the lanes so amounts remain readable. Collapse it to hide the diagram. **Inputs/Outputs**, **Wallet
accounting**, and related records remain available below it. Available wallet records open in the
inspector with **Back**, preserving the list and its filters. External or unavailable
records have explicit graph actions. **Related** remains available for batch
selections sharing an address or transaction.
**Show in Transactions** and links into a record's review items open a temporary
view with **Back to Counterparties**, **Back to Transactions**, or the originating
tab. This return appears beside the related-activity or review filter and restores
the originating tab's position and selection, including when you have opened a
related record in its inspector. The inspector's own **Back** returns one record
at a time. The destination tab's earlier normal position is preserved for your
next ordinary visit, without the completed return link. Nested jumps
return one step at a time; annotations and review decisions remain saved.
Checkboxes, Ctrl/Cmd+click and Shift+click build a selection. The checkbox in the
list header selects every matching record, including rows below **Show more**;
the next column shows the displayed/matching count. Filtering keeps checked
records selected and reports those outside the current filter. Batch actions
apply to the complete checked selection. Batch edits are one Undo step each. A contextual
jump offers **Back to Wallet** and restores its originating control when available.

**Automatic refresh** is on by default for workspaces with up to 10 wallets and
off above that; turning it on or off is saved with the encrypted workspace and
always wins. It checks one wallet at a time, at most one per minute, the selected
wallet first, and each wallet again after the refresh interval (15 minutes by
default). Wallets checked within the interval before unlock are not checked
again at unlock. It runs across workbenches while unlocked, pauses in hidden
browser tabs and checks freshness on return. A background check rereads only
addresses with history and the gap after them, and checks coins only where that
history changed. **Refresh** always checks every address and its coins. Selecting
wallets and other foreground work never interrupt a refresh. A single refresh shows
its progress in the status bar with **Cancel**; several wallets use the import
panel. The header shows **Last refresh** after a complete refresh; balance
observations retain the separate dates of their contributing coin checks. Refresh
spins during a refresh without showing routine progress or completion messages.
A notice appears for errors, incomplete checks or unavailable chain data. A reached address-search limit offers **Refresh
settings** when it can be increased; the supported maximum is 1,000 addresses per
branch. Refresh still updates discovered addresses at that maximum. Interrupted
or incomplete checks offer **Retry refresh** when chain data is available. Use
**… → Refresh settings…** to change the interval and discovery limits. **Automatic refresh** in the same menu
turns periodic checks on or off; explicit Refresh and first-import refresh remain available.

Labels and counterparties are your annotations, not proven identities. **No wallet match**
means no match to discovered addresses. A co-spend warning describes the link
spending selected outputs together would publish; Map Your Sats has no coin selection,
signing or broadcast. Hiding amounts and balances is a separate planned feature.

## Analysis

Open **Analysis**, choose a scope and press **Scan**. **Workspace** uses every
loaded transaction; **Selection** follows the selected transaction, output,
address or wallet; each wallet is also available directly. **Options** adjusts
each tool's parameters and controls whether missing input data is loaded before
scanning. Analysis keeps its **Finding types** filter for algorithm categories;
Wallet calls its broader queue facet **Review**, which also includes the
current Analysis tools. **Older or unknown findings** appears there only when
applicable. Analysis counts cover all findings in the current result scope and do not change with the priority,
evidence or list pagination controls; before the first scan they show a dash.
Empty choices and groups are available through **Show all**.

| Tool                          | What it reports                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| Equal-output detection        | Groups of equal, spendable outputs. A pattern, not a CoinJoin verdict.                             |
| Common-input ownership        | Tentative input groups, with skipped equal-output candidates and missing evidence made explicit.   |
| Address reuse                 | Repeated destinations in the scoped history.                                                       |
| Value flow and fees           | Input/output reconciliation and fees when all inputs are known; otherwise what is missing.         |
| Consolidation and fan-out     | Transaction shapes matching your thresholds, without assigning intent.                             |
| Script-type comparisons       | Input/output script patterns and optional change-like hypotheses.                                  |
| Imported-wallet intersections | Transactions touching more than one imported wallet, distinguishing overlap from independent data. |

Findings open in review-priority order with their tips, affected entities and
supporting transactions linked individually. **Show on graph** selects the
evidence and opens it in Flow, starting from all supporting transactions when
there are several; **Isolate** additionally filters **Entities** to it, with a
removable chip. Both offer **Back to Analysis**. **Exclude** removes a finding's overlay
until you restore it. Changes to the inputs a finding depends on mark it
stale. Another confirmation alone does not invalidate a structure-only finding;
new input amounts can require a fee analysis to be rerun. Refreshing data is not
the same as rerunning analysis. Findings never rewrite the observed graph, and annotations stay
independent of them.

## Provenance

**Provenance** follows each coin across all wallets in the workspace. You label
only the edges, who sent money in and who received money going out, plus a
**KYC** or **noKYC** tag on each inflow. Every move between your own wallets,
including change, inherits the senders and tags of the coins it spends, so
those transactions never need labels. Inherited values come from your labels;
they are not proof of ownership, and anything not labelled stays unknown.

**Overview.** Provenance opens on **Overview**: one bar splits your current
coins by class (**KYC**, **noKYC**, **Mixed**, **Partly unknown** and
**Unknown**), with the BTC amount, share and number of coins for each, and a
table breaks the same classes down per wallet. Each class has its own shape as
well as its colour. Click a class or a wallet to open **Coins** filtered to it.
**Next steps** counts what is left, such as **Label 5 incoming payments** or
**Review 3 possible own wallets**, and opens the matching section; for incoming
payments and recipients, **Start in Flow** opens the oldest one in Flow with
its quick labels instead. Every section
has a one-line description under the tabs.

**Label inflows.** Open **Provenance → Inflows to label**. Each row is an
incoming transaction that still needs a sender or a KYC classification, across
every wallet, with its date, amount and receiving wallet. Click **Add a
sender…** to pick or create a counterparty, and press **KYC** or **noKYC**
(press the active one again to clear it). The tag button opens the full tag
editor and, for a transaction paying several wallet outputs, lets you tag one
output. A row leaves the list once it has both a sender and a classification;
the bar shows how many inflows are labelled. With a row focused, ↑ and ↓ move
between rows, **S** opens the sender picker and **1** / **2** set KYC / noKYC;
**Shortcuts** lists these keys. **Oldest first** switches the order.

**Label outflows.** **Outflows to label** lists payments to addresses outside
your wallets that have no recipient yet, with the destination output and the
sources that funded it. **Add a recipient…** opens the same picker, with the
output choice separating payments from change; **R** opens it from the
keyboard. Paid addresses are listed one per line, with more than three behind
**Show more**. **Shared transaction** marks transactions that also spent coins
from people outside your wallets (**Shared transaction (CoinJoin)** when it is
shaped like one), where an output may belong to one of them.

**Possible own wallets.** Coins sometimes move between your wallets through an
address that none of them holds, such as an old phone wallet or a wallet you
never added. **Possible own wallets** lists outside addresses that received
coins from one of your wallets and passed them on to another, through up to
three such addresses, using only transactions already loaded. Addresses spent
together or forwarded along the same path form one group; recipients that only
pay the same later address stay apart. Each group shows its addresses, the
transactions on the path and how likely it is to be yours: **Very likely**
(a score of 85% or more), **Possible** (40 to 85%) or **Unlikely** (below 40%);
hover for the score. **Why?** lists the reasons: everything moved
on in full, coins that come only from your wallets, the same address type and a
quick forward raise it; part of the value going to other addresses, a payjoin-like
spend, an outside input, inputs that are not loaded or a round amount paid in
lower it. Paths stop at CoinJoins and at transactions
with more than 20 inputs or 10 outputs. The graph button shows the path
transactions on the graph.

Press **This is mine** (optionally with a name) to treat the group as your own
unknown wallet: transfers through it become moves between your wallets, leave
the worklists and pass their senders and tags on. **Reject** hides the group,
and it stays hidden when more history is loaded later. Both decisions appear
under **Decided**, where **Undo** removes them and the pencil beside a confirmed
wallet's name renames it; they are saved, encrypted, with the workspace. Inflow
and outflow rows that a suggestion explains ask "Transfer through an unknown
wallet of yours?" with its likelihood and offer **This is mine** directly. A suggestion is a
hypothesis, not proof of ownership.

**Read coins, combined coins and sources.** **Coins** lists current coins with
their status: **KYC**, **noKYC**, **Mixed** (both), **KYC + outside coins** or
**noKYC + outside coins** (one class plus unclassified coins from outside your
wallets, grouped as **Partly unknown**) or **Unknown**. The totals at the top
filter by status; the wallet menu narrows to one wallet and also lists confirmed
unknown wallets. A coin shows **Unspent** with the date when a check found it
unspent; otherwise a note above the list counts the coins whose spend status was
not checked. **Incomplete** means a funding transaction is not loaded, so more
sources may apply. **KYC + noKYC combined** lists the transactions that first
combined KYC and noKYC coins, including merges inside an own account or a link
and coins made mixed by a KYC or noKYC tag you placed on them, and below them
**noKYC coins revealed to a KYC service**: payments of noKYC coins to a
counterparty tagged KYC or one that sent you an inflow you classified KYC. **Sources** shows each sender with its tags, the value it still holds in current coins and the
recipients its value reached. Payments into an own account are not recipients:
they appear separately as **Deposited into own account**. The arrow on any row opens the record in the
inspector, and the graph button opens it in Flow without adding anything else.
Flow colours edges by this status.

Sent and received transactions in Wallet show the class of the coins they
spent or received as a chip in the list and in the record details, with a **?**
or **!** in the list when the transaction needs a label or carries a warning.

In Wallet review, moves between your wallets, including a confirmed own wallet,
no longer ask who sent or received them; the record shows the inherited senders
instead. Inflows explained by a link or withdrawn from an own account do not ask
who sent them either. Transactions that also spend outside inputs still ask.

**Templates.** The sender and recipient picker offers ready-made
counterparties, such as **Kraken** (exchange, KYC), **Cash meetup** (P2P
cash, noKYC), **Bisq** (P2P online, noKYC), **Phoenix** (own Lightning wallet)
and **Boltz** (swap service, no class). Type to find more, such as **SideSwap**,
**Mining** or the merchants **Proton** and **Bitrefill**, which carry no class. A template creates the
counterparty with its kind and class and assigns it in one step.

**Own accounts and swaps.** Coins you send to your own exchange account or
Lightning wallet and later withdraw are still yours. Set that counterparty's
**Kind** to **Own account**. Payments to it then count as deposits into the
account, and every inflow it sends inherits everything you paid into it up
to that block, plus the account's own class: a withdrawal from a KYC exchange
is always KYC, because the exchange knows the address. A withdrawal from an
untagged account before anything was paid into it inherits nothing, so it
stays in **Inflows to label** until you classify it; its row says there were no
deposits into the account before this withdrawal. For a swap or peg
(Boltz, SideSwap, Liquid), press **Link to outflow…** on the inflow row. It
lists outflows from the 48 hours before that paid out about the same amount
less a 0.1 to 1% fee; tick the ones that belong to this swap, choose the
service and press **Link**. Nothing is linked automatically. A linked inflow
inherits exactly those outflows and leaves the list (unless a linked outflow
is not loaded and it stays unclassified), and the linked payment
no longer needs a recipient. **Accounts and swaps** lists every inflow explained
by an own account or a link, with where it came from (such as **From Kraken**)
and what was paid in, or **No deposits before this withdrawal** or **Source
unknown**, and **Unlink** removes a link. A payment into a wallet you confirmed under
**Possible own wallets** is a move between your wallets, so it is never offered
for linking.

**Record what you paid or received.** **Add trade details** on an inflow row
opens **EUR paid**, and on an outflow row **EUR received**, each with an optional
**Premium %** (zero or negative is fine). Once something is recorded the row shows
a summary such as "€3,000.00 paid · 6% premium · SEPA transfer" with a pencil
to edit it. Enter the euros that actually changed hands, premium included; amounts
take at most two decimals and a comma works as the decimal separator. The
**€/BTC** beside them is worked out from that amount and the BTC your wallets
received (purchase) or paid to outside addresses (sale); it is never saved. A
blank field means not recorded, not zero, so exchange withdrawals can stay
empty. **Trade details** adds the fee (in EUR or BTC), the payment method, the
trade date, an exchange order or withdrawal reference and evidence files. For
evidence, only the file name and a SHA-256 fingerprint computed in your
browser are kept; the file itself never leaves your device. With a EUR fee the
price also shows **incl. fee** (a purchase adds it, a sale subtracts it); with
a premium it shows the implied **market** price, so a positive premium means
above market whether you bought or sold. The same fields appear in a transaction's inspector and in Wallet
record details for purchases and sales, and they undo, redo and autosave like
other annotations. **Sources** shows the sum of EUR recorded as paid on each
sender's inflows and EUR received on the sales it funded. These fields edit the
same trade that **Buys & sells** shows for the transaction. Upstream Chaingraph
does not know trades and drops them if it opens the workspace.

**Export.** **Export inherited labels** opens a short dialog that warns the file
is not encrypted; **Download file** saves a BIP329 JSONL file with one `output` record per wallet output, such as
`[MIXED] Coinbase, Joe`, current coins first, up to 10,000 records. An
incomplete output says so, such as `[KYC +unknown] Coinbase, missing data`. Import it
into Sparrow or another BIP329 wallet for coin control. Your workspace labels
are not changed; importing the file into another wallet may replace labels
you set there.

## Buys & sells

**Buys & sells** lists every purchase and sale you recorded: the fiat values
entered on transactions in Provenance or a transaction's details, trades made
on your exchange accounts and trades you add by hand. Each row is either linked
to a transaction (chain icon), booked on a venue account (bank icon) or marked
**?** when something is missing, such as the BTC amount, the date or the link.
**!** means the recorded type does not match the linked transaction. **Next
missing** opens the next **?** row in its editor.

**The table.** Columns cover date, type, BTC, fiat amount, fee (fiat or BTC),
price per BTC, premium in percent and in fiat, wallet or account,
counterparty with its ramp kind, KYC class, payment account with the method,
and reference with the number of evidence files. Click a column heading to
sort. In a narrow window the table scrolls sideways and keeps status and date
in view. A trade linked to a transaction
takes its type, BTC amount, date, wallet, counterparty and class from the
transaction unless you enter them. Filters narrow the table, the totals and
the charts by year or date range, buys or sells, counterparty, ramp kind, KYC
class, payment account, wallet or account, and **Needs information**.

**Editing.** Click a row to open its editor. Every field saves when you leave
it and can be undone. For a trade without a transaction, the editor suggests
transactions in your wallets that match by a transaction ID an import
reported, by address, or by amount (less a withdrawal fee) within an hour
before to three days after the trade; **Link** confirms one. You can also
paste a transaction ID. **Unlink** keeps the type, amount and date the
trade showed. Evidence keeps only a file name and its SHA-256 fingerprint.

**Adding trades.** **Add trade** offers templates for a cash meetup, a P2P
online buy, a buy on a venue account, a cash sale and a withdrawal from a venue
account, or a blank trade. A new trade shows **?** until it is complete.

**Venue accounts.** An exchange account such as Kraken is a custodial account,
not one of your wallets. **Add account** creates it on an own-account
counterparty (new, or one you already use as a sender or recipient) with its
KYC class. Buys booked on the account add to its balance, on-chain deposits to
the account add too, and withdrawals subtract their amount and fee. Linking a
withdrawal to its inflow also names the account as the inflow's sender, so
Provenance carries the account's class to the coins: a KYC venue makes every
withdrawal KYC, and noKYC coins you deposited mix in. **!** on an account means
more left it than recorded buys and deposits explain. Click an account to
filter the table to it.

**Payment accounts.** Keep a list of how you paid or were paid, such as Cash,
a bank account or a card. For a bank account only the last four IBAN
characters are kept, inside the encrypted workspace; exports name the account
and never include them.

**Importing exports.** **Import CSV** reads an export from a recognised venue
automatically. Choose the venue account or wallet the rows belong to under
**Add to**; **Counterparty and payment account** links every row to one of
yours or a new one, and **Map columns instead** treats the file like any
other CSV.

Any other CSV is mapped by hand:

- **Columns** lists each column with sample values. Map it to date and time,
  type, BTC amount, fiat amount and currency, fee and fee currency,
  transaction ID, address, reference, note, counterparty, payment account,
  wallet or venue account, or premium %, or leave it ignored. Suggestions come
  from the column names in English and German.
- Beside the columns, set the **BTC unit** (BTC, mBTC or sats), the number
  format (decimal point or comma; thousands separators are skipped), whether
  negative amounts mean an outflow, the date order (detected from the file)
  and the time zone of times written without one. Times without a zone are
  read as UTC unless you choose another zone. Without a currency column, one
  fiat currency applies to every row.
- **Values** lists every distinct value of the type column, such as Kauf,
  Verkauf, Auszahlung or Purchase, with a suggested meaning: buy, sell,
  withdrawal, deposit, fee, buy or sell by sign, deposit or withdrawal by
  sign, or ignore. Values without a suggestion stay errors until you choose.
  Counterparty, payment account and account names are listed the same way:
  link each to one you have (close spellings are suggested), to a new one
  (a counterparty with its ramp kind, a payment account with its type, or a
  new venue account), or to none.

The preview shows every row with its status: ready, to check (a warning such
as a buy without a fiat amount, a negative amount on a buy, or a duplicate),
error with the reason (such as a date that was not recognised), or ignored.
Rows already in the ledger or repeated in the file start unchecked; errors are
never imported. **Import** adds the chosen rows, creates the new counterparties,
payment accounts and venue accounts they link to, and saves the template, all
as one step you can undo. Rows the ledger cannot accept are listed with the
reason afterwards.

**Templates.** **Save as template** keeps the mapping, the value meanings, the
links and the **Add to** choice inside the encrypted workspace, named as you
like. The next file with the same header row uses it automatically and shows
**Using template**: **Edit mapping** opens it again, **Forget template**
deletes it and starts from suggestions. **Saved templates** at the bottom of
the dialog renames or deletes them.

**Market prices.** **Refresh prices** loads the EUR price history from your
own mempool instance through the backend, once for all trades, and keeps it in
the workspace. If the backend has no mempool configured for the network, a
short note links to the setup in the deployment guide. **Import prices** reads
a price file instead: a mempool price JSON, a Kraken OHLCVT CSV or a plain
`date,price` CSV. The line above the charts says where the prices came from,
whether they are daily or weekly (older mempool prices are weekly) and when
they were refreshed. A market price implied by a premium you entered always
wins over the loaded prices.

**Totals and charts.** The totals show BTC bought, sold and net, euros spent
and received, average buy price with and without fees, average sell price,
premium paid on buys and premium earned on P2P sales, fees and the share
bought as KYC and noKYC. Trades in other currencies are counted in BTC but
left out of the euro figures. The charts show net BTC bought over time, the
price of each buy and sale and each trade's premium. When a market price
source is available, the price chart adds the market price and trades without
an entered premium get one derived from it, marked with *.

**Cost basis.** Off by default. **FIFO** matches each sale with the oldest
coins still held; each exchange account has its own queue and all your wallets
share one, so moves between your wallets keep the purchase date and a
withdrawal carries the account's oldest coins with their dates. Each disposal
shows proceeds, cost, gain, the shortest holding period and whether the coins
were sold more than a year after purchase. The year is counted by calendar, as
German private sale rules do: coins bought on 10 March 2024 are past the year
only when sold on 11 March 2025 or later; a sale on the anniversary itself is
still within it. **Moving average (Austria)** uses the average cost of
each account and of the wallets instead. Inflows nobody recorded as buys, such
as gifts, have an unknown cost, and payments nobody recorded as sales use up
coins with unknown proceeds; unknown stays unknown and is never counted as
zero. Trades still marked **?** are left out until complete. This is a
working aid, not tax advice.

**Export.** **Export** warns that the files are not encrypted and saves the
trades the filters show as a ledger CSV with every column, a Kassiber generic
CSV (Kassiber imports per wallet, so filter to one wallet or account first), the three dali-rp2 manual CSV files (in, out, intra), or BIP-329 records
with the exchange `rate` and fair market value `fmv` of linked purchases and
sales and of the outputs a purchase received.

## Connection scans

Select a transaction or output and open **Scan** in the Graph inspector. Choose
a direction (**Both**, **Sources**, **Destinations**) and a target scope:

- **Neighbours** (default): the nearest 1,000 loaded entities, chosen without
  direction bias and without fetching anything.
- **Listed entities** or **All workspace entities**: what **Entities** lists
  with its current filters, or every workspace entity including hidden and
  filtered ones (up to 1,000).
- **Custom targets**: **Pick target(s)**, then choose transactions or outputs in
  **Entities** or click saved transactions in Flow; **Done** applies, **Esc**
  cancels.

The scan summary shows transactions checked and the deepest hop reached from
either search side. Open its details for the number of connections found in that
run and its limits. Older saved scans may not have a recorded depth.

Defaults are 3 transaction hops, 200 examined transactions, 30 seconds and a
1,000-branch stopping point; advanced controls allow up to 8 hops, 1,000
transactions, 60 seconds and 1,000 branches.

Findings stream into cards while the scan runs:

| Finding                                                                            | Meaning                                                                     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Funding / spending path                                                            | An observed path links the selection to a target.                           |
| Reconnection                                                                       | The found path and an existing route form a loop; Add reveals both.         |
| Shared ancestor / shared descendant                                                | Two paths meet at an earlier or later transaction or output.                |
| Many inputs / many outputs                                                         | A branch threshold was reached; add the path and pick a branch to continue. |
| Unspent output, Coinbase origin, Unspendable output                                | Natural path endings, listed under **Endpoints**.                           |
| Transaction unavailable, Lookup failed, Spend status unknown, Conflicting evidence | Evidence problems; **Recheck endpoint** retries one.                        |

**Add (+N)** adds a path and its connecting links as one Undo step and starts
Flow from the path's transactions. Clicking a node in a path adds just that node
and opens it in Flow. Conflicting evidence allows only **Add
prefix**. Dismissed findings stay hidden if rediscovered; new scans keep earlier
results, and **Clear all results** removes them without touching the workspace
entities.
Results are encrypted with the workspace, bounded to 20 scans and 50 findings
each. Leaving Scan, switching workspaces or locking stops a running scan.

A scan does not enumerate every path or guarantee the shortest one. No
connection within the limits does not prove absence, and a shared transaction
implies neither common ownership nor which input funded which output.

## Transaction status

Transaction rows show input/output counts and a confirmation status from
recorded observations: a block height, **Unconfirmed** for a mempool
observation, or **Status unknown**.

## Freshness and limits

Loaded data is a snapshot. Confirmation counts are not recalculated against the
tip, reorganizations are not detected automatically, and the connection
indicator reports backend and upstream status, not synchronization. Reload a
transaction when its current state matters.

Coin checks store results only for addresses with history: an address whose
discovered history is empty holds no coins as of that scan.

Address and wallet loading fetch at most 500 eligible transactions per action;
funding expansion and spending discovery are bounded the same way. Workspaces
hold up to 10,000 transactions and 50,000 records, and plaintext is limited to
32 MiB before encryption. Browser quotas apply on top. Export before an
investigation grows large.

## When something fails

- **Backend disconnected**: check that network's RPC credentials and Electrum
  endpoint. **Connection details** lists each configured network.
- **Network not configured**: add `.env.mainnet` or `.env.testnet4` to the
  backend's configuration directory and restart. Core and Electrum must serve
  the same chain.
- **Transaction unavailable**: the node may lack the transaction or `txindex`;
  Map Your Sats also tries the Electrum server.
- **Incomplete history**: a bound was reached. Do not infer "no activity" from
  data that could not be loaded.
- **Autosave failed**: export the unlocked workspace immediately. Another tab
  holding the same workspace requires a reload; unavailable storage requires a
  browser with IndexedDB or Web Locks. Clearing site data deletes saved
  workspaces.
- **Encryption unavailable**: use `localhost` or HTTPS. Plain HTTP on a LAN
  address is not a secure context.

Backend setup is covered in the [deployment guide](deployment.md).
