# Provenance

Derived, read-only provenance for every wallet output in the workspace. The user
labels only the edges (who sent money in, who received money going out) and the
engine carries those labels through every internal move between their wallets.

The engine persists nothing. It reads three optional human annotations of the
workspace document: decisions about possible own wallets in
`annotations.ownWallets` (see below), a counterparty's `rampKind`
(`own-account` pools value) and the confirmed links in `annotations.bridges`.
`computeProvenance` is a pure function of the workspace snapshot: memoize it on
the immutable workspace
reference (or on `chainData.transactions`, `chainData.liquid`,
`wallets.definitions`, `wallets.liquid`, `annotations.entities`,
`annotations.tags`, `annotations.ownWallets`, `annotations.bridges`,
`counterparties` and, since version 11, `lightning`, `trades` when there are ledgers
or links and the EUR prices while the small-payment threshold is on). Derived provenance is inherited context from
the user's own labels plus verified wallet membership. Present it as derived,
never as proof of ownership. Missing evidence is reported as unknown or
incomplete, never as an empty set or zero.

## Rules

All wallets in the workspace count as "own". Wallet membership is the verified
script match used by `buildWalletMatches` / `verifiedWalletAddresses`.

Only transactions that can be valid together take part (`activeTransactions`,
shared with possible own wallets). A transaction the chain no longer includes
(`inactive`: replaced or reorganized out) is left out. When several loaded
transactions spend the same output, one wins: confirmed before mempool before
unplaced, lower height first, then the smaller txid. The others and every loaded
descendant of a left-out transaction spend and pay nothing. The result never
depends on the order transactions or wallets are stored in.

| Transaction kind | Condition                                                           |
| ---------------- | ------------------------------------------------------------------- |
| `inflow`         | Pays wallet outputs, spends no wallet input                         |
| `internal`       | Wallet inputs fund only wallet outputs (change, cross-wallet moves) |
| `outflow`        | Wallet inputs, at least one non-wallet output                       |
| `mixed`          | Wallet inputs spent together with non-wallet inputs (payjoin etc.)  |

- **Inflow sources.** Each received output gets its sender counterparties:
  anchored receipt links (`wallet-transaction`, `received`, including a narrowed
  output scope), entity links on the received output or its address, and entity
  links on the transaction's non-wallet input outputs or addresses (the same
  "related" evidence Wallet Review uses). Without a sender the fallback is the
  output label, then the transaction label (`label:<text>`, shared by equal
  text), then `Unlabelled inflow <txid>:<vout>`.
- **Tags.** Tags on the transaction, the output and the output's address all
  count (address tags never extend to transactions, as in `tagMembership.ts`).
  Tags on a sender counterparty identity are inherited with that source.
  Direct tags on a later transaction or wallet output add to what it inherits.
- **Propagation (union).** A wallet output of a transaction with wallet inputs
  carries the union of all its wallet inputs' sources and tags. Extra
  pseudo-sources: `Coins from people outside your wallets (<txid>)` when
  non-wallet inputs are co-spent.
  Named senders are added beside it: entity links on an outside input name
  that input's owner, and a sender assigned to the transaction's wallet outputs
  names the owner of every outside input. The pseudo-source stays, unclassified,
  while some outside input has no owner: in a likely CoinJoin a sender assigned
  to the wallet side never covers the other participants, so only entity links
  on every outside input remove it. In a payjoin or other collaborative spend
  an assigned sender replaces it.
  `likelyCoinJoin` is set when the transaction's structure matches a CoinJoin in the
  shared detector `Core/ChainData/coinJoin.ts`: Whirlpool, Wasabi 1.x, WabiSabi,
  JoinMarket or generic equal outputs, named by `coinJoinKind`. The other
  pseudo-source is `Unknown (missing data)` (`missing`) when a wallet input's funding output was
  not derived or an input's previous output is unavailable. Missing data marks
  the output `incomplete`.
- **Status.** `PROVENANCE_TAG_CLASSES` is the only tag matcher: `/^kyc$/i` and
  `/^(no[-_ ]?kyc|non[-_ ]?kyc)$/i`. Status is `mixed` with both, otherwise
  `kyc` / `nokyc`, with `+unknown` when any upstream contribution had no
  classification (an unclassified inflow, outside inputs or missing data), and
  `unknown` when nothing is classified. `transactionProvenanceStatus` combines
  the statuses of the coins one wallet transaction received or spent the same
  way, for the class chip on Wallet transactions.
