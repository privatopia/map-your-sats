# 21bitcoin export from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- `smoke.csv` is the unchanged `text` of the case `twentyone:smoke` in
  `crates/wallets/tests/vectors/python_twentyone_imports.json` on Kassiber's generated test-data branch `t3code/test-data` at commit
  `2758ae18ed50ef4cd0025c0200c45338eae0e695`, the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`.
- `expected.json` holds the records Kassiber's tests expect, with the fields `external_id`,
  `occurred_at`, `direction`, `kind`, `amount` and `fee` (millisatoshis), `amount_includes_fee`,
  `fiat_currency` and `fiat_value_exact` copied from them (null where the test does not state
  the field). `line` is added here: the file line each record comes from, the header being
  line 1.

All values are synthetic: row ids 1, 2 and 16 and made-up notes.
