# BIP-329 label cases from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).
Kassiber `main` at commit `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`.

- `labels.jsonl`: Kassiber's `examples/labels.jsonl`, unchanged. The records Kassiber accepts
  from it follow from `docs/reference/imports.md` (section "BIP329": every valid record is
  stored) and `crates/transactions/src/metadata/bip329.rs` (`normalized()`).
- `duplicate-merge.jsonl`: the file written by the test
  `duplicate_merge_keeps_null_fields_and_nested_kassiber_data_and_projects_only_last_tag` in
  `crates/transactions/tests/bip329.rs`. Kassiber matches `ref` against its own transactions, so
  the test uses the placeholders `single` and `out:0`; they are replaced here by the example
  transaction id of BIP-329 (`f91d0a8a…aafd`) and `f91d0a8a…aafd:0`. Nothing else is changed.
- `expected.json`:
  - `labels.jsonl` and `duplicate-merge.jsonl`: the records and labels Kassiber's test asserts
    (`label` "last", `origin` "old" kept, output `label` "locked", `spendable` false).
  - `malformed-line`: the file of the test
    `malformed_lines_and_failed_invalidation_leave_labels_tags_and_history_unchanged` (same
    `ref` replacement), with the error it asserts ("Invalid BIP329 JSON on line 3") and no
    record stored.
  - `rules`: one-record files for the checks in `normalized()` and `load()` of
    `crates/transactions/src/metadata/bip329.rs`: input records, missing and null labels,
    `spendable` on a non-output record, a non-boolean `spendable`, and an unknown record type.
    These expectations come from that code, not from a Kassiber test.

The transaction id is the published example from BIP-329; there is no wallet data.
