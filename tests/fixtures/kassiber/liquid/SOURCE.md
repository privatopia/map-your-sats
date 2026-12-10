# Liquid CT descriptor cases from Kassiber

Test data from [Kassiber](https://github.com/bitcoinaustria/kassiber), MIT License,
Copyright (c) 2026 Bitcoin Austria. The license text is in [../LICENSE.txt](../LICENSE.txt).

- Source file: `crates/wallets/tests/vectors/python_descriptors.json` on Kassiber's generated
  test-data branch `t3code/test-data` at commit `2758ae18ed50ef4cd0025c0200c45338eae0e695`,
  the commit pinned by `tests/test-data.lock` in Kassiber `main` at
  `7a0a2dbfaacb68e5b1703682a28a3a2da0df53d9`. Its data policy: "Synthetic deterministic test
  keys only; generated without books or network."
- `descriptors.json`, `plans`: the descriptor of the `plans` cases `liquid-hex-view`,
  `liquidv1-elwpkh`, `liquidv1-elsh`, `liquid-view-multipath`, `liquid-view-wif-static`,
  `liquid-view-hex-private` and `private-liquid`, whether Kassiber accepts it, and either the
  branch descriptors Kassiber expands it to or its error message. Unchanged.
- `descriptors.json`, `normalizations`: the one Liquid case of the `normalizations` section
  (a descriptor followed by `#wrong`) and the text Kassiber normalizes it to. Unchanged.
- Left out: `crates/wallets/tests/vectors/lwk_chain.json` (address derivation, unblinding and
  chain sync on Elements regtest), since that work belongs to the Liquid library, which is
  not chosen yet, and regtest is not a supported network.
