// Synthetic multisig files over the BIP-129 2-of-2 test vector keys; see
// tests/fixtures/multisig/SOURCE.md.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import { deriveMultisigAddresses, multisigPolicyKey } from './multisig';
import {
  MULTISIG_IMPORT_NOTE_MESSAGES,
  MultisigImportError,
  multisigPreview,
  parseMultisigImport,
  startingIndexScanFloor,
  type MultisigImportErrorCode,
} from './multisigImport';

const FIXTURES = new URL('../../../../tests/fixtures/multisig/', import.meta.url);
const fixture = (name: string) => readFileSync(new URL(name, FIXTURES), 'utf8');

const KEY_1 =
  'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz';
const KEY_2 =
  'xpub6EebMbEps7ZcV3FYEnddRsvrFWDrt2tiPmCeM7pPXQEmphvq9ZfJ1LWFUDjf3vxCeBuPrfyGrMazWUsYsetrnHatQZVLJH7LsgCjtMqdzgj';
const FIRST = 'bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej';
const ORIGIN_1 = { fingerprint: '1cf0bf7e', path: "48'/0'/0'/2'" };
const ORIGIN_2 = { fingerprint: '4fc1dd4a', path: "48'/0'/0'/2'" };
const EXPECTED_POLICY = {
  scriptType: 'p2wsh',
  threshold: 2,
  sorted: true,
  cosigners: [
    { key: KEY_1, origin: ORIGIN_1 },
    { key: KEY_2, origin: ORIGIN_2 },
  ],
};

/** Append a valid BIP-380 checksum. */
const withChecksum = (descriptor: string) => `${descriptor}#${descriptorChecksum(descriptor)}`;

function codeOf(run: () => unknown): MultisigImportErrorCode | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof MultisigImportError) return error.code;
    throw error;
  }
  return undefined;
}

