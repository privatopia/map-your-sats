# Bitstamp export from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `example.csv` is the unchanged `docs/exchanges/samples/bitstamp/example.csv` (Kassiber `main`
  at `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`), Bitstamp's current RFC 4180 export layout.
- Expected records: `expected()` in
  `crates/wallets/src/file_import/exchange_api/tests/bitstamp_api.rs`, the rows 2, 3, 4, 5 and 8
  that `bitstamp_csv_and_api_dedupe_in_either_order` imports from this file (the CSV books the
  same rows as the API except 6, 7 and 11).
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1.

All values are synthetic: ids 1 to 12, `Main Account`, order ids 9001 and 9002.
