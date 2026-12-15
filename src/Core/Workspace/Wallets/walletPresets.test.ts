import { describe, expect, it } from 'vitest';
import vectors from './testVectors/walletPresetVectors.json';
import {
  assertWalletDescriptor,
  deriveUncheckedWalletAddresses,
  deriveWalletAddresses,
  inspectExtendedPublicKey,
  inspectWalletKey,
  isAccountLevelKey,
  verifyDerivedAddresses,
  type WalletDerivationSource,
} from './walletDerivation';
import { directBranchDescriptor, parseWalletDescriptor } from './descriptorImport';
import {
  presetKeyShape,
  presetKeyWarning,
  SAMOURAI_ACCOUNT,
  walletPreset,
  WALLET_PRESETS,
} from './walletPresets';
import { parseExtendedPublicKey, type Network, type ScriptType } from '../../Bitcoin';

// Expected addresses come from embit (generateWalletPresetVectors.py), not from this app's
// derivation code. The keys are derived from BIP32 test vector 1's public seed.
type Vector = (typeof vectors.cases)[number];
const byName = (name: string): Vector => {
  const found = vectors.cases.find((item) => item.name === name);
  if (!found) throw new Error(`Missing vector ${name}`);
  return found;
};
const network = (item: Vector) => item.network as Network;

/** The wallet the app stores for a vector: a plain account key, or the descriptor's key. */
function walletFor(item: Vector): WalletDerivationSource {
  if (isAccountLevelKey(item.key, network(item)) && !item.extra.length)
    return { key: item.key, scriptType: item.scriptType as ScriptType };
  const parsed = parseWalletDescriptor(item.descriptor, network(item));
  return { key: parsed.walletKey, scriptType: parsed.scriptType, descriptor: parsed.text };
}

const derive = (wallet: WalletDerivationSource, net: Network, branch: 0 | 1) =>
  deriveWalletAddresses(wallet, net, branch, 0, 3).map((item) => item.address);

describe('wallet preset derivations against an independent implementation', () => {
  it.each(vectors.cases)('$name derives its receive and change addresses', (item) => {
    const wallet = walletFor(item);
    expect(derive(wallet, network(item), 0)).toEqual(item.receive);
    expect(derive(wallet, network(item), 1)).toEqual(item.change);
    // The descriptor form derives the same addresses.
    const parsed = parseWalletDescriptor(item.descriptor, network(item));
    const fromDescriptor = {
      key: parsed.walletKey,
      scriptType: parsed.scriptType,
      descriptor: parsed.text,
    };
    expect(derive(fromDescriptor, network(item), 0)).toEqual(item.receive);
    expect(derive(fromDescriptor, network(item), 1)).toEqual(item.change);
  });

  it('imports Bisq 1 keys as they are today: depth 3, hardened, zpub fixes native SegWit', () => {
    const segwit = byName('bisq-segwit');
    expect(inspectExtendedPublicKey(segwit.key, 'mainnet')).toEqual({
      prefix: 'zpub',
      account: 1,
      depth: 3,
      suggestedScriptType: 'p2wpkh',
    });
    expect(inspectExtendedPublicKey(byName('bisq-legacy').key, 'mainnet').account).toBe(0);
    expect(inspectExtendedPublicKey(byName('bisq-segwit-testnet').key, 'testnet4').prefix).toBe(
      'vpub',
    );
  });

  it('imports Samourai and Ashigaru Whirlpool accounts at their large hardened indexes', () => {
    for (const [name, account] of [
      ['samourai-badbank', SAMOURAI_ACCOUNT.badbank],
      ['samourai-premix', SAMOURAI_ACCOUNT.premix],
      ['samourai-postmix', SAMOURAI_ACCOUNT.postmix],
      ['samourai-ricochet', SAMOURAI_ACCOUNT.ricochet],
    ] as const)
      expect(inspectExtendedPublicKey(byName(name).key, 'mainnet').account).toBe(account);
  });

  it('derives postmix nested and legacy change from the same key in xpub form', () => {
    const postmix = byName('samourai-postmix');
    const xpub = parseExtendedPublicKey(postmix.key, 'mainnet').bip32Key;
    for (const [name, scriptType] of [
      ['samourai-postmix-nested', 'p2sh-p2wpkh'],
      ['samourai-postmix-legacy', 'p2pkh'],
    ] as const) {
      expect(byName(name).key).toBe(xpub);
      expect(derive({ key: xpub, scriptType }, 'mainnet', 1)).toEqual(byName(name).change);
    }
  });
});

