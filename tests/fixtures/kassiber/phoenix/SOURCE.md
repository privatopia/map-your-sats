# Phoenix CSV cases from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- Source file: `crates/wallets/tests/vectors/python_imports.json` on Kassiber's generated
  test-data branch `t3code/test-data` at commit `2758ae18ed50ef4cd0025c0200c45338eae0e695`,
  the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`. Kassiber's test
  `crates/wallets/src/file_import/tests.rs` reads it.
- Each `.csv` file is the unchanged `text` of one case with format `phoenix_csv`.
  `expected.json` holds, per case, the Kassiber case name, the file, a comparison group, and
  either Kassiber's expected records (only the fields `external_id`, `occurred_at`,
  `direction`, `amount`, `fee`, `amount_includes_fee`, `kind` and `payment_hash`, copied
  unchanged) or the message of the error Kassiber expects.
- 19 of the 67 Phoenix cases were taken. The others are variants of the same checks (the
  same refusal for each payment type and sign, fiat value parsing, which this importer keeps
  only as a note, overflow, a byte order mark, and hashes with control characters).

| File                                 | Kassiber case                            |
| ------------------------------------ | ---------------------------------------- |
| `smoke.csv`                          | `phoenix:smoke`                          |
| `extra-cells.csv`                    | `phoenix:extra-cells`                    |
| `fiat-blank.csv`                     | `phoenix:fiat-`                          |
| `hash-blank.csv`                     | `phoenix:hash-`                          |
| `hash-uppercase.csv`                 | `phoenix:hash-ABAB…AB`                   |
| `hash-not-hex.csv`                   | `phoenix:hash-xxxx…xx`                   |
| `amount-blank.csv`                   | `phoenix:integer-amount_msat-`           |
| `received-negative.csv`              | `phoenix:integer-amount_msat--2`         |
| `amount-arabic-digits.csv`           | `phoenix:integer-amount_msat-١_٢`        |
| `mining-fee-arabic-digits.csv`       | `phoenix:integer-mining_fee_sat-١_٢`     |
| `refused-sent-negative-fee.csv`      | `phoenix:direction-lightning_sent-0`     |
| `refused-liquidity-negative-fee.csv` | `phoenix:direction-liquidity_purchase-1` |
| `refused-unknown-type.csv`           | `phoenix:direction-unknown-1`            |
| `refused-amount-decimal.csv`         | `phoenix:integer-amount_msat-1.0`        |
| `refused-amount-text.csv`            | `phoenix:integer-amount_msat-no`         |
| `refused-mining-fee-negative.csv`    | `phoenix:integer-mining_fee_sat--2`      |
| `refused-service-fee-negative.csv`   | `phoenix:integer-service_fee_msat--2`    |
| `refused-missing-columns.csv`        | `phoenix:missing-columns`                |
| `refused-not-phoenix.csv`            | `phoenix:empty`                          |

All values are synthetic: payment IDs such as `11111111-aaaa-bbbb-cccc-000000000001`, hashes
of repeated digits, node IDs and addresses spelled with `fake`, and the placeholder ID `id`.
