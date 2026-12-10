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
- Left out: output descriptors, BSMS records and Bitcoin Core descriptor JSON (`plans`,
  `configs`, the other previews), since wallets here are an account key and a script type.
