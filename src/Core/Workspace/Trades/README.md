# Trades

Buys, sells and venue account movements, persisted in `workspace.trades`
(version 9). This is the only store of fiat values: a purchase or sale
recorded on a transaction is a trade linked to it.

## Files

| File                                               | Owns                                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `tradeRecords.ts`                                  | Types, schema and cross-record rules; `withTradeRecords` writes a validated copy     |
| `transactionTrade.ts`                              | The per-transaction view used by the trade details editor; v8 record conversion      |
| `tradeEdits.ts`                                    | Trade, venue account, payment account and cost basis edits; `linkTradeToTransaction` |
| `ledger.ts`                                        | `buildTradeLedger`: derived rows, "?" issues, "!" warnings, `nextMissing`            |
| `ledgerQuery.ts`                                   | Filters, sorting, KPIs and chart series                                              |
| `blackBoxes.ts`                                    | Own accounts: movements, balance series, recorded balances, class; lanes for Flow    |
| `venueAccounts.ts`                                 | The black boxes with a venue account, as Buys & sells and lots read them             |
| `tradeMatching.ts`                                 | Transaction suggestions for a trade (never links by itself)                          |
| `liquidSwapTrades.ts`                              | Liquid swaps: suggested sales and purchases of L-BTC, confirm, unlink and relink     |
| `lots.ts`                                          | `computeLots`: moving average (and a plain FIFO queue) over location pools           |
| `ledgerLots.ts`                                    | `computeLedgerLots`: German FIFO, or moving-average events from the location pools   |
| `pooledFifo.ts`                                    | `computePooledFifo`: German FIFO over one pool of all bitcoin, with notes            |
| `germanFifo.ts`                                    | Tax years, holding periods, sales per year and the §23 assessment                    |
| `fifoSteps.ts`                                     | German FIFO step by step: each processed movement, its lots and the pool after it    |
| `tradeExports.ts`                                  | Plain CSV, Kassiber, dali-rp2, BIP-329 rate and FIFO year and step exports           |
| `tradeDraft.ts`                                    | The contract importers produce                                                       |
| `addTradeDrafts.ts`                                | The entry points that persist reviewed drafts (`importTradeDrafts` for a whole plan) |
| `import/mapped.ts`                                 | User-mapped columns, type values, units, number and date formats                     |
| `import/entityLinks.ts`                            | Links mapped names to counterparties, payment accounts and accounts                  |
| `import/templateRecords.ts`, `import/templates.ts` | Saved import templates: schema and edits                                             |

## Rules

- A buy, sell, fee or credit is linked to a transaction (`txid`), booked on a
  venue account (`accountId`), or the ledger marks it "?". A withdrawal or
  deposit needs neither: it moves bitcoin between the user's own places. Only
  a withdrawal sent to someone else (or a BTC fee) needs its amount and date.
  `sentToSomeoneElse` is the user's answer: `true` sent, `false` still theirs,
  absent leaves it to the decision about the reported address.
- A buy or sell without a fiat amount always asks for one ("?"). German FIFO
  values it, and a BTC credit without `creditBasisEur`, at the market price of
  its date meanwhile (`marketPriced`) and lists it in `eurValueQuestions`.
  `answerEurValues` stores the answers as one edit: `fiatAmount` in EUR (or
  `creditBasisEur` with `creditBasisSats`, the gross sats it covers) with
  `fiatAmountSource` (`market-price` or `entered`), so the value no longer
  follows the price series. A basis typed in the editor stores the credit's
  current gross with it (`currentCreditGross`). A credit basis answered for
  another gross amount (a BTC fee booking tied to the credit since) no longer
  counts and the question returns; a basis saved without its gross counts only
  while no fee booking is tied to the credit. Changing that value through
  `saveTrade` or `setTransactionFiat` drops the marker. An amount in another
  currency is no EUR value: it stays on the trade and the answer is stored as
  `eurValue`, which goes when that amount, its currency, the BTC amount or the
  kind changes. A timed booking is valued at the price interpolated between
  the neighbouring points of the series; a date-only booking at the German
  day's average when that day has at least 12 points, else at the price of its
  midday, as in the chart. After the newest point its price is carried for one
  and a half spacings (at least one and a half days). Without any price, the
  value stays unknown.
