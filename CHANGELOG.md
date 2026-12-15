# Release notes

## [Unreleased]

## [0.1.0] - 2026-12-15

Map Your Sats by Privatopia is a hard fork of chaingraph by Remco Ros. It keeps
chaingraph's watch-only wallets, encrypted workspaces and local analysis, and
turns them into a tool for tracing where your own coins came from.

### Provenance

- **Label only the edges.** Record who sent each incoming payment and whether
  it was KYC or noKYC, and who received each outgoing payment. Moves between
  your wallets inherit their history, so change and transfers never need a
  label.
- **See where your coins stand.** The Provenance Overview splits current coins
  into KYC, noKYC, Mixed, Partly unknown and Unknown, per wallet, with next
  steps. Worklists collect the inflows and outflows still to label, with
  keyboard shortcuts and counterparty templates such as Kraken, Cash meetup,
  Bisq, Phoenix or Boltz.
- **Follow coins through accounts and swaps.** Mark a counterparty as an own
  account (an exchange account or Lightning wallet) and its withdrawals inherit
  what you paid in; link swap and peg payouts to the payments that funded
  them. **Accounts and swaps** lists both.
- **Liquid pegs and swaps.** Link a peg-in or a swap between Bitcoin and
  Liquid (Boltz, SideSwap, Aqua) to the payment that funded it, and its
  payouts inherit that payment's origin. Liquid data that is not loaded yet
  stays unknown.
- **Catch privacy mistakes.** **KYC + noKYC combined** shows where the two
  classes first met, including inside an account or swap, and where noKYC
  coins were sent to a KYC service.
- **Find forgotten wallets.** Possible own wallets suggests outside addresses
  that look like a wallet of yours, with a likelihood and its reasons; confirm
  or reject each one.
- **Export inherited labels** as BIP-329 records such as `[KYC] Kraken` for
  coin control in other wallets.

### Flow

- **A timeline of your coins.** Flow, adapted from am-i-exposed, shows time
  from left to right with one lane per wallet, coloured by coin origin, and
  marks CoinJoins by implementation. It replaces the earlier graph views.
- **Label from the graph.** A **?** marks what only you can tell, a **!** marks
  a warning. Quick labels answer "Where did this come from?" in a click, and
  **Next unknown** steps through what is left.

### Buys & sells

- **A ledger of purchases and sales** with venue accounts, payment accounts,
  fees, premiums, evidence fingerprints and a link to each transaction, with
  totals and charts.
- **Import CSV** from Kraken, Binance, Coinbase, Strike, 21bitcoin, River, Cash
  App, Revolut X, Bitpanda and Bitstamp, or map any CSV's columns and values
  yourself and save the mapping as a template.
- **Prices from your own mempool instance**, or from a price file.
- **Liquid swaps as trades.** A swap from L-BTC into EURx or USDt is
  suggested as a sale, a swap into L-BTC as a purchase, both valued at the
  market price of the day.
- **Optional FIFO or moving-average cost basis**, with unknown costs kept
  unknown.
- **Importer fixes** after a cross-check with Kassiber's importers: Strike
  dates read month or day first from the file's evidence (an undecidable file
  is refused), executed Strike target sales, Strike fiat fees and Lightning
  payment hashes, network fees counted once for Strike sends and Bitvavo
  withdrawals, and credits that were skipped: River interest, Bitvavo staking
  and Bitcoin.de Partnerprogramm, Welcome Btc and Kickback. If you imported
  Strike Activity files with numeric dates, Strike sends or withdrawals with a
  BTC fee, Strike buys or sells whose fee was inside the amount, or Bitvavo
  withdrawals with a fee, delete those files' trades and import them again;
  importing again alone skips the rows as already imported. For the missing
  credits and target sales, importing again is enough.
- **Exports** as a ledger CSV, for Kassiber and dali-rp2, and as BIP-329 rates.

### Wallets

- **Bulk import** of many wallets from a pasted list or a BIP-329 file, with a
  review before anything is added and a progress panel while they scan.
- **Umbrel and LND** on-chain wallets from `lncli wallet accounts list`,
  including LND's hybrid account and its large address gaps.
- **Liquid wallets** from CT descriptors (`slip77` or an ELIP-150 view key),
  with balances per asset (L-BTC, EURx, USDt and others) in Holdings and
  lanes in Flow. Amounts are unblinded in the browser. A self-hosted server
  reads Liquid from your own Elements node and Liquid electrs. `slip77` is the
  recommended form. A view key written per branch and index,
  `ct(xprv.../<0;1>/*,...)`, is a Map Your Sats extension that LWK refuses;
  its derivation is checked against elements-miniscript addresses.
- **Lightning history** for a Lightning account: import a Phoenix CSV, LND
  `lncli` JSON or a Core Lightning bookkeeper CSV. Channel opens, closes and
  swaps become the account's deposits and withdrawals, and a payment between
  two of your Lightning wallets shows as a transfer. Nothing is added without
  your confirmation.

### Running it

