# Bitcoin.de statements from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `statement.csv` is `BITCOINDE_CSV` from
  `crates/wallets/src/file_import/tests/bitcoinde_csv.rs` (Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`), which Kassiber describes as a synthetic German statement. Expected
  records: `expected_rows()` in `crates/wallets/src/file_import/exchange_api/tests/bitcoinde_api.rs`,
  which `bitcoinde_csv_and_api_store_each_booking_once` there checks against this file.
- `english.csv` is the English statement in `bitcoinde_csv_reads_both_layouts_and_the_proven_order`
  in `bitcoinde_csv.rs`, with that test's expected records.
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1. `feeLine` names the line of the network fee row that Kassiber books with its payout.

All values are synthetic: references such as `TRADE1` and `AFF-1`, and the addresses
`bc1qsyntheticpayoutaddress…` and `bc1qsyntheticdepositaddress…`. The deposit reference is a
64-character hex string from the same synthetic statement.
