# Extended public key cases from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- Source file: `crates/wallets/tests/vectors/python_descriptors.json` on Kassiber's generated
  test-data branch `t3code/test-data` at commit `2758ae18ed50ef4cd0025c0200c45338eae0e695`,
  the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`. The file states its data policy:
  "Synthetic deterministic test keys only; generated without books or network."
- `previews.json` holds cases of its `previews` section, with the material, the script type
  when the case gives one, and either the addresses Kassiber derives (branch, index, address,
  path) or the error message it expects. Nothing in them is changed.
- `keys`: `material-xpub-p2pkh`, `material-xpub-p2sh-p2wpkh`, `material-xpub-p2wpkh`,
  `material-xpub-p2tr`, `material-ypub`, `material-zpub`, the four `material-tpub-*` cases
  with a script type, `material-upub`, `material-vpub`, `material-xpub-ambiguous`,
  `material-invalid-base58` and `material-bad-key-checksum`.
- `privateMaterial`: every `material-private-*` and `material-standalone-*` case. These hold
  the private keys of the same synthetic test key set; Kassiber publishes them to test that
  they are refused.
- `plans.json` holds single-signature output descriptor cases of the same file. `accepted`:
  the `plans` cases `pkh`, `wpkh`, `sh-wpkh` and `tr`, each with `/<0;1>/*` (`-multipath`) and as
  a receive and change pair (`-pair`), plus `wpkh`, `origin-absent`,
  `origin-hardened-apostrophe`, `checksum-correct` and `tpub-network-test`, each with the
  receive and change addresses of its `targets`; a pair is written as two lines. `rejected`:
  the `plans` cases `pkh-fixed`, `wpkh-fixed`, `static-key`, `static-xonly-tr`,
  `tr-script-tree`, the multisig `-multipath` cases and `checksum-invalid-ignored` (Kassiber
  ignores a wrong checksum; Map Your Sats refuses it), and the `materials` cases
  `private-wpkh`, `private-sh`, `private-tr`, `private-multi`, `private-multipath` and
  `private-wif`. `sparrowText` is the `material-sparrow-text` preview with its addresses.
  Nothing in the descriptors or addresses is changed.
- Left out: BSMS records, Bitcoin Core descriptor JSON and the other `configs` and previews.