describe('wallet presets', () => {
  const accountFor = (source: Parameters<typeof walletPreset>[0], id: string) =>
    walletPreset(source).accounts.find((item) => item.id === id)!;
  const cases: [Parameters<typeof walletPreset>[0], string, string][] = [
    ['bisq', 'segwit', 'bisq-segwit'],
    ['bisq', 'legacy', 'bisq-legacy'],
    ['samourai', 'deposit-84', 'samourai-deposit-84'],
    ['samourai', 'deposit-49', 'samourai-deposit-49'],
    ['samourai', 'deposit-44', 'samourai-deposit-44'],
    ['samourai', 'premix', 'samourai-premix'],
    ['samourai', 'postmix', 'samourai-postmix'],
    ['samourai', 'badbank', 'samourai-badbank'],
    ['samourai', 'ricochet', 'samourai-ricochet'],
    ['wasabi', 'segwit', 'wasabi-segwit'],
    ['wasabi', 'taproot', 'wasabi-taproot'],
    ['electrum', 'segwit', 'electrum-segwit'],
    ['electrum', 'standard', 'electrum-standard'],
  ];

  it.each(cases)('%s %s matches the path and script type of its vector', (source, id, name) => {
    const account = accountFor(source, id);
    const item = byName(name);
    expect(account.path.mainnet.replaceAll("'", 'h')).toBe(item.path);
    expect(account.scriptType).toBe(item.scriptType);
    expect(presetKeyWarning(account, item.key, 'mainnet')).toBeUndefined();
  });

  it('keeps coin type 0 for Bisq and uses coin type 1 for others on testnet', () => {
    expect(accountFor('bisq', 'segwit').path.testnet4.replaceAll("'", 'h')).toBe(
      byName('bisq-segwit-testnet').path,
    );
    expect(accountFor('wasabi', 'segwit').path.testnet4.replaceAll("'", 'h')).toBe(
      byName('wasabi-segwit-testnet').path,
    );
    expect(
      presetKeyWarning(accountFor('bisq', 'segwit'), byName('bisq-segwit-testnet').key, 'testnet4'),
    ).toBeUndefined();
  });

  it('warns when a key cannot be the chosen account', () => {
    expect(
      presetKeyWarning(accountFor('bisq', 'segwit'), byName('samourai-deposit-84').key, 'mainnet'),
    ).toContain("m/44'/0'/1'");
    expect(
      presetKeyWarning(
        accountFor('electrum', 'segwit'),
        byName('electrum-standard').key,
        'mainnet',
      ),
    ).toContain("m/0'");
    expect(presetKeyWarning(accountFor('bisq', 'segwit'), 'not a key', 'mainnet')).toBeUndefined();
    expect(presetKeyShape(accountFor('samourai', 'postmix'), 'mainnet')).toEqual({
      depth: 3,
      index: 0xfffffffe,
    });
  });

  it('gives every source three lines of help and sets the documented scan floors', () => {
    expect(WALLET_PRESETS.map((preset) => preset.id)).toEqual([
      'other',
      'bisq',
      'samourai',
      'wasabi',
      'electrum',
    ]);
    for (const preset of WALLET_PRESETS) expect(preset.help).toHaveLength(3);
    expect(accountFor('bisq', 'segwit').scanFloor).toEqual({ receive: 200, change: 200 });
    expect(accountFor('samourai', 'postmix').alsoScriptTypes).toEqual(['p2sh-p2wpkh', 'p2pkh']);
    expect(accountFor('electrum', 'standard').directBranches).toBe(true);
  });
});

