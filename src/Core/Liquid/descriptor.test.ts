import { HDKey } from '@scure/bip32';
import { describe, expect, it } from 'vitest';
import { LiquidDescriptorError, parseCtDescriptorText } from './descriptor';
import { bitcoinNetworkForLiquid, liquidNetworkFor } from './network';

// Public BIP32 test vector 1 master key, and the same key with testnet version bytes.
const XPUB =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
const TPUB =
  'tpubD6NzVbkrYhZ4XgiXtGrdW5XDAPFCL9h7we1vwNCpn8tGbBcgfVYjXyhWo4E1xkh56hjod1RhGjxbaTLV3X4FyWuejifB9jusQ46QzG87VKp';
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
const BLINDING = 'ab'.repeat(32);

const rejection = (text: string, network: 'liquid' | 'liquidtestnet' = 'liquid') => {
  try {
    parseCtDescriptorText(text, network);
  } catch (error) {
    expect(error).toBeInstanceOf(LiquidDescriptorError);
    // The message never repeats key material from the input.
    expect((error as Error).message).not.toContain(BLINDING);
    expect((error as Error).message).not.toContain(XPUB.slice(4, 30));
    return (error as LiquidDescriptorError).code;
  }
  return undefined;
};

describe('CT descriptor text', () => {
  it('pairs each Bitcoin network with its Liquid network', () => {
    expect(liquidNetworkFor('mainnet')).toBe('liquid');
    expect(liquidNetworkFor('testnet4')).toBe('liquidtestnet');
    expect(bitcoinNetworkForLiquid('liquid')).toBe('mainnet');
    expect(bitcoinNetworkForLiquid('liquidtestnet')).toBe('testnet4');
  });

  it('accepts elwpkh and elsh(wpkh) with a SLIP-77 key and returns a canonical form', () => {
    const native = parseCtDescriptorText(
      `ct(slip77(${BLINDING.toUpperCase()}),elwpkh([73C5DA0A/84h/1776h/0h]${XPUB}/<0;1>/*))#abcdefgh`,
      'liquid',
    );
    expect(native).toEqual({
      network: 'liquid',
      masterBlindingKey: BLINDING,
      scriptType: 'elwpkh',
      key: XPUB,
      origin: { fingerprint: '73c5da0a', path: '84h/1776h/0h' },
      text: `ct(slip77(${BLINDING}),elwpkh([73c5da0a/84h/1776h/0h]${XPUB}/<0;1>/*))`,
    });
    expect(parseCtDescriptorText(native.text, 'liquid')).toEqual(native);
    const nested = parseCtDescriptorText(
      `ct(slip77(${BLINDING}),elsh(wpkh(${TPUB}/<0;1>/*)))`,
      'liquidtestnet',
    );
    expect(nested).toMatchObject({ scriptType: 'elsh-wpkh', network: 'liquidtestnet' });
    expect(nested.origin).toBeUndefined();
  });

  it.each([
    ['plain text', 'not a descriptor', 'not-descriptor'],
    ['a bare blinding key', BLINDING, 'not-descriptor'],
    ['a Bitcoin descriptor', `wpkh(${XPUB}/<0;1>/*)`, 'not-descriptor'],
    [
      'a public blinding key',
      `ct(02${BLINDING},elwpkh(${XPUB}/<0;1>/*))`,
      'unsupported-blinding-key',
    ],
    ['an ELIP-151 key', `ct(elip151,elwpkh(${XPUB}/<0;1>/*))`, 'unsupported-blinding-key'],
    ['a short SLIP-77 key', `ct(slip77(abcd),elwpkh(${XPUB}/<0;1>/*))`, 'unsupported-blinding-key'],
    [
      'multisig',
      `ct(slip77(${BLINDING}),elwsh(multi(1,${XPUB}/<0;1>/*,${XPUB}/<0;1>/*)))`,
      'unsupported-script',
    ],
    ['taproot', `ct(slip77(${BLINDING}),eltr(${XPUB}/<0;1>/*))`, 'unsupported-script'],
    ['a single branch', `ct(slip77(${BLINDING}),elwpkh(${XPUB}/0/*))`, 'unsupported-path'],
    ['a private spending key', `ct(slip77(${BLINDING}),elwpkh(${XPRV}/<0;1>/*))`, 'private-key'],
    [
      'a damaged key',
      `ct(slip77(${BLINDING}),elwpkh(${XPUB.slice(0, -1)}1/<0;1>/*))`,
      'invalid-key',
    ],
  ])('rejects %s', (_name, text, code) => {
    expect(rejection(text)).toBe(code);
  });

  it('rejects a key of the other Liquid network', () => {
    expect(rejection(`ct(slip77(${BLINDING}),elwpkh(${TPUB}/<0;1>/*))`, 'liquid')).toBe(
      'network-mismatch',
    );
    expect(rejection(`ct(slip77(${BLINDING}),elwpkh(${XPUB}/<0;1>/*))`, 'liquidtestnet')).toBe(
      'network-mismatch',
    );
  });
});

