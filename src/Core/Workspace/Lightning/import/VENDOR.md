# Sources: Lightning file importers

The importers in this folder were written here. No code was copied; the sources below define
the file layouts and what their fields mean.

| Source                                                                                                                                | Commit     | Licence | Used for                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Kassiber](https://github.com/bitcoinaustria/kassiber), `docs/reference/imports.md`, section "Phoenix"                                | `7a0a2dbf` | MIT     | `phoenix.ts`: column names, the signed `amount_msat`, fees as `mining_fee_sat * 1000 + service_fee_msat`, payments out stated with their fees and payments in after them, the fee-only row types, the checks a row must pass, and that `fee_credit_msat` is not read. Copyright (c) 2026 Bitcoin Austria |
| [LND](https://github.com/lightningnetwork/lnd), `lnrpc/lightning.proto` and `lnrpc/rpc_utils.go`                                      | `19334be3` | MIT     | `lndJson.ts`: the `Payment`, `HTLCAttempt`, `Invoice`, `Channel` and `ChannelCloseSummary` fields and enums, and how `lncli` writes them as JSON (proto names, 64-bit integers as strings, bytes as hex)                                                                                                 |
| [Core Lightning](https://github.com/ElementsProject/lightning), `doc/schemas/bkpr-dumpincomecsv.json` and `plugins/bkpr/incomestmt.c` | `3372d4cd` | BSD-MIT | `clnBkpr.ts`: the harmony and koinly layouts, the bookkeeper's event tags, which events the income statement contains, amounts in bitcoin with 11 decimals, and how references and descriptions are written                                                                                              |

## What was adapted

- **Contract.** Every importer returns `LightningEntry` rows (`../lightningRecords.ts`) and
  per-row problems. `msat` is the principal and `feeMsat` the fees the account paid, so the
  balance change of an entry is `msat - feeMsat`. For Phoenix that equals `amount_msat` on every
  row; for a Phoenix payment in, the principal is what arrived plus its fees.
- **Kept and dropped.** Payment hashes and descriptions are kept. Preimages, payment requests,
  routes, route hints, peer public keys and aliases, destinations, close addresses and the
  bookkeeper's account column are never read.
- **Not guessed.** Rows with an unknown type, an inexact amount, a time without zone or a fee
  that cannot be right are reported. LND channel lists carry no dates: entries take the block
  time of their funding or closing transaction from the caller, or are reported.

## Amounts per format

Every entry obeys one rule: the account balance changes by `msat - feeMsat`. `feeMsat` is never
negative. How on-chain amounts relate to `msat`:

| Format  | Entry                                                        | `msat`                                                                                                                         | `feeMsat`                                                        |
| ------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Phoenix | payment, swap-out, channel-close                             | Net: what reached the payee or the on-chain output, `amount_msat` plus the fees (a negative number)                            | Mining fee plus service fee; together with `msat` the full debit |
| Phoenix | receipt, swap-in                                             | Gross: what arrived plus the fees (for a swap-in, the on-chain deposit if the fees are complete)                               | Mining fee plus service fee deducted on arrival                  |
| Phoenix | fee (fee bump, liquidity purchase)                           | 0                                                                                                                              | The whole debit                                                  |
| LND     | channel-open                                                 | The channel capacity, the funding output. The funding transaction's fee is paid by the on-chain wallet and is not in the entry | 0                                                                |
| LND     | channel-close                                                | Net: settled plus time-locked balance paid back on chain. The closing fee and anchors are not in the output and not booked     | 0                                                                |
| LND     | payment, receipt (including amounts pushed at opening)       | The amount paid or received, routing fee excluded                                                                              | Routing fee of a payment                                         |
| CLN     | swap-in, swap-out (deposit into or withdrawal from the node) | The on-chain output amount                                                                                                     | 0; the transaction's fee is a separate `fee` entry with its txid |
| CLN     | payment, receipt                                             | The amount paid or received, parts of one payment merged                                                                       | Routing fee of a payment                                         |
| CLN     | fee (on-chain fee, anchor, rebalance fee)                    | 0                                                                                                                              | The fee                                                          |

The bookkeeper income statement has no channel-open or channel-close entries: moves between the
node's wallet and its channels stay inside the node.

## Coverage and gaps

| Importer      | Layout                                                                 | Notes                                                                                                             |
| ------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `phoenix-csv` | Phoenix payments export                                                | Fiat amount kept in the note                                                                                      |
| `lnd-json`    | `lncli listpayments`, `listinvoices`, `listchannels`, `closedchannels` | Closing fees and anchors are not in the output, so they stay in the ledger balance; forwarding income is not read |
| `cln-bkpr`    | `bkpr-dumpincomecsv harmony` or `koinly`                               | The node is one account with its on-chain wallet; `cointracker` and `quickbooks` lack hashes and are not read     |

The importers rest on documentation and synthetic files; no real export has been checked yet.