- **A hosted version** at map.privatopia.de with a made-up demo workspace that
  stays offline. A workspace of your own stays offline until you agree to load
  chain data for Bitcoin and Liquid from Blockstream's public Esplora server.
  Blockstream then sees your IP address and every address of that workspace,
  and can link them as one person's wallets. **Disconnect from Blockstream**
  turns it off. No own server URL, deep search, exact spender lookup or price
  refresh there, and connection scans use loaded data only; self-host with
  your own node for those and for full privacy. The consent belongs to one
  workspace: an imported workspace asks again before it loads chain data.
- **New names.** The Compose project, image and settings are now called Map
  Your Sats (`MAPYOURSATS_*`); `CHAINGRAPH_*` settings and existing network
  files keep working. Stop the old `chaingraph` Compose project once before
  upgrading.
- Workspaces saved by chaingraph open unchanged. Map Your Sats saves them in a
  newer format that chaingraph does not read.

### Privacy notes

- A Liquid descriptor holds a blinding key, and an ELIP-150 view key is a
  private key. Both can reveal amounts and assets but cannot spend. They stay
  in the encrypted workspace and never reach the server or Blockstream, which
  are asked about script hashes, not confidential addresses. Recognised
  spending keys are refused.
- Lightning history files are read in the browser and not uploaded; the
  entries you import are saved inside the encrypted workspace.

## [chaingraph 0.1.0] (upstream history)

The release notes below were written for chaingraph before the fork and are
kept as history.

Chaingraph is a self-hosted, watch-only Bitcoin workbench for understanding your
wallets and following activity on chain. Its first public release brings wallet
review, transaction exploration and local analysis together in encrypted
workspaces.

### Explore and review

- **Follow transactions.** Look up a transaction, address or output and follow
  it input by input and output by output in a 2D flow explorer fed by your own
  node. Keep what matters as workspace entities, filter or isolate them, and
  inspect address history. The transaction view
  connects inputs and outputs to their transaction, with navigation to exact
  outputs.
- **Understand your wallets.** Import account-level extended public keys for
  single-key legacy, nested SegWit, native SegWit or Taproot wallets. Browse
  transactions, coins, addresses and counterparties, with wallet net changes,
  dated balance observations and scan coverage. Manual and automatic refresh
  check discovered activity through your own nodes.
- **Work through reviews.** Describe transactions and used wallet addresses,
  add sender or recipient context, and assess linked findings. Record what you
  cannot identify, what needs no annotation and what to review later. Filter
  outstanding work, edit several records together, and move between related
  records and the graph without losing your browsing position.
- **Investigate patterns and connections.** Seven local analysis tools examine
  equal outputs, common inputs, address reuse, value flow and fees,
  consolidation and fan-out, script types and imported-wallet intersections.
  Findings link to their evidence. Bounded connection scans find funding and
  spending paths, shared ancestors and descendants, and loops; add a discovered
  path to the graph to explore it.

### Organize and save

- **Keep your own context.** Add labels, notes, colored tags, icons and bookmarks.
  Name counterparties and associate them with specific received coins or
  payment outputs. Annotations are shared across Wallet, Graph and Analysis.
  Undo and redo edits while keeping accepted chain refreshes in the current
  session.
- **Exchange wallet metadata.** Import and export plaintext BIP329 files with
  profiles for Sparrow, BTCPay Server, BlueWallet, Bitcoin Keeper and generic
  files. Compare conflicting entries before applying an import and inspect the
  export as a table or exact JSONL. Profiles handle labels, tags and transaction
  notes according to the destination's supported fields.
- **Save encrypted workspaces.** Workspaces save automatically in your browser.
  Open several at once, lock them when finished, and export encrypted backups
  to reopen in another browser. Saved records remain available without a chain
  connection for inspection, annotation, local analysis and connection scans
  within the loaded data.
- **Take the guided tour.** A guided tour introduces the workbench controls.

### Run on your own nodes

Run Chaingraph from source or with Docker Compose against your Bitcoin Core node
and Electrum server. Mainnet and testnet4 are supported, separately or together,
with an isolated node/server pair for each network. Native installs require
Node.js 24 or newer; the browser needs a secure context such as localhost or
HTTPS for encrypted storage.

### Privacy and evidence limits

- Chaingraph never accepts private keys or seeds and cannot sign or spend.
  Wallet derivation, scanning, analysis and encryption happen in your browser.
  Extended public keys stay there, while the read-only proxy and your upstream
  services see the transaction IDs and script hashes you query. The proxy keeps
  no database or lookup cache and is intended for one trusted user.
- Workspace contents are encrypted; names remain public. Passwords are not
  stored and cannot be recovered. Keep encrypted exports as backups. BIP329
  files are plaintext metadata, not complete workspace backups.
- Chain data is a snapshot, and searches have limits. Incomplete coverage does
  not establish a complete wallet balance or the absence of activity. A missing
  spending transaction does not prove an output is unspent.
- Analysis patterns are hypotheses, and named counterparties are your
  annotations. Neither proves ownership or identifies a person. Transaction
  links do not establish which input funded a particular output.