describe('free key depth through a descriptor', () => {
  const standard = byName('electrum-standard');
  const steps = byName('unhardened-steps');

  it('refuses a master or unhardened key without a descriptor', () => {
    expect(isAccountLevelKey(standard.key, 'mainnet')).toBe(false);
    expect(isAccountLevelKey(steps.branchKey, 'mainnet')).toBe(false);
    expect(() =>
      deriveWalletAddresses({ key: standard.key, scriptType: 'p2pkh' }, 'mainnet', 0, 0, 1),
    ).toThrow('master public key');
    expect(() =>
      inspectWalletKey({ key: steps.branchKey, scriptType: 'p2wpkh' }, 'mainnet'),
    ).toThrow('account-level');
  });

  it('accepts them with a matching descriptor, for derivation and stored-wallet checks', () => {
    const direct = directBranchDescriptor(standard.key, 'p2pkh', 'mainnet');
    const wallet = { key: standard.key, scriptType: 'p2pkh' as const, descriptor: direct.text };
    expect(inspectWalletKey(wallet, 'mainnet')).toEqual({
      prefix: 'xpub',
      account: undefined,
      depth: 0,
      suggestedScriptType: undefined,
    });
    const derived = deriveWalletAddresses(wallet, 'mainnet', 0, 0, 3);
    expect(derived.map((item) => item.address)).toEqual(standard.receive);
    expect(() => verifyDerivedAddresses(wallet.key, 'mainnet', wallet, derived)).not.toThrow();
    expect(() =>
      verifyDerivedAddresses(wallet.key, 'mainnet', { scriptType: 'p2pkh' }, derived),
    ).toThrow('master public key');
    const unchecked = deriveUncheckedWalletAddresses(
      { ...wallet, scanFloor: undefined },
      'mainnet',
      2,
    );
    expect(unchecked.filter((item) => item.branch === 1).map((item) => item.address)).toEqual(
      standard.change.slice(0, 2),
    );
    // Account-level keys keep working with or without a descriptor.
    const zpub = byName('bisq-segwit');
    const parsed = parseWalletDescriptor(zpub.descriptor, 'mainnet');
    expect(
      inspectWalletKey({ key: zpub.key, scriptType: 'p2wpkh', descriptor: parsed.text }, 'mainnet')
        .account,
    ).toBe(1);
  });

  it('refuses a descriptor that does not match the wallet', () => {
    const direct = directBranchDescriptor(standard.key, 'p2pkh', 'mainnet').text;
    const base = { key: standard.key, scriptType: 'p2pkh' as const, descriptor: direct };
    expect(() => assertWalletDescriptor(base, 'mainnet')).not.toThrow();
    expect(() => assertWalletDescriptor({ ...base, scriptType: 'p2wpkh' }, 'mainnet')).toThrow(
      'does not match',
    );
    expect(() =>
      assertWalletDescriptor({ ...base, changeScriptType: 'p2wpkh' }, 'mainnet'),
    ).toThrow('does not match');
    expect(() =>
      assertWalletDescriptor({ ...base, key: byName('bisq-legacy').key }, 'mainnet'),
    ).toThrow('does not match');
    // Saved text must be canonical: the same descriptor without its checksum is refused.
    expect(() =>
      assertWalletDescriptor({ ...base, descriptor: direct.split('#')[0] }, 'mainnet'),
    ).toThrow('does not match');
    expect(() =>
      assertWalletDescriptor({ ...base, descriptor: 'wsh(multi(1,xpub))' }, 'mainnet'),
    ).toThrow('Wallet descriptor is invalid.');
    expect(() =>
      deriveWalletAddresses({ ...base, scriptType: 'p2tr' }, 'mainnet', 0, 0, 1),
    ).toThrow('does not match');
  });

  it('derives the descriptor wallet key from unhardened steps', () => {
    const parsed = parseWalletDescriptor(steps.descriptor, 'mainnet');
    const wallet = {
      key: parsed.walletKey,
      scriptType: parsed.scriptType,
      descriptor: parsed.text,
    };
    expect(inspectWalletKey(wallet, 'mainnet')).toMatchObject({ depth: 4, account: undefined });
    // The account key with the same descriptor is not the wallet's key.
    expect(() => assertWalletDescriptor({ ...wallet, key: parsed.key }, 'mainnet')).toThrow(
      'does not match',
    );
  });
});
