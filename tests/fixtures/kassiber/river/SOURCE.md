# River exports from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `smoke.csv` and `base.csv` are the unchanged `text` of the cases `river:smoke` and
  `river:base` in `crates/wallets/tests/vectors/python_exchange_imports.json` on Kassiber's generated test-data branch `t3code/test-data` at commit
  `2758ae18ed50ef4cd0025c0200c45338eae0e695`, the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`.
  Kassiber's `crates/wallets/src/file_import/tests.rs` reads that file.
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1.
- The other 245 River cases vary single cells (numbers, dates, encodings, kinds) and were not
  taken.

All values are synthetic: references such as `RIV-BUY-1`, the address `bc1qriverwithdrawal`
and a transaction id of repeated `a`.
