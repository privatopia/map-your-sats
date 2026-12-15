# Multisig and address-list samples

Synthetic files in the formats of Sparrow (descriptor text and BSMS), Nunchuk (BSMS with `/*`),
BIP-129 (BSMS template with `/**`), Keeper (descriptor), Coldcard and BlueWallet (vault text),
Caravan and Specter (JSON), shaped after each project's export code. All carry the same two
public keys, the 2-of-2 key set of the BIP-129 NO_ENCRYPTION test vector (BSD-2-Clause), whose
first receive address `bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej` BIP-129
publishes. `multisig-electrum-2of2-zpub.txt` holds the cosigner master public keys of two Electrum
multisig test wallets (MIT, `tests/test_wallet_vertical.py`).

`expected-addresses.csv` lists receive (chain 0) and change (chain 1) addresses 0 to 2 for those
keys. Index 0 of `bip129-2of2` `wsh-sortedmulti` and of both Electrum wallets are the published
values; the other rows were derived independently with a separate implementation of BIP32,
BIP67 and the script encodings. `wsh-multi-key2-first` is `wsh(multi(2,key2,key1))`, so key
order matters there. `address-list-sample.txt` holds three of these addresses. No file holds
private material, and none of these keys is used by anyone.