- **Contamination event.** A transaction with wallet inputs whose input union
  holds both KYC and noKYC while no single input already did. A KYC or noKYC tag
  placed directly on a moved coin (its transaction, output or address) that adds
  the other class to coins carrying only one also makes it mixed and records the
  event, with `taggedOutputIds` naming the outputs the tag made mixed; one side
  of the sources and inputs is then empty. Moving an already mixed coin again
  does not repeat the event.
- **Recipients.** An external output's recipients are anchored payment links
  (`sent`, whose spent anchors overlap this transaction's wallet inputs, with no
  output scope or a scope including the output) plus entity links on the output
  or its address. Zero-value and OP_RETURN outputs need no recipient.
- **Reached recipients.** Each source lists the recipients of every outflow
  funded, directly or through internal transfers, by an output carrying it.
  An own-account recipient is a deposit, not a recipient: it is listed in the
  source's `depositedOwnAccountIds` and in `deposits` instead.
- **Current coins.** Saved coin checks reconciled with loaded spenders (of the
  transactions that take part, above), as Wallets does (`readWalletUtxoCheck` + `reconcileWalletUtxos`), give
  `unspent-at-check`. A loaded wallet output with no loaded spender and no
  applicable check is `unknown`; one absent from a check of its address made
  after it confirmed is omitted.
- **Order.** Block height (mempool, then unplaced, last), then txid, always
  parents before children. Spend cycles are broken defensively and resolve as
  missing data. Bridges add ordering edges (below), so a bridged inflow is
  always derived after the outflows it inherits from, even in the same block.

## Liquid

Liquid wallets (`wallets.liquid`) and their observed transactions
(`chainData.liquid`) join the same single pass. Without Liquid wallets, or
with no Liquid transaction touching their L-BTC, the result is exactly what it
is without Liquid data: `provenanceRegression.test.ts` pins the complete
result of the existing fixtures. Liquid entries carry `chain: 'liquid'`;
Bitcoin entries have no `chain` field.

- **Only L-BTC carries provenance.** A Liquid wallet output is a provenance
  output when its script is a Liquid wallet script and its asset is L-BTC with
  a known amount (`valueSats` is the amount in base units). EURx, USDt and
  other assets take no part: they are no outputs, inputs or payments of the
  result. A Liquid transaction takes part when it spends or receives wallet
  L-BTC; the same kinds and rules as on Bitcoin apply (sources, tags, union,
  status, contamination, disclosure, recipients, own-account pools, links).
  Tags, labels and counterparty links on `tx:` and `out:` IDs count; Liquid
  addresses are shown but are no annotation subjects.
- **Unknown stays unknown.** A wallet output the blinding key could not open
  (`blinded`, or an asset or amount missing) is no coin, and spending it adds
  `missing` and marks the spend incomplete. An input whose previous transaction
  is not loaded is someone else's coin only when every Liquid wallet's scan is
  complete (`scanComplete` and no `historyLimitScripts`) and no wallet history
  in `chainData.liquid.histories` lists that transaction: a complete history
  names every transaction paying or spending a wallet script. A listed but
  unloaded parent, or any unloaded parent while a scan is incomplete, is
  unknown, as on Bitcoin.
- **Liquid payments.** Outside outputs of a transaction with wallet L-BTC
  inputs are payments when they are L-BTC: an explicit or opened amount, or a
  confidential output. When every wallet amount is known and nobody else put
  coins in, the L-BTC sent outside is inputs minus wallet outputs minus the
  fee; a single confidential output gets that amount, and confidential outputs
  get none of it when nothing is left (a stablecoin payment with an L-BTC fee
  is internal). Otherwise a confidential payment has `valueUnknown` and
  `valueSats` 0 and still asks for a recipient. That 0 is no amount: an
  outflow work item with such an output has `valueUnknown` too, and its
  `valueSats` sums only the known outputs. Consumers that sum or compare
  `valueSats` must check the flag. The fee output is never a
  payment. An OP_RETURN output with value (a peg-out or burn) is payable.