describe('multisig wallet files', () => {
  it.each([
    ['multisig-sparrow-descriptor.txt', 'descriptor', 'multipath'],
    ['multisig-keeper-descriptor.txt', 'descriptor', 'multipath'],
    ['multisig-sparrow.bsms', 'bsms', 'multipath'],
    ['multisig-bip129-template.bsms', 'bsms', 'bip129'],
    ['multisig-nunchuk.bsms', 'bsms', 'any'],
    ['multisig-coldcard-p2wsh.txt', 'coldcard', 'implied'],
    ['multisig-bluewallet-vault.txt', 'coldcard', 'implied'],
    ['multisig-caravan-p2wsh.json', 'caravan', 'implied'],
    ['multisig-specter.json', 'specter', 'receive-change'],
  ])('%s reads as the same 2-of-2 wallet', (file, format, notation) => {
    const parsed = parseMultisigImport(fixture(file), 'mainnet');
    expect(parsed.format).toBe(format);
    expect(parsed.pathNotation).toBe(notation);
    expect(parsed.policy).toEqual(EXPECTED_POLICY);
    expect(deriveMultisigAddresses(parsed.policy, 'mainnet', 0, 0, 1)[0].address).toBe(FIRST);
  });

  it('keeps names, the stated first address and notes', () => {
    expect(parseMultisigImport(fixture('multisig-coldcard-p2wsh.txt'), 'mainnet').name).toBe(
      'SyntheticVault',
    );
    expect(parseMultisigImport(fixture('multisig-caravan-p2wsh.json'), 'mainnet').name).toBe(
      'SyntheticVault',
    );
    expect(parseMultisigImport(fixture('multisig-specter.json'), 'mainnet')).toMatchObject({
      name: 'SyntheticVault',
      notes: ['change-implied'],
    });
    const nunchuk = parseMultisigImport(fixture('multisig-nunchuk.bsms'), 'mainnet');
    expect(nunchuk.firstAddress).toBe(FIRST);
    expect(nunchuk.notes).toEqual(['any-path-read-as-branches']);
    for (const note of nunchuk.notes) expect(MULTISIG_IMPORT_NOTE_MESSAGES[note]).toBeTruthy();
  });

  it('accepts the three BSMS path notations as one policy', () => {
    const identities = [
      'multisig-bip129-template.bsms',
      'multisig-sparrow.bsms',
      'multisig-nunchuk.bsms',
    ].map((file) => multisigPolicyKey(parseMultisigImport(fixture(file), 'mainnet').policy));
    expect(new Set(identities).size).toBe(1);
  });

  it('reads nested, legacy and unsorted descriptors', () => {
    const keys = `[1cf0bf7e/48h/0h/0h/1h]${KEY_1}/<0;1>/*,${KEY_2}/<0;1>/*`;
    expect(
      parseMultisigImport(withChecksum(`sh(wsh(sortedmulti(2,${keys})))`), 'mainnet').policy
        .scriptType,
    ).toBe('p2sh-p2wsh');
    const legacy = parseMultisigImport(`sh(sortedmulti(2,${keys}))`, 'mainnet');
    expect(legacy.policy.scriptType).toBe('p2sh');
    expect(deriveMultisigAddresses(legacy.policy, 'mainnet', 0, 0, 1)[0].address).toBe(
      '3F1fzLFcP32DefgGwrW8QbsLxzVwbCJYQd',
    );
    // The origin of key 1 says 1h but the key's child number is 2h: dropped, with a note.
    expect(legacy.policy.cosigners[0]).toEqual({ key: KEY_1 });
    expect(legacy.notes).toContain('origin-dropped');
    const unsorted = parseMultisigImport(
      `wsh(multi(2,${KEY_2}/<0;1>/*,${KEY_1}/<0;1>/*))`,
      'mainnet',
    );
    expect(unsorted.policy.sorted).toBe(false);
    expect(unsorted.policy.cosigners.map((cosigner) => cosigner.key)).toEqual([KEY_2, KEY_1]);
    expect(deriveMultisigAddresses(unsorted.policy, 'mainnet', 0, 0, 1)[0].address).toBe(
      'bc1ql39xnrluqhts0j26a4psq0jt4l7sdenq8z4fuxadax4nadxegseqg0rwew',
    );
  });

  it('combines a receive and change descriptor pair and refuses a change descriptor alone', () => {
    const lines = fixture('multisig-sparrow-descriptor.txt').split('\n');
    const receive = lines.find((line) => line.includes('/0/*'))!;
    const change = lines.find((line) => line.includes('/1/*'))!;
    const pair = parseMultisigImport(`${receive}\n${change}`, 'mainnet');
    expect(pair.pathNotation).toBe('receive-change');
    expect(pair.notes).toEqual([]);
    expect(parseMultisigImport(receive, 'mainnet').notes).toEqual(['change-implied']);
    expect(codeOf(() => parseMultisigImport(change, 'mainnet'))).toBe('receive-missing');
  });

  it('reads Electrum cosigner keys with a threshold and their script type from the prefix', () => {
    const keys = fixture('multisig-electrum-2of2-zpub.txt')
      .split('\n')
      .filter((line) => line && !line.startsWith('#'));
    expect(codeOf(() => parseMultisigImport(keys.slice(0, 2).join('\n'), 'mainnet'))).toBe(
      'threshold-needed',
    );
    const zpub = parseMultisigImport(keys.slice(0, 2).join('\n'), 'mainnet', { threshold: 2 });
    expect(zpub).toMatchObject({ format: 'electrum-keys', policy: { scriptType: 'p2wsh' } });
    expect(zpub.policy.cosigners.every((cosigner) => cosigner.key.startsWith('xpub'))).toBe(true);
    const xpub = parseMultisigImport(keys.slice(2, 4).join(' '), 'mainnet', { threshold: 2 });
    expect(xpub.policy.scriptType).toBe('p2sh');
    expect(codeOf(() => parseMultisigImport(keys.slice(1, 3).join('\n'), 'mainnet'))).toBe(
      'script-type-mixed',
    );
  });

  it('needs the script type of a Coldcard file without Format line', () => {
    const text = fixture('multisig-coldcard-p2wsh.txt').replace(/^Format:.*$/m, '');
    expect(codeOf(() => parseMultisigImport(text, 'mainnet'))).toBe('format-missing');
    expect(parseMultisigImport(text, 'mainnet', { scriptType: 'p2sh' }).policy.scriptType).toBe(
      'p2sh',
    );
  });

  it.each<[string, () => string, MultisigImportErrorCode]>([
    [
      'a wrong checksum',
      () => fixture('multisig-keeper-descriptor.txt').trim().replace(/#.*$/, '#qqqqqqqq'),
      'checksum',
    ],
    [
      'a first address that does not match',
      () =>
        fixture('multisig-sparrow.bsms').replace(
          FIRST,
          'bc1qadzwxa64npxwe889lp6ndfcfr56ucd44s5m0kxn4vsdv4ah6zefqdf83yp',
        ),
      'first-address-mismatch',
    ],
    [
      'an encrypted or newer BSMS record',
      () => fixture('multisig-sparrow.bsms').replace('BSMS 1.0', 'BSMS 2.0'),
      'bsms-version',
    ],
    [
      'keys with different paths',
      () => `wsh(sortedmulti(1,${KEY_1}/**,${KEY_2}/0/*))`,
      'path-mixed',
    ],
    ['keys without address paths', () => `wsh(sortedmulti(1,${KEY_1},${KEY_2}))`, 'path-missing'],
    [
      'a hardened wildcard',
      () => `wsh(sortedmulti(1,${KEY_1}/0/*h,${KEY_2}/0/*h))`,
      'path-unsupported',
    ],
    [
      'a taproot multisig',
      () => `tr(${KEY_1},multi_a(1,${KEY_1}/0/*,${KEY_2}/0/*))`,
      'script-unsupported',
    ],
    ['a single-key descriptor', () => `wpkh(${KEY_1}/0/*)`, 'script-unsupported'],
    [
      'a threshold above the keys',
      () => `wsh(sortedmulti(3,${KEY_1}/**,${KEY_2}/**))`,
      'threshold',
    ],
    ['a repeated key', () => `wsh(sortedmulti(1,${KEY_1}/**,${KEY_1}/**))`, 'key-duplicate'],
    [
      'a raw public key',
      () => `wsh(sortedmulti(1,02${'11'.repeat(32)},${KEY_2}/**))`,
      'key-invalid',
    ],
    [
      'descriptors of two wallets',
      () =>
        `wsh(sortedmulti(1,${KEY_1}/**,${KEY_2}/**))\nwsh(sortedmulti(2,${KEY_1}/**,${KEY_2}/**))`,
      'descriptors-differ',
    ],
    [
      'a Caravan file for testnet',
      () => fixture('multisig-caravan-p2wsh.json').replace('"mainnet"', '"testnet"'),
      'network-mismatch',
    ],
    [
      'a Coldcard policy that lists fewer keys',
      () => fixture('multisig-coldcard-p2wsh.txt').replace('Policy: 2 of 2', 'Policy: 2 of 3'),
      'quorum-mismatch',
    ],
    ...[-1, 1.5, '100', 4_001].map((start): [string, () => string, MultisigImportErrorCode] => [
      `a Caravan starting index of ${JSON.stringify(start)}`,
      () =>
        fixture('multisig-caravan-p2wsh.json').replace(
          '"startingAddressIndex": 0',
          `"startingAddressIndex": ${JSON.stringify(start)}`,
        ),
      'starting-index-unsupported',
    ]),
    ['plain prose', () => 'my vault, keys are on the shelf', 'unrecognized'],
    ['nothing', () => '   \n ', 'empty'],
  ])('refuses %s', (_label, text, code) => {
    expect(codeOf(() => parseMultisigImport(text(), 'mainnet'))).toBe(code);
  });

  it('keeps a Caravan starting address index for the scan floor', () => {
    const later = parseMultisigImport(
      fixture('multisig-caravan-p2wsh.json').replace(
        '"startingAddressIndex": 0',
        '"startingAddressIndex": 100',
      ),
      'mainnet',
    );
    expect(later).toMatchObject({ startingIndex: 100, notes: ['starting-index'] });
    expect(later.policy).toEqual(EXPECTED_POLICY);
    expect(startingIndexScanFloor(later.startingIndex, 20)).toEqual({ receive: 121, change: 121 });
    const first = parseMultisigImport(fixture('multisig-caravan-p2wsh.json'), 'mainnet');
    expect(first.startingIndex).toBeUndefined();
    expect(startingIndexScanFloor(first.startingIndex, 20)).toBeUndefined();
  });

  it('refuses mainnet keys in a testnet workspace', () => {
    expect(codeOf(() => parseMultisigImport(fixture('multisig-sparrow.bsms'), 'testnet4'))).toBe(
      'key-network',
    );
  });

  it('refuses private material anywhere and never repeats it', () => {
    // BIP32 test vector 1 master private key (public test data).
    const xprv =
      'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
    const text = fixture('multisig-sparrow-descriptor.txt').replace(KEY_1, xprv);
    let message = '';
    try {
      parseMultisigImport(text, 'mainnet');
    } catch (error) {
      message = (error as Error).message;
      expect((error as MultisigImportError).code).toBe('extended-private-key');
    }
    expect(message).toMatch(/private key/);
    expect(message).not.toContain(xprv.slice(4, 20));
    expect(codeOf(() => parseMultisigImport('x'.repeat(20_001), 'mainnet'))).toBe('too-long');
  });

  it('previews three receive and change addresses', () => {
    const parsed = parseMultisigImport(fixture('multisig-keeper-descriptor.txt'), 'mainnet');
    const preview = multisigPreview(parsed.policy, 'mainnet');
    expect(preview.receive).toEqual([
      FIRST,
      'bc1qadzwxa64npxwe889lp6ndfcfr56ucd44s5m0kxn4vsdv4ah6zefqdf83yp',
      'bc1q0m35ecmgf3qsg82rmdj29p5fx378z2aphmca86cl75lm0925ekasdreazs',
    ]);
    expect(preview.change[0]).toBe(
      'bc1qyrqgd353glhdawwhaqz0ttxw70rdmg5j27mg3hsw6k4ttudfgvrqvdz4rc',
    );
  });
});
