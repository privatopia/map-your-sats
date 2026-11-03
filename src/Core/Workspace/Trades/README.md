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
| `lots.ts`                                          | `computeLots`: pure FIFO and moving average                                          |
| `ledgerLots.ts`                                    | Lot events from the ledger, account pools and unrecorded wallet activity             |
| `tradeExports.ts`                                  | Plain CSV, Kassiber, dali-rp2 and BIP-329 rate exports                               |
| `tradeDraft.ts`                                    | The contract importers produce                                                       |
| `addTradeDrafts.ts`                                | The entry points that persist reviewed drafts (`importTradeDrafts` for a whole plan) |
| `import/mapped.ts`                                 | User-mapped columns, type values, units, number and date formats                     |
| `import/entityLinks.ts`                            | Links mapped names to counterparties, payment accounts and accounts                  |
| `import/templateRecords.ts`, `import/templates.ts` | Saved import templates: schema and edits                                             |

## Rules

- A trade is linked to a transaction (`txid`), booked on a venue account
  (`accountId`), or the ledger marks it "?". A withdrawal or deposit always
  needs its transaction and its account.
- A trade linked to a transaction may leave kind, BTC amount and date to it;
  wallet, counterparty and KYC class come from provenance unless recorded.
- A transaction carries at most one purchase or sale, and one movement per
  venue account.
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
(`import/registry.ts`): source and venue reference, or source, kind, time and
amount for rows without a reference, against imported trades and earlier drafts
of the batch. A
draft's `txid` becomes `reportedTxid`, a suggestion the user confirms in the
editor. Rejected rows come back with a reason instead of failing the batch.

A mapped CSV (`import/mapped.ts`) maps columns to draft fields, each distinct
value of the type column to a kind (or `buy-sell` / `deposit-withdrawal` by
the amount's sign, or ignore), and reads BTC, mBTC or sats, decimal comma or
point, and dates in a detected or chosen order and IANA zone (UTC when none is
chosen). Drafts carry `counterpartyName`, `paymentAccountName` and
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