- **Swaps** (`Liquid/swaps.ts`, own inputs and outputs of one transaction across
  all Liquid wallets). L-BTC into EURx or USDt (`from-bitcoin`) is an outflow:
  its outside outputs are `swappedTo` the stablecoin, need no recipient, and
  the sources they carry list the stablecoin in `swappedToAssets` (shown as
  "swapped to EURx"); L-BTC change keeps the inputs' union and the swap
  partner's inputs add no outside source. EURx or USDt into L-BTC
  (`to-bitcoin`) is a fresh inflow: the L-BTC inherits nothing and asks for a
  sender and class like any inflow (if wallet L-BTC was spent with it, the
  partner's inputs are outside inputs). A swap between stablecoins moves no
  wallet L-BTC. The transaction carries `swap` (direction, both legs). When the
  rule cannot decide (an unopened output, a previous transaction missing), the
  transaction is an ordinary payment.
- **Pegs.** A peg-in input claims a Bitcoin output; the transaction lists the
  claimed outputs in `peginOutputIds` and is an inflow until the user links it.
  A confirmed link (`inflowChain: 'liquid'`) carries the Bitcoin outflow's
  provenance onto Liquid, a peg-out link (`outflowChain: 'liquid'`) carries it
  back. A link applies only to transactions and outputs on the chains it names.
- **Order.** Each chain is ordered by its own block height; the two are
  interleaved by block time for the processing order. Across chains only
  bridges order a transaction after another (links, and pools below). Spend
  and link cycles across the chains resolve as missing data. A Liquid
  transaction whose ID is also a loaded Bitcoin transaction is left out, so
  IDs and `out:` references stay unique.
- **Pools across chains.** An own account's deposits on the same chain count up
  to the withdrawal's height, as before. A deposit on the other chain counts
  only when the order is known: both block times are known and the deposit's
  is not later than the withdrawal's, or the deposit is confirmed and the
  withdrawal is not. An unconfirmed deposit is later than a confirmed
  withdrawal. Otherwise (a block time missing, or both unconfirmed) the
  withdrawal inherits nothing from that deposit, adds `missing` and is
  incomplete, and its bridge is not reported as an empty pool. As inside a
  chain, a deposit that carries the withdrawal's own value on (through spends
  and links, at most a day of block time later) is left out, so a withdrawal
  pegged across and deposited again at the same block time forms no cycle.
- **Coins.** Liquid coins are wallet L-BTC outputs without a loaded spender,
  with `spendState: 'unknown'` (Liquid has no saved coin checks).

## Bridges

Value that leaves the wallets and comes back off-chain keeps its provenance
through a bridge (`bridgeProvenance.ts`, a pure step called from
`computeProvenance`).

- **Own-account pool.** A counterparty with `rampKind: 'own-account'` (an
  exchange account, a Lightning or custodial wallet) is a pool. Every outflow
  paying it as recipient adds its funding union to the pool. An inflow whose
  sender is that counterparty inherits the union of every pooled outflow at or
  before its own block height (time-ordered, conservative: once value entered,
  every later withdrawal may carry it). A deposit in the same block that spends
  the withdrawal's own value (withdrawn and deposited again) is not inherited by
  that withdrawal, only by later ones. A linked output never joins a pool, even
  when its recipient is an own account: its value comes back through the link. The counterparty appears as a source
  and adds its own tags, so a KYC-tagged venue makes every withdrawal KYC, with
  the pooled sources on top. An untagged own wallet passes value through
  without adding an unknown part; with nothing pooled yet, the inflow stays
  unclassified and keeps asking for a class, and its bridge lists the account
  in `emptyPoolIds` so the worklist row can say why.
- **Link.** `annotations.bridges` holds user-confirmed links from outflow
  outputs to inflow transactions (`provider`: Boltz, SideSwap, peg, other).
  A linked inflow inherits exactly the union of the linked outflows' funding,
  never a pool; outputs shared by several inflows form one N:M link. A linked
  output that has since been confirmed as an own wallet output carries its own
  derived provenance. Any other linked output that is not a loaded payment of a
  wallet outflow counts as missing data. A link takes precedence over a pool for
  the same inflow. A link may name the own account its value sat in between
  (`viaCounterpartyId`, such as Aqua between a peg-in and a peg-out,
  `setBridgeVia`); provenance ignores it, and the account's black box counts
  the linked payments as deposits and the inflows as withdrawals.
- **Bisq 1 purchases.** A confirmed Bitcoin link from the escrow output to
  the payout that spends it uses the matching imported buy. Only the wallet
  inputs of the deposit transaction fund the returned deposit. The trade
  amount comes from Bisq (noKYC). The difference from the buyer's payout is
  the deposit. An ambiguous or missing split is incomplete. Only the payout
  bridge has the breakdown, while spends inherit the combined sources as usual.
