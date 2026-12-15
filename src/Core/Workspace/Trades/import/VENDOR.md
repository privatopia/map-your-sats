# Vendored: exchange CSV importers

The venue importers in this folder were ported once from BTC-Tracker and are owned here from
now on. There is no upstream sync: fixes and new venues are made in this folder, not pulled from
BTC-Tracker releases.

## What was copied from where

| Source                                                        | Commit     | Licence    | Copyright                             | Used for                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ---------- | ---------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BTC-Tracker](https://github.com/wilqq-the/BTC-Tracker)       | `f7c63dfa` | MIT        | Copyright (c) 2025 wilqq-the          | Ported: `src/app/api/transactions/import/parsers/{kraken,binance,coinbase,strike,bitcoin21,river,cashapp,revolutx}.ts` into `kraken.ts` (trades), `binance.ts`, `coinbase.ts` (fills), `strike.ts`, `bitcoin21.ts`, `river.ts`, `cashapp.ts`, `revolutx.ts`; localized amount and month rules into `amounts.ts` and `dates.ts`; test rows from `src/tests/parsers/` |
| [bitpanda-csv](https://github.com/veeso/bitpanda-csv)         | `6b1a13a8` | MIT        | Copyright (c) 2022 Christian Visintin | Column meanings and the sample layout for `bitpanda.ts`; no code copied (Rust)                                                                                                                                                                                                                                                                                      |
| [gocryptoadmin](https://github.com/mariotoffia/gocryptoadmin) | `f545d200` | Apache-2.0 | gocryptoadmin authors                 | Bitstamp column layout and the meaning of Value (excluding the fee) for `bitstamp.ts`; no code copied (Go)                                                                                                                                                                                                                                                          |

Ported files start with an attribution line naming the BTC-Tracker file and commit. The full
BTC-Tracker licence is in [`BTC-Tracker.LICENSE.txt`](BTC-Tracker.LICENSE.txt) and in
`THIRD_PARTY_NOTICES.md` (`npm run licenses`).

Written here without an upstream: `csv.ts` (RFC 4180 reader), `drafts.ts`, `registry.ts`,
`mapped.ts` (user-mapped columns and values), `entityLinks.ts`, `templateRecords.ts`,
`templates.ts`, the Kraken ledger importer, the Coinbase transaction
history importer and the Bisq 1 importer (`bisq.ts`, from the column, status and label
definitions in Bisq's source, bisq-network/bisq @ `c277a8a`, AGPL-3.0; no code copied).

## What was adapted

- **Contract.** BTC-Tracker returns `ImportTransaction` rows (float BTC, price per BTC, a date
  without time, `TRANSFER` with a transfer type). Each importer here returns `TradeDraft` rows
  from `../tradeDraft.ts`: integer sats, ISO 8601 UTC timestamps, fiat amount and fee kept
  separate, bitcoin fees in sats, and the venue reference in `externalRef` for duplicate checks.
- **Exact amounts.** Amounts are converted from text to integer sats and cents (`amounts.ts`)
  instead of `parseFloat`. Fiat amounts are never derived from a float price.
- **Skipped rows.** BTC-Tracker returns `null` for rows it ignores. Here every row is either a
  draft or a skipped entry with a line number and reason (`ImportCollector`).
- **CSV.** BTC-Tracker splits on newlines before reading quotes, so a quoted line break breaks a
  row. `csv.ts` reads RFC 4180 records and finds the header below any preamble lines.
- **Currencies.** Only EUR, USD, CHF and GBP become fiat fields. Other currencies (PLN, USDT)
  keep their amount in the note instead of being relabelled; BTC-Tracker mapped USDT to USD.
- **Kinds.** `TRANSFER` rows become `deposit` or `withdrawal`; Lightning movements carry the note
  "Lightning". River interest paid in bitcoin is a BTC credit (`affiliate-credit`); other
  rewards and boosts are skipped with a reason.
- **Additions.** Strike sells, River sells and withdrawals, and 21bitcoin bitcoin deposits and
  withdrawals are read; BTC-Tracker skipped them. Coinbase fills use size times price because
  the export's total includes the fee. Binance fees paid in BTC are kept in sats; BTC-Tracker
  relabelled them as quote currency.
- **Dropped.** BTC-Tracker's own legacy and standard formats, JSON import, confidence scores
  and logging.

## Coverage and gaps

| Importer           | Layout                                                                          | Notes                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kraken-ledger`    | Ledger export                                                                   | Pairs trade legs by `refid`; skips pending rows                                                                                                                         |
| `kraken-trades`    | Trades export                                                                   |                                                                                                                                                                         |
| `binance`          | Trade history and order history                                                 | Trade history rows carry no id                                                                                                                                          |
| `coinbase-fills`   | Coinbase Advanced fills                                                         |                                                                                                                                                                         |
| `coinbase-history` | App transaction history                                                         | Takes a withdrawal address from the notes                                                                                                                               |
| `cashapp`          | Bitcoin transactions CSV                                                        | US zone abbreviations converted to UTC                                                                                                                                  |
| `strike`           | Both statement layouts, any account currency                                    | Numeric dates month or day first, from evidence                                                                                                                         |
| `21bitcoin`        | Transaction export                                                              | Local times read as UTC                                                                                                                                                 |
| `river`            | Account activity                                                                | No row id; local times read as UTC                                                                                                                                      |
| `revolutx`         | Account statement (English, Polish)                                             | No row id; local times read as UTC                                                                                                                                      |
| `bitpanda`         | Trade history                                                                   | Rewards (`transfer`) skipped                                                                                                                                            |
| `bitstamp`         | Transactions export (Type, Datetime, ..., Sub Type)                             | No row id; the newer layout is not covered                                                                                                                              |
| `bisq`             | Bisq 1 `tradeHistory.csv` (English, German), optionally with `transactions.csv` | Local times without zone: the user picks it. Cancelled offers ignored; mediated, arbitrated, disputed, BSQ and altcoin trades reported. Not checked against a real file |
| `csv`              | Any CSV through a column mapping                                                | Never auto-detected                                                                                                                                                     |

Not covered by a venue importer: Relai, Pocket and Bison (no permissive reference or public
column specification was found) and Bitstamp's newer export. Use the column mapping for them.
