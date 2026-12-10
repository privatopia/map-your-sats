# Bitvavo export from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `export.csv` is `BITVAVO_CSV` from `crates/wallets/src/file_import/tests.rs` (Kassiber
  `main` at `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`), byte order mark included. Kassiber describes it as the
  transactions of its Bitvavo API fixture written as the transaction-history export.
  Expected records: `bitvavo_csv_maps_every_documented_btc_row_type_into_its_custodial_wallet`.
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1.

All values are synthetic: transaction ids such as `buy-gross`, addresses
`bc1qdepositsynthetic` and `0xsynthetic`, and the masked account `NL00BANK*****`.