- **Black boxes.** Each own account (exchange, Lightning, Liquid, ecash or
  custodial wallet) is derived as a black box in Trades (`blackBoxes.ts`, see
  its README): its kind and recorded balances live on the `own-account`
  counterparty (`boxKind`, `balanceChecks`, edited through
  `Counterparties/ownAccounts.ts`). A Lightning channel open is a payment whose
  recipient is the account and a cooperative close an inflow it sent;
  `assignOwnAccountTransaction` records either as the worklists do, so the pool
  carries them like any deposit or withdrawal.
- **Merges.** The first time a pool or a link combines KYC and noKYC value,
  with no single contributing outflow already mixed, the bridged inflow gets a
  `ContaminationEvent` with `bridge` set and the contributing outflow outputs
  as its input IDs. A KYC venue's own tag on a withdrawal is not a merge.
- **Disclosure.** An outflow whose funding is noKYC and that pays a KYC venue
  records a `DisclosureEvent`: the venue now knows those coins. A recipient is a
  KYC venue when it is tagged KYC itself (`party:` tag) or when any inflow it
  sent is classified KYC directly (a tag on that transaction, received output
  or address; what a pooled withdrawal inherits does not count).
- **Worklists.** Linked inflows do not appear as inflows to label, unless the
  link cannot be resolved (missing data) and leaves them unclassified. Pooled
  inflows have a sender and leave the list once the result is classified; one
  withdrawn before any deposit says "No deposits into <account> before this
  withdrawal".
  Outputs paid into an own account have a recipient; linked outputs need none.
  Both are marked `bridged` on their external output.
- **Suggestions.** `rankLinkCandidates` (`bridgeCandidates.ts`) lists payable
  outflow outputs paid at most 48 hours before an inflow, inside the 0.1 to 1
  percent fee band first, then near it, then by time. For a Liquid peg-in the
  Bitcoin output its peg-in input claims comes first as `exact`, whatever its
  amount or time. Within a chain the window falls back to heights (288 Bitcoin
  or 2,880 Liquid blocks); across chains only block times compare. Pass the
  Liquid transactions as the fifth argument; a Liquid candidate has
  `chain: 'liquid'`, to be linked with `outflowChain: 'liquid'`. A
  confidential output of unknown amount (`valueUnknown`) cannot be placed in
  the fee band: it is listed as `near` by time alone, with `valueUnknown` and
  no `feePercent`.
  `suggestPegInLinks` lists every unlinked peg-in with the wallet payments it
  claims, for one-click or bulk confirmation (one `linkInflowToOutflows` per
  peg-in with `inflowChain: 'liquid'` and provider `peg`). They only suggest;
  the user confirms every link, even with on-chain proof.
- **Confirmed own wallets first.** Confirmed unknown wallets join the own-script
  set before any transaction is classified, so bridges are planned over the
  same internal/external split as everything else. A payment into a confirmed
  unknown wallet is an internal transfer, not an external output: it never
  joins a pool, is never offered as a link candidate and needs no recipient. A
  link stored before its output was confirmed as own keeps working: the inflow
  inherits that own output's provenance.

## Lightning between own accounts (version 11)

`lightningPools.ts` turns Lightning records into a plan of events between own
accounts; `bridgeProvenance.ts` resolves it. With no ledgers, no transfers, no
answers and no Lightning link sides the plan is empty and every result is
exactly what it was before (`provenanceRegression.test.ts`, and a test that a
workspace with plain ledgers derives the same result as without them). The
result then has no `lightning` field.

- **Transfers.** Transfers in force come from `Lightning/transfers.ts`
  (`confirmedLightningTransfers`: payment-hash pairs nobody rejected, plus
  confirmed `amount-time` and `manual` decisions; a side may be an exchange
  trade on a venue account). Both accounts must be own accounts. At the later
  of the two sides' times the receiving account gains a member: what the paying
  account held just before, that is the paying account as a source with its
  tags, its deposits of known block time up to then and its own earlier
  members. Chains (A -> B -> C) and cycles (A -> B -> A) resolve in event
  order: a member only reads members of earlier events. Transfers are never a
  tax event and ask nothing.
- **Explained receipts.** `lightning.explanations` with a `senderId`: the
  sender is a source of the account, like an inflow sender (its tags classify
  it; untagged it is unclassified). A sender that is an own account is a
  transfer from it.
- **Explained payments.** A `recipientId` is reached by what the account held
  at the payment (`reachedRecipientIds`, `recipients`); an own-account
  recipient is a transfer into it (`depositedOwnAccountIds`, `deposits`).
  `sentToSomeoneElse` alone moves nothing here (tax: W10).