describe('CT descriptor text with an ELIP-150 view key', () => {
  // The ELIP-150 view key vector: unrelated to BIP32 test vector 1, whose keys are the wallet.
  const VIEW =
    'xprv9s21ZrQH143K28NgQ7bHCF61hy9VzwquBZvpzTwXLsbmQLRJ6iV9k2hUBRt5qzmBaSpeMj5LdcsHaXJvM7iFEivPryRcL8irN7Na9p65UUb';
  const master = HDKey.fromExtendedKey(XPRV);
  const account = master.derive("m/84'/1776'/0'");
  const ACCOUNT = account.publicExtendedKey;
  const ORIGIN = `[${master.fingerprint.toString(16).padStart(8, '0')}/84h/1776h/0h]`;
  const wallet = (blinding: string, origin = ORIGIN) =>
    `ct(${blinding},elwpkh(${origin}${ACCOUNT}/<0;1>/*))`;

  it('accepts an extended private view key alone or per branch and index', () => {
    const ranged = parseCtDescriptorText(wallet(`${VIEW}/<0;1>/*`), 'liquid');
    expect(ranged).toMatchObject({
      network: 'liquid',
      viewKey: { key: VIEW, ranged: true },
      scriptType: 'elwpkh',
      key: ACCOUNT,
      text: wallet(`${VIEW}/<0;1>/*`),
    });
    expect(ranged.masterBlindingKey).toBeUndefined();
    expect(parseCtDescriptorText(ranged.text, 'liquid')).toEqual(ranged);
    expect(parseCtDescriptorText(wallet(VIEW), 'liquid').viewKey).toEqual({
      key: VIEW,
      ranged: false,
    });
  });

  it('refuses a view key that could spend the wallet', () => {
    const spending = [
      // The account key itself.
      account.privateExtendedKey,
      // The seed's master key, named by the origin, and found without one on a standard path.
      master.privateExtendedKey,
      `${master.privateExtendedKey}/<0;1>/*`,
      // The account's parent and a child of the account.
      master.derive("m/84'/1776'").privateExtendedKey,
      account.deriveChild(5).privateExtendedKey,
    ];
    for (const key of spending) expect(rejection(wallet(key))).toBe('private-key');
    expect(rejection(wallet(master.privateExtendedKey!, ''))).toBe('private-key');
  });

  /** The same key without its BIP32 metadata, as some wallets export it: depth 0, index 0, no
   * parent fingerprint. */
  const stripped = (node: HDKey) =>
    new HDKey(
      node.privateKey
        ? { privateKey: node.privateKey, chainCode: node.chainCode! }
        : { publicKey: node.publicKey!, chainCode: node.chainCode! },
    );
  const bare = (key: string) => `ct(${key},elwpkh(${ACCOUNT}/<0;1>/*))`;
  const strippedAccount = stripped(account).publicExtendedKey;
  const strippedWallet = (key: string) => `ct(${key},elwpkh(${strippedAccount}/<0;1>/*))`;

  it('refuses an address key below the account key, not only its direct child', () => {
    // m/84'/1776'/0'/0/5 holds the spending key of receive address 5.
    const receive5 = account.derive('m/0/5');
    expect(receive5.depth).toBe(account.depth + 2);
    expect(rejection(wallet(receive5.privateExtendedKey))).toBe('private-key');
    expect(rejection(bare(receive5.privateExtendedKey))).toBe('private-key');
    // The change branch key and a change address key.
    expect(rejection(wallet(account.deriveChild(1).privateExtendedKey))).toBe('private-key');
    expect(rejection(wallet(account.derive('m/1/3').privateExtendedKey))).toBe('private-key');
    // An address beyond the searched range, found through the index the key carries.
    expect(rejection(wallet(account.derive('m/0/250').privateExtendedKey))).toBe('private-key');
    // Address keys without metadata, under an account key without metadata.
    expect(rejection(bare(stripped(receive5).privateExtendedKey))).toBe('private-key');
    expect(rejection(strippedWallet(stripped(receive5).privateExtendedKey))).toBe('private-key');
  });

  it('refuses an ancestor of the account key without an origin', () => {
    // m/84' and m/84'/1776' derive the account key through the standard steps.
    expect(rejection(bare(master.derive("m/84'").privateExtendedKey))).toBe('private-key');
    expect(rejection(bare(master.derive("m/84'/1776'").privateExtendedKey))).toBe('private-key');
    expect(rejection(bare(master.privateExtendedKey))).toBe('private-key');
    // The same keys with their metadata removed.
    for (const path of ['m', "m/84'", "m/84'/1776'"])
      expect(rejection(bare(stripped(master.derive(path)).privateExtendedKey))).toBe('private-key');
    // The parent of an account beyond the searched range, by the account key's own index.
    const account42 = master.derive("m/84'/1776'/42'");
    expect(
      rejection(
        `ct(${master.derive("m/84'/1776'").privateExtendedKey},elwpkh(${account42.publicExtendedKey}/<0;1>/*))`,
      ),
    ).toBe('private-key');
  });

  it('refuses the master key under an account key without metadata', () => {
    expect(stripped(account).depth).toBe(0);
    expect(rejection(strippedWallet(master.privateExtendedKey))).toBe('private-key');
    expect(rejection(strippedWallet(`${master.privateExtendedKey}/<0;1>/*`))).toBe('private-key');
    expect(rejection(strippedWallet(stripped(master).privateExtendedKey))).toBe('private-key');
    // Another standard account, purpose and coin type.
    const legacy = stripped(master.derive("m/44'/0'/3'")).publicExtendedKey;
    expect(rejection(`ct(${master.privateExtendedKey},elwpkh(${legacy}/<0;1>/*))`)).toBe(
      'private-key',
    );
    expect(
      rejection(`ct(${master.derive("m/44'").privateExtendedKey},elwpkh(${legacy}/<0;1>/*))`),
    ).toBe('private-key');
  });

  it('refuses an ancestor along a non-standard origin path, from any of its steps', () => {
    const custom = master.derive("m/12'/34'/56'");
    const origin = `[${master.fingerprint.toString(16).padStart(8, '0')}/12h/34h/56h]`;
    const customWallet = (key: string) =>
      `ct(${key},elwpkh(${origin}${stripped(custom).publicExtendedKey}/<0;1>/*))`;
    for (const path of ['m', "m/12'", "m/12'/34'"])
      expect(rejection(customWallet(stripped(master.derive(path)).privateExtendedKey))).toBe(
        'private-key',
      );
  });

  it('accepts an unrelated view key under an account key without metadata or origin', () => {
    expect(parseCtDescriptorText(strippedWallet(VIEW), 'liquid').viewKey).toEqual({
      key: VIEW,
      ranged: false,
    });
    expect(parseCtDescriptorText(bare(`${VIEW}/<0;1>/*`), 'liquid').viewKey).toEqual({
      key: VIEW,
      ranged: true,
    });
  });

  it('refuses a view key of another form or network', () => {
    expect(rejection(wallet(`${VIEW}/0/*`))).toBe('unsupported-blinding-key');
    expect(rejection(wallet(`[2cbe2a6d]${VIEW}`))).toBe('unsupported-blinding-key');
    expect(rejection(wallet(`${VIEW.slice(0, -1)}1`))).toBe('invalid-key');
    const testnetView = HDKey.fromMasterSeed(new Uint8Array(32).fill(7), {
      private: 0x04358394,
      public: 0x043587cf,
    }).privateExtendedKey;
    expect(rejection(wallet(testnetView))).toBe('network-mismatch');
  });
});
