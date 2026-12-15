"""Generate walletPresetVectors.json with embit, an implementation independent of the app's
@scure/bip32 code. Synthetic keys only: the seed is BIP32 test vector 1
(000102030405060708090a0b0c0d0e0f). Run: python3 generateWalletPresetVectors.py > walletPresetVectors.json
(embit 0.8.0)."""
import json
from embit import bip32, script
from embit.descriptor.checksum import add_checksum
from embit.networks import NETWORKS

SEED = bytes.fromhex("000102030405060708090a0b0c0d0e0f")
ROOT = bip32.HDKey.from_seed(SEED)
FINGERPRINT = ROOT.my_fingerprint.hex()
H = 0x80000000

NET = {"mainnet": NETWORKS["main"], "testnet4": NETWORKS["test"]}
SCRIPT = {
    "p2pkh": lambda pub: script.p2pkh(pub),
    "p2sh-p2wpkh": lambda pub: script.p2sh(script.p2wpkh(pub)),
    "p2wpkh": lambda pub: script.p2wpkh(pub),
    "p2tr": lambda pub: script.p2tr(pub),
}
DESCRIPTOR = {"p2pkh": "pkh({})", "p2sh-p2wpkh": "sh(wpkh({}))", "p2wpkh": "wpkh({})", "p2tr": "tr({})"}
ENCODING = {"xpub": "xpub", "ypub": "ypub", "zpub": "zpub", "tpub": "xpub", "upub": "ypub", "vpub": "zpub"}


def path_text(path):
    return "/".join(f"{i - H}h" if i >= H else str(i) for i in path)


def addresses(key, network, script_type, branch, count=3):
    parent = key.derive([branch])
    return [
        SCRIPT[script_type](parent.derive([i]).get_public_key()).address(NET[network])
        for i in range(count)
    ]


def case(name, network, path, script_type, prefix, extra=(), change_script_type=None):
    """`path` leads from the master to the exported key; `extra` are unhardened steps written
    after the key in a descriptor."""
    exported = ROOT.derive(list(path)).to_public()
    version = NET[network][ENCODING[prefix]]
    key = exported.to_base58(version)
    bip32_key = exported.to_base58(NET[network]["xpub"])
    parent = exported.derive(list(extra)) if extra else exported
    origin = f"[{FINGERPRINT}/{path_text(path)}]" if path else f"[{FINGERPRINT}]"
    suffix = "".join(f"/{i}" for i in extra) + "/<0;1>/*"
    descriptor = add_checksum(DESCRIPTOR[script_type].format(origin + bip32_key + suffix))
    return {
        "name": name,
        "network": network,
        "path": "m" + ("/" + path_text(path) if path else ""),
        "extra": list(extra),
        "key": key,
        "scriptType": script_type,
        **({"changeScriptType": change_script_type} if change_script_type else {}),
        "descriptor": descriptor,
        "branchKey": parent.to_base58(version) if extra else key,
        "receive": addresses(parent, network, script_type, 0),
        "change": addresses(parent, network, change_script_type or script_type, 1),
    }


cases = [
    # Bisq 1: BisqKeyChainGroupStructure, coin type 0 on every network.
    case("bisq-segwit", "mainnet", [44 + H, H, 1 + H], "p2wpkh", "zpub"),
    case("bisq-legacy", "mainnet", [44 + H, H, H], "p2pkh", "xpub"),
    case("bisq-segwit-testnet", "testnet4", [44 + H, H, 1 + H], "p2wpkh", "vpub"),
    # Samourai / Ashigaru: SamouraiAccountIndex and BIP_WALLET (ExtLibJ).
    case("samourai-deposit-84", "mainnet", [84 + H, H, H], "p2wpkh", "zpub"),
    case("samourai-deposit-49", "mainnet", [49 + H, H, H], "p2sh-p2wpkh", "ypub"),
    case("samourai-deposit-44", "mainnet", [44 + H, H, H], "p2pkh", "xpub"),
    case("samourai-badbank", "mainnet", [84 + H, H, 2147483644 + H], "p2wpkh", "zpub"),
    case("samourai-premix", "mainnet", [84 + H, H, 2147483645 + H], "p2wpkh", "zpub"),
    case("samourai-postmix", "mainnet", [84 + H, H, 2147483646 + H], "p2wpkh", "zpub"),
    case("samourai-postmix-nested", "mainnet", [84 + H, H, 2147483646 + H], "p2sh-p2wpkh", "xpub"),
    case("samourai-postmix-legacy", "mainnet", [84 + H, H, 2147483646 + H], "p2pkh", "xpub"),
    case("samourai-ricochet", "mainnet", [84 + H, H, 2147483647 + H], "p2wpkh", "zpub"),
    # Wasabi: KeyManager.GetAccountKeyPath.
    case("wasabi-segwit", "mainnet", [84 + H, H, H], "p2wpkh", "xpub"),
    case("wasabi-taproot", "mainnet", [86 + H, H, H], "p2tr", "xpub"),
    case("wasabi-segwit-testnet", "testnet4", [84 + H, 1 + H, H], "p2wpkh", "tpub"),
    # Electrum: keystore.from_seed, standard "m/" and segwit "m/0h/".
    case("electrum-standard", "mainnet", [], "p2pkh", "xpub"),
    case("electrum-segwit", "mainnet", [H], "p2wpkh", "zpub"),
    # A descriptor with unhardened steps after the key.
    case("unhardened-steps", "mainnet", [84 + H, H, H], "p2wpkh", "xpub", extra=(7,)),
    case("unhardened-steps-root", "testnet4", [], "p2tr", "tpub", extra=(0, 5)),
]
print(json.dumps({"seed": SEED.hex(), "fingerprint": FINGERPRINT, "generator": "embit 0.8.0", "cases": cases}, indent=2))