- **Withdrawals.** A pooled inflow from an account with Lightning members
  inherits, besides its deposits, the members up to its block time; all of
  them while unconfirmed; while a confirmed one has no block time, missing
  data. Deposits whose block time is unknown are missing data for a member
  that reads them. The plan adds the deposits a withdrawal reads through
  other accounts to its ordering dependencies.
- **Small payments** (`Lightning/smallPayments.ts`). `lightning.settings.
ignoreBelowEur` (0 or absent: off; a workspace's first ledger writes 100,
  decision T3). A receipt or payment whose amount (fee excluded) is under the
  threshold at the EUR price of its time, and that is no transfer or link side
  and has no answer, is ignored: it asks nothing, counts in full in every
  balance, adds no source and reaches no recipient. Without a price an entry is
  never small. Guard: once ignored receipts exceed 5 % of everything that
  entered the account by its ledger, the account and withdrawals from that
  point carry the unclassified pseudo-source `small:<account>` ("Small
  unclassified Lightning receipts", kind `small-receipts`); below 5 % again,
  later withdrawals do not. `underSmallPaymentThreshold` is the one rule; the
  tax method line uses it too.
- **Worklist.** `lightningEntriesToExplain(workspace)` lists, per account,
  receipts and payments that are not small, not a transfer or link side and
  not answered, plus the small-payment summary. Answers are edited with
  `Lightning/explanations.ts` (`explainLightningEntries`, which keeps
  Lightning sale trades current).
- **Result.** `lightning.entries` (by `lightningEntryKey`: role, sources,
  class, recipients), `lightning.accounts` (what Lightning adds to each
  account in the end, with `smallPayments`) and `lightning.transfers` (edges
  for Flow). Black boxes add the class of `lightning.accounts` and show
  `smallPayments`.

## Round trips (version 11)

A link with a `medium` (`monero`, `other-asset`, `ecash`, `custodial`,
`other`) is a round trip; `Annotations/roundTrips.ts` saves and edits one
(`saveRoundTrip`, `setRoundTripOptions`, `removeRoundTrip`,
`roundTripMarker` for "via Monero").

- **Inherit** (default): the inflow inherits like any link; its bridge carries
  `medium`, `mediumName` and `tagId`. With a tag, the inflow carries that tag
  on top (a noKYC tag on KYC value makes it mixed, never noKYC).
- **Do not inherit** (`inherit: false`): the inflows are fresh and ask for a
  sender and class like any other inflow; the payments still need no
  recipient.
- **Lightning sides.** `outflowEntries` carry their account's pool at the
  payment into the link; `inflowEntries` add the link's provenance to their
  account at the receipt (unless the link does not inherit). A Lightning side
  that is not in a ledger is missing data.
- **Search.** `searchLinkCandidates` finds any earlier payable outflow by date
  range, amount, txid or label, without the fee band and window of
  `rankLinkCandidates`; `searchLightningLinkCandidates` does the same for
  Lightning payments and receipts.

## Known limitations

- **Swaps through a service in two transactions** look like a payment and a
  later inflow; the user links or labels them by hand.
- **A Liquid output the blinding key cannot open** may hold L-BTC that provenance
  does not see; its spend is marked incomplete.
- **Unknown Liquid amounts outside provenance.** Black-box movements
  (`Trades/blackBoxes.ts`), ledger payments (`Trades/ledger.ts` `paidSats`,
  `Trades/ledgerLots.ts`) and the worklist and link-picker amounts do not
  read `valueUnknown` yet and would show such a payment as 0. They see Liquid
  results only once Liquid data reaches them.

- **Spend of an unloaded coin.** A wallet spend whose funding transaction is not
  loaded and whose inputs carry no previous output cannot be told from an
  inflow: no input matches a wallet script. It is classified as an inflow,
  marked incomplete (`unknownInputCount`) and listed as an inflow to label, and
  its external outputs ask for no recipient. Wallet relationships offer no
  better signal: their spent evidence needs the same previous output. Loading
  the funding transaction resolves it.

## Possible own wallets

`findPossibleOwnWallets(workspace)` (`possibleOwnWallets.ts`) finds paths A -> X
-> B between known wallets (workspace wallets and confirmed unknown wallets)
through outside addresses, using only loaded transactions that take part
(replaced and conflicting spends are left out as above): from each outside
output a wallet paid, through loaded spenders, up to
`POSSIBLE_OWN_WALLET_LIMITS.maxHops` (3) addresses, until a transaction spends
into or out of a wallet. Transactions with more than 20 inputs or 10 outputs
or a CoinJoin shape end a path. Union-find over co-spending and forwarding
groups addresses into clusters; forwarding into an address that several groups
pay does not join them, and that shared address belongs to no cluster. Each `PossibleOwnWallet` has `addresses`,
`paths` (transactions, hops, source and destination wallets, `mixed`),
`factors`, `logOdds` (prior `OWN_WALLET_SCORE.prior` plus the factor weights)
and `score` (logistic). Traced inputs count only with full forwarding; value
leaving to outputs neither own nor on the path, a payjoin-like spend with own
inputs, outside inputs and unloaded inputs lower the score, so a lone path
stays below 50% unless it moved everything on in full. `byTransaction` maps the first and last transaction of
each path to its best cluster, for worklist hints. Decided clusters are left
out. It is a pure function of `network`, `chainData.transactions`,
`wallets.definitions`, `annotations.ownWallets` and the optional deep search
context (below); memoise on those (`App/Workspace/usePossibleOwnWallets.ts`).

Decisions live in `annotations.ownWallets` (`Annotations/ownWallets.ts`):
`{ id, status: 'confirmed' | 'rejected', name?, addresses }`, keyed by the
smallest canonical address, never overlapping. `decideOwnWallet`,
`renameOwnWallet` and `removeOwnWalletDecision` edit them. A suggestion that
shares an address with a rejected decision stays hidden. Confirmed addresses
enter `computeProvenance` through `addConfirmedOwnWallets`
(`unknownWallets.ts`) as the pseudo-wallet `unknown:<id>` (`isUnknownWalletId`,
`unknownWalletName`): transfers through them are internal and labels propagate.
A script a workspace wallet derives stays with that wallet, and unknown wallets
are never counterparty subjects, so an inflow paying only an unknown wallet has
no sender picker.
Decisions name addresses, not transactions: removing a transaction keeps them
(while it drops every link that names the transaction), and parent context that
paid a confirmed address is retained like context paying a wallet address.

### Deep search (Tier 1 and Tier 2)

`findPossibleOwnWallets(workspace, { context, maxContextHops })` also accepts
read-only context transactions keyed by txid. They take part exactly like
loaded transactions (a loaded transaction wins over context with the same
txid), so scoring does not change. A path that passes one carries its
`contextTransactionIds` and makes the cluster `foundByDeepSearch`; only such
paths may exceed three intermediate addresses, up to `maxContextHops`
(at most `MAX_CONTEXT_HOPS`, 6). `knownWalletScripts` is the shared own-script
set.

`PossibleOwnWalletDeepSearch` (`possibleOwnWalletsDeepSearch.ts`) produces that
context. Seeds are active loaded inflows (wallet outputs, no wallet input,
within limits). Backward, it fetches the parents of their outside inputs level
by level through a `DeepSearchTransport` (the session `read.transaction` at
background priority; Core verbosity 2 carries prevouts), up to `depth` (1-4,
default 3). An ancestor that spends from a known wallet is an endpoint; a
loaded ancestor one level past `depth` is checked for free. CoinJoins
(`coinJoin.ts`), coinbase and transactions with more than 20 inputs or
10 outputs end a path. The address history size is not checked, because that
needs an Electrum request per address. A run stops at `budget` requests
(default 3,000, failed requests count) and admits at most
`DEEP_SEARCH_FAN_OUT` (1,500) parents per level. With `forward`, when the node
has a spender index, outside outputs of wallet payments are looked up through
`read.indexedSpenders` in batches of 200, and only spenders that meet a parent
the backward search left unexpanded are downloaded. The context is the set of
transactions on paths from endpoints to seeds that are not loaded. Aborting
keeps the state, so `run` continues after Pause; `checkpoint()` returns a
compact, size-capped state that `resume` validates against a fingerprint of
the wallets and confirmed unknown wallets.

The workspace keeps `deepSearch` (`possibleOwnWalletsDeepSearchRecords.ts`),
separate from `chainData` and never evidence: immutable fetched transactions
(6+ confirmations) plus the last run's path transactions, LRU-capped at 5,000
transactions, 150,000 inputs and outputs and 4 MiB; stop records for immutable
transactions; `lastRun`; and the Pause `checkpoint` (512 KiB at most). It is
validated with the document, budgeted in `assertWorkspaceBudget` and carried
through Undo like scan results. `usePossibleOwnWallets` feeds
`deepSearchContext(workspace.deepSearch)` into the derivation.

## API

```ts
import {
  computeProvenance,
  listOutflowsFundedBy,
  PROVENANCE_TAG_CLASSES,
  classifyProvenanceTag,
} from 'src/Core/Workspace/Provenance/provenance';

const result = computeProvenance(workspace); // ProvenanceResult
```

`ProvenanceResult`:

- `sources: Map<sourceId, ProvenanceSource>`: `kind`, display `name`,
  `counterpartyId`, `tags`, `reachedRecipientIds`, `depositedOwnAccountIds`,
  `unassignedOutflowCount`, and `swappedToAssets` when its L-BTC was swapped.
- `outputs: Map<'out:txid:vout', OutputProvenance>`: `walletIds`, `valueSats`,
  `sourceIds`, `tags`, `status`, `kyc`, `noKyc`, `unclassified`, `incomplete`,
  `spentBy`, and `chain: 'liquid'` for L-BTC.
- `transactions: Map<txid, TransactionProvenance>` in processing order: `kind`,
  own input/output IDs, `inputWalletIds` / `outputWalletIds` (the wallet side of
  senders/receivers), `senderSourceIds` (derived senders), `assignedSenderIds`,
  `externalOutputs` with `recipientIds` (Liquid: `swappedTo`, `valueUnknown`),
  `recipientIds`, `likelyCoinJoin`, `coinJoinKind`, `incomplete`; on Liquid
  also `chain`, `peginOutputIds` and `swap`.
- `recipients: Map<counterpartyId, { name, sourceIds }>`: the reverse closure,
  without own accounts. `deposits` has the same shape for own accounts paid
  by outflows.
- `contaminationEvents` (with `bridge` for merges inside a pool or link),
  `disclosureEvents`, `coins`, `incomplete`.
- `bridges: Map<txid, ProvenanceBridge>`: each pooled or linked inflow with
  `kind`, own-account `counterpartyIds`, `bridgeId`/`provider`, the funding
  outflow transactions and outputs, `incomplete`, and `emptyPoolIds` (own
  accounts that sent the inflow before anything was paid into them).
- `worklists.inflows` (missing sender and/or KYC classification) and
  `worklists.outflows` (payable external outputs without a recipient;
  `collaborative` for mixed transactions). Internal transfers never appear.
  Each row has `subjects`: one `WalletTransactionSubject` per wallet involved,
  identical to `walletTransactionCounterpartySubject(...)`.

`listOutflowsFundedBy(result, sourceId, { unassignedOnly })` lists the outflow
outputs a selected source funded.

`provenanceAttention(result)` (`attention.ts`, memoized per result) says what each
transaction still needs, derived only from the worklists and events:

- a **question** (`?`) for an inflow without a sender (`inflow-sender`), a
  withdrawal from an own account before anything was paid into it
  (`empty-pool`), a linked inflow whose linked payment is not loaded
  (`unresolved-link`), any other inflow without a class (`inflow-class`), and
  an outflow without a recipient (`outflow-recipient`);
- a **warning** (`!`) for a contamination event (`contamination`) and a
  disclosure event (`disclosure`).

Each item has an accessible `label`. `questions` lists the transactions with a
question in processing (time) order, and `adjacentQuestion(result, txid, ±1)`
steps through them, wrapping around and continuing from a labelled
transaction's place in time. `provenanceSubjects` rebuilds a row's subjects
after it has left the worklist.

## Editing from the UI

Provenance never writes. All edits go through the existing owners and the
result is recomputed from the new snapshot.

- **Sender (inflow row).** Use `CounterpartyPicker`
  (`App/Workspace/Workbenches/Wallet/WalletCounterparties.tsx`) with
  `subject={row.subjects[i]}`; it creates/assigns through `saveCounterparty` and
  `setCounterpartySelection` (Core `Counterparties/counterparties.ts`). For
  several receiving wallets, one subject per wallet; any one of them is enough
  for the sender to apply to its outputs.
- **Recipient (outflow row).** Same picker with the `sent` subject; pass
  `walletScripthashes` (all wallets' verified script hashes) so its output scope
  editor separates wallet change from payments. A narrowed scope applies only to
  the chosen outputs.
- **Ramp kind and templates.** `setCounterpartyRamp`
  (`Counterparties/rampProfiles.ts`) sets `rampKind` and `platform` in one
  update and applies the kind's usual class (exchange, broker, ATM: KYC; P2P
  cash and online: noKYC) as the counterparty's `party:` tag unless the user
  chose another class. `swap-service` (Boltz, SideSwap and similar) usually has
  no class: switching to it removes the previous kind's usual class. Swap
  services are not pooled; their value comes back through a link. Older
  documents that described a swap service only by the category "Swap service"
  load unchanged. `createCounterpartyFromTemplate` creates, classifies
  and assigns a template counterparty in one update.
- **Quick labels (Flow).** `ProvenanceQuickLabel` answers one transaction's
  question in Flow's sidebar with the same owners: a quick choice assigns the
  counterparty of that name (or creates it with `createCounterpartyFromTemplate`)
  to every subject, and it reuses `ClassButtons`, `LinkToOutflow`,
  `CounterpartyPicker` and `CollapsedFiatFields` from the worklists.
- **Link (inflow row).** `linkInflowToOutflows` / `unlinkInflow`
  (`Annotations/bridges.ts`) with the outflow outputs the user confirmed.
- **KYC / noKYC and other tags.** `EntityTagEditor` / `BatchTagEditor`
  (`App/Controls/Metadata/MetadataEditors.tsx`), which call Core
  `createBatchTag` / `applyBatchTag`, on `tx:<txid>`, the received `out:` IDs or
  `addr:<address>`. Tagging the counterparty (`party:<uuid>`) classifies every
  inflow from it.
- **Wallet Review.** Review is per wallet. `buildWalletReview`
  (`Core/Workspace/Wallets/walletReview.ts`) asks "Who sent this?" /
  "Who received this?" only when `counterpartyInherited` (`inheritance.ts`)
  says inheritance does not answer it: a receipt funded only by wallet inputs
  of any workspace wallet or confirmed own wallet (change, cross-wallet moves,
  `withConfirmedOwnWalletScripts`) and a spend paying no payable non-wallet
  output are satisfied. A receipt that `createBridgedInflowCheck` explains, a
  linked inflow or one whose sender is an own account, is satisfied the same
  way. Transactions co-spending outside inputs still ask. The prepared review
  depends on `annotations.ownWallets` and `annotations.bridges` for this.
  `WalletCounterpartyContext` uses the workspace-wallet rule and shows the
  inherited senders read-only instead of a picker; bridged inflows keep their
  picker so an own-account sender can still be changed.

## App

- `App/Workspace/useWorkspaceProvenance.ts` shares one result per snapshot.
- `App/Workspace/Workbenches/Wallet/Provenance/` is the Provenance workbench:
  inflow/outflow worklists, coins, mixing events, sources and the BIP329
  inherited-label export (`provenanceLabels.ts`). An incomplete output's label
  says so: a KYC or noKYC status becomes `+unknown` and `missing data` is named,
  for example `[KYC +unknown] Coinbase, missing data`. KYC/noKYC quick buttons call
  `setProvenanceClass` (`provenanceTags.ts`).
- Flow colours edges and transaction borders by `OutputProvenance.status`
  (its toolbar switches back to script-type colours) and marks open questions
  and warnings from `provenanceAttention`.

## Fiat values

Purchases and sales carry human-recorded fiat values as trades
(`workspace.trades`, `Core/Workspace/Trades/`, version 9). The trade linked to
a transaction as its purchase or sale is read and written through
`transactionFiat` / `setTransactionFiat` (`Trades/transactionTrade.ts`) in the
per-transaction shape `{ currency, amount?, premiumPercent?, feeAmount?,
feeCurrency?, method?, tradeDate?, externalRef?, evidence? }`. A fee is in
fiat (two decimals) or BTC (eight; stored on the trade in sats). Each
`evidence` entry is a file name, the SHA-256 of its bytes computed in the
browser with WebCrypto, and an optional note; the file itself is never stored
or sent. A missing record or field means not recorded, never zero. Version 8
documents kept these records in `annotations.fiat`; the migration turns each
into a trade linked to its transaction. Removing a transaction removes a trade
that is only its fiat record and counts it as an annotation in the
confirmation.

The prices per BTC are derived, never stored: `fiatReferenceSats`
(`inheritance.ts`) picks the BTC the wallets received for a purchase (no wallet
inputs) or paid to payable outside outputs for a sale, and `fiatPrices`
divides. With a fiat fee in the record's currency it also gives the net price
(a purchase adds the fee, a sale subtracts it); with a premium it gives the
implied market price, `price / (1 + premium / 100)`. The Provenance Sources
view sums recorded EUR paid per source over the inflows it sent (for a pooled
withdrawal only the account itself) and EUR received over the sales it funded.
The ledger, venue accounts, lots and exports are in the Trades module.