- German FIFO runs over one pool for all bitcoin (`pooledFifo.ts`): only
  buys, sells and BTC credits with an importer `source` and their own fees
  count, plus a covering purchase (`source: 'manual'`, kind buy) and a
  withdrawal sent to someone else as a disposal at the market price
  (`countsForTax`, owner decision F7). Any other trade entered by hand (editor
  templates, trade details on a transaction, also before its direction is
  known) stays in the ledger, asks no EUR value question and gets an
  `entered-by-hand` note. Fee bookings are tied over the whole ledger first, so
  a fee of such a trade stays with it and is left out with an
  `entered-by-hand-fee` note; `taxPoolRows` gives the rows the tax view reports
  on. `computeLedgerLots` and `computePooledFifo` take `{ scope: 'all' }` for
  the overview's cost basis, realised gain and profit chart, which keep every
  recorded trade; the default `tax` is the Tax view's pool.
  Deposits and withdrawals
  are no disposals; a withdrawal's BTC network fee (on it, or a separate fee
  booking tied to it: every Bitcoin.de network fee, otherwise the same
  reference, transaction, or account and time) leaves the pool as a
  non-taxable outflow in `fees`: it uses the oldest lots without proceeds or a
  disposal, at the withdrawal's moment and directly after it (a booking tied
  to no dated withdrawal at its own moment). An undated one leaves every year
  incomplete. Fees of deposits never enter it. A reference ties a fee only within
  the same importer and account or wallet. Timed bookings run by time and keep
  their import order at the same time; on that German day, date-only
  acquisitions run before them and date-only disposals after them, a date-only
  covering purchase first of all; a trade's BTC fee runs with its trade. A fee
  booking's own BTC amount is a BTC fee, also beside a fiat fee; a CSV fee row with a fiat fee and no BTC amount is imported as a
  fiat fee booking without sats. A separate fee booking (BTC or fiat) counts as
  a trade's own fee when it shares its reference within the same importer and
  account or wallet, or a buy, sell or BTC credit's account and instant (both
  with a time of day; a date alone ties nothing) unless both carry different
  references. Of several trades at that instant the first in import order owns
  it, so callers pass the rows in that order (`fifoInputRows`) to
  `linkedFeeBookings`, `ledgerKpis` and `eurValueQuestions`. Any other fee
  booking is left out with an `unlinked-fee` note (with `sats` or `fiat`); a
  fiat fee on a BTC credit is left out with a `credit-fee` note. A BTC fee
  booking tied to a credit was withheld from its booked net amount: the pool
  acquires the gross and disposes of the fee, and black boxes, holdings and the
  moving average leave the booking out (`creditFeeBookings`), so all show the
  net amount. A tied fee counts exactly like the same fee on its trade: processed
  with the trade at its moment, directly after it, valued at the trade's rate
  (owner decision A1: its own EUR amount, answered EUR value or credit basis
  per BTC, also with a price series; the market price only without one),
  included in a buy's cost or a sale's proceeds and withheld from a credit's
  gross receipt; its disposal keeps the fee booking's ID (`<id>:fee`) and names
  the trade in `feeOf`. Amounts are whole cents: a sale's proceeds are its EUR
  amount less fiat fees in cents less the BTC fees' cents, which are allocated
  cumulatively by sats to its fee disposals and, in the year report, across all
  slices of the trade's fee disposals in FIFO order, as are a disposal's
  proceeds and a lot's cost across lots (`shareOfCents`, exact integer
  arithmetic). A fee split into several bookings gives the same sums and split
  by holding period. `ledgerKpis` counts tied EUR fee bookings with their
  trade (`linkedFeeBookings`). In the import preview a fee leg with its trade's
  reference is not a repeat of the trade.
  `fifoSteps` (`ledgerFifoSteps` with the tax view's row order) records each
  movement through the optional observer of `computePooledFifo`, so the step
  view shows the calculation itself rather than a second FIFO. Each step keeps
  only the pool's shape; `poolAfter(i)` lists the lots on request.
- A sale beyond the recorded purchases costs 0 within one year until the user
  answers (`uncoveredSales`): `enterCoveringPurchase` adds a manual buy
  (`source: 'manual'`, needs no link, `coversSaleId`) dated on or before the
  sale; an import flags a buy of the same amount dated on or before that sale
  (`coveringPurchaseMatches`) and can replace the entered purchase with it
  (`TradeImportPlan.replace`); and
  `acknowledgeUncoveredSale` sets `uncoveredAcknowledged` with the accepted
  sats (`uncoveredAcknowledgedSats`), which turns the warning into a note. The
  acceptance covers that booking only (a fee booking tied to a sale is asked
  about separately) and only while its uncovered sats do not exceed the
  accepted ones; one saved without the sats is asked again.
  `fifoYearStatus` (or `germanFifoYears` with the open questions, which sets
  `provisional`) tells whether a year still rests on an unconfirmed market
  price or an unaccepted cost 0, and whether it is `incomplete` (bookings left
  out or sats without a gain); the year export then writes `Incomplete`, else
  `Provisional`, and `Cost 0 assumed: awaiting answer` (else
  `Cost 0 accepted by user`). A BTC fee's slices count as market-priced while
  their trade is. Each slice names its movement and, for a BTC fee, its trade
  (`fee_of`). The year export ends with a method block.
  `exchangeHistoryDeclaration` and `depositFunding` are no longer used; older
  workspaces load with them and saves keep them unchanged.
- A trade linked to a transaction may leave kind, BTC amount and date to it;
  wallet, counterparty and KYC class come from provenance unless recorded.
- A transaction carries at most one purchase or sale, and one movement per
  venue account.
- A swap of L-BTC into EURx or USDt in the user's Liquid wallets is a sale of
  bitcoin at market value; a swap of EURx or USDt into L-BTC is a purchase of
  bitcoin at market value, whose holding period starts on the swap day (owner
  decisions, 10 December 2026). The ledger lists each such swap once as a
  suggested sale (`liquidSwaps.sales`) or purchase (`liquidSwaps.purchases`);
  nothing enters German FIFO until the user confirms it
  (`confirmLiquidSwapSale`, `confirmLiquidSwapPurchase`). The confirmed trade
  is kind `sell` with the L-BTC the wallets gave, network fee included, or kind
  `buy` with the L-BTC they received net of what they put in, and carries the
  swap's block time, `liquidTxid` and `source: 'liquid-swap'`, so it counts
  like an imported trade. Its EUR value is the usual question with the market
  price as the default; the stablecoin amount stays on the suggestion for
  comparison. A swap the rule cannot decide (an own amount still blinded, a
  previous transaction not loaded) and a swap between stablecoins are not
  suggested. Nor is a swap that touches a Liquid wallet whose scan is not
  complete, or spends a parent not loaded while such a wallet exists
  (`liquidSwaps.incompleteWalletIds`): only a full scan proves such an input
  foreign. When a Liquid transaction leaves the workspace,
  `unlinkRemovedLiquidTrades` drops the link and, for a confirmed swap trade,
  its swap source, so the trade stays in the ledger as entered by hand and
  leaves the tax pool. It keeps the Liquid txid as `reportedTxid` and is
  offered no Bitcoin transaction. If the swap comes back it is listed in
  `liquidSwaps.relinks`, not as a new suggestion, and confirming it links the
  same trade again with the answers the user gave it, so a swap never carries
  two trades.
- A venue account belongs to an `own-account` counterparty. Its on-chain
  deposits and withdrawals are that counterparty's provenance pool; linking a
  withdrawal also assigns the account as the inflow's sender.
- Every `own-account` counterparty is a black box, with or without a venue
  account; the venue account only adds trades. Its kind and recorded balances
  live on the counterparty (`boxKind`, `balanceChecks`).
- Unknown is never zero: an absent field, an unknown cost basis and unknown
  proceeds stay `undefined` through KPIs, lots and exports.
- A payment account keeps only the last four IBAN characters, and no export
  contains them.

## Importers

```ts
import { addTradeDrafts, ledgerTradeIdentities } from './addTradeDrafts';
import { findDuplicates } from './import/registry';

// The import preview flags duplicates with the same rule addTradeDrafts applies.
const flags = findDuplicates(drafts, ledgerTradeIdentities(workspace));
// After review, one undoable edit (the user may keep flagged rows on purpose):
session.edit(
  (current) => addTradeDrafts(current, reviewed, { accountId }, { keepDuplicates: true }).workspace,
);
```

`target` applies `accountId`, `walletId`, `counterpartyId` and
`paymentAccountId` to every draft. Duplicates follow `findDuplicates`
(`import/registry.ts`): source and venue reference as stored (trimmed, at most
200 characters), or source, kind, time and amount for rows without a reference,
plus a fee's amount and currency, on the same venue account or wallet
(`tradeScope`; a place not known yet compares with every place), against
imported trades and earlier drafts of the batch. A
draft's `txid` becomes `reportedTxid`, a suggestion the user confirms in the
editor. Rejected rows come back with a reason instead of failing the batch.

A mapped CSV (`import/mapped.ts`) maps columns to draft fields, each distinct
value of the type column to a kind (or `buy-sell` / `deposit-withdrawal` by
the amount's sign, or ignore), and reads BTC, mBTC or sats, decimal comma or
point, and dates in a detected or chosen order and IANA zone (UTC when none is
chosen). A BTC cell that is neither blank, a dash nor an amount skips the row
(`BTC amount not recognised`). Drafts carry `counterpartyName`, `paymentAccountName` and
`accountName`; `importTradeDrafts` resolves them through `ImportLinks`
(existing, new or ignored per value), creating entities with `saveCounterparty`
and `setCounterpartyRamp`, `savePaymentAccount` and `createVenueAccount`, then
adds the drafts and saves the template, as one update. Nothing is created when
no draft is added.

```ts
session.edit(
  (current) =>
    importTradeDrafts(current, { drafts, target, links, template }, { colors }).workspace,
);
```

Templates live in `trades.importTemplates` (at most 50), one per header row,
found by `headerFingerprint` of the normalized headers and confirmed against
the stored headers. Each carries `version: 1`; a template of a newer version is
left out on load, and a malformed version 1 template fails validation like any
other record. Workspaces without templates load unchanged, and an older app
drops the field instead of failing. A link to an entity removed since saving
falls back to the suggestion.

The workbench view takes an `importSlot` node for the import action and an
optional `priceAt(date)` price source.

## Black boxes

`blackBoxes(workspace, ledgerRows, provenance)` returns one `BlackBox` per own
account (an `own-account` counterparty or one with a venue account), in name
order. Pure; memoise on the workspace and the provenance result.

- **Movements.** Trades booked on the venue account (buys, sells, fees,
  withdrawals and deposits with their BTC fee), payable outputs whose recipient
  is the account and inflows it sent that no trade describes, and the payments
  and inflows of links naming the account (`bridgeId`, `provider`). A
  transaction counts once.
- **Recorded balances.** `{ date, sats, note? }`, one per day, is the balance
  at the end of that day (UTC). Between two balances the movements run from
  the first; the difference to the second is `received-inside` (placed at the
  start of the stretch) or `spent-inside` (at its end), so the balance stays at
  or above zero where the records allow. A balance followed by more
  withdrawals than it and later deposits explain is `overdrawnAfter`.
- **Lightning ledger.** An imported ledger (`Lightning/ledger.ts`) places its
  entries as `spent-inside` and `received-inside` movements with their fees,
  `lightningEntryIds` and `lightningKind`. Amounts are the steps of the rounded
  millisatoshi balance, so they add up without drift. An entry naming a
  transaction that already moves the account is that movement; only what the
  ledger shows beyond it (such as a fee) is added inside. A Lightning account
  holds only its channels; a node's on-chain wallet is a Bitcoin wallet. A
  channel open whose funding transaction spends coins already deposited into
  the account (or the change of such an open) moves coins within it and adds
  only its mining fee. Between the first and
  last entry a recorded balance only checks: it is `ledgerCovered`, and a
  difference of more than one sat is `mismatchSats` and `inconsistent-balance`,
  never an invented movement. Provenance keeps the pool rule, and the box's
  class still comes from what crossed the chain.
- **Totals.** `inSats` (deposits and buys), `outSats` (withdrawals with their
  fees, sells, fee charges), `netSats` (in less out, chain and trades only),
  `feeSats`, `spentInsideSats`, `receivedInsideSats` and `balanceSats` (the
  latest recorded balance plus what moved after it). `series` is the balance
  after each placed movement.
- **Class.** The venue's own class combined with every deposit's: a KYC venue
  makes what comes out KYC; otherwise the union of what was deposited. Bought
  coins on an unclassified venue add an unknown part.
- **Issues.** `withdrawal-before-deposit`, `unknown-amounts` (trades without a
  BTC amount), `unloaded-link` and `inconsistent-balance`; any of them sets
  `incomplete`. Unknown is never shown as zero.

Edits go through `Counterparties/ownAccounts.ts`: `setBlackBoxKind`,
`recordBalanceCheck`, `removeBalanceCheck`, `assignOwnAccountTransaction` and
`unassignOwnAccountTransaction`; templates with a `boxKind` create accounts
through `createCounterpartyFromTemplate`. `setBridgeVia`
(`Annotations/bridges.ts`) names the account a link went through.
`importLightningEntries` and `removeLightningLedger` (`Lightning/ledger.ts`)
attach and remove a ledger; removing the account removes its ledger.
`lightningTransactionSuggestions` lists channel opens, closes and swaps a ledger
names that a wallet took part in and the account does not have yet, one per
transaction, in the direction of its channel or swap entry (the sign decides
only without one); accepting one is `assignOwnAccountTransaction`. A deposit
already assigned for some channel outputs is offered again for channel outputs a
later import names (an LND batch open imported from `listchannels`, then
`closedchannels`), matched by the channel point; accepting adds them to the
assigned outputs. A re-import
skips entries with a known ID or a known kind and payment hash. `lightningOwnTransfers` pairs a payment
hash that leaves one own ledger and arrives in another. `lightningPaymentHints`
counts payments to others for a hint beside Buys & sells; they never enter the
cost basis. None of these is applied without the user.

### Interface for Flow

```ts
import { blackBoxes, blackBoxLanes } from 'src/Core/Workspace/Trades/blackBoxes';
import { blackBoxKindColors } from 'src/App/Controls/Display/blackBoxKind';

const boxes = blackBoxes(workspace, ledger.rows, provenance);
const lanes = blackBoxLanes(boxes, blackBoxKindColors());
```

`BlackBoxLane`: `id` (`box:<counterpartyId>`), `counterpartyId`, `label`,
`kind`, `colour`, `status`, `incomplete`, `summary` (one line: kind, in, out,
inside, balance) and `events`. Each `BlackBoxLaneEvent` has `id`, `time`
(milliseconds; absent when unconfirmed, then last), `direction` (`in`, `out`
or `inside`), `kind`, signed `sats`, `balanceSats` after the event, and the
`txid` (and `bridgeId`) that ties it to the wallet lanes. Inside events have
no transaction.

### Opening a Liquid box later

Liquid wallets are black boxes until Liquid watch-only support exists. With a
CT descriptor (`ct(slip77(...),elwpkh(xpub/<0;1>/*))`, exported by Blockstream
Green) the wallet's L-BTC transactions become loaded observations: a peg-in or
swap's Liquid side can be matched to the box's deposit, and movements inside
the box come from observations rather than from recorded balances. The lane and
event interface above stays the same; inside events then carry their Liquid
transaction.
