# Strike exports from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `smoke.csv` is the unchanged `text` of the case `strike:smoke` in
  `crates/wallets/tests/vectors/python_strike_imports.json` on Kassiber's generated test-data branch `t3code/test-data` at commit
  `2758ae18ed50ef4cd0025c0200c45338eae0e695`, the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`.
- `activity.csv` is the Activity export that `strike_activity()` builds in
  `crates/wallets/src/file_import/tests.rs` (Kassiber `main` at `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`), with
  `STRIKE_ACTIVITY_HEADER` and CRLF line ends; the two transaction hashes the test writes as
  `"cd".repeat(32)` and `"ef".repeat(32)` are spelled out. Expected records:
  `strike_activity_export_books_sales_once_and_sends_fee_inclusive`.
- `fee-reading.csv` is the file `strike_sale_and_buy_fiat_read_the_fee_their_price_shows`
  builds in the same test file.
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1.

All values are synthetic: references such as `strike-buy-1` and `s-sale`, hashes of repeated
characters, the invoice `lnbc1sampleinvoice` and the address `bc1qstrikewithdrawal`.
