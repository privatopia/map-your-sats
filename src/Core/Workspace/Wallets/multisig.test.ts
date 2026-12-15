// Published multisig vectors: BIP-129 (BSD-2-Clause) and Electrum's multisig test wallets (MIT).
// Sources and the rows derived independently: tests/fixtures/multisig/SOURCE.md.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hexToBytes } from '@noble/hashes/utils.js';
import { scriptToAddress } from '../../Bitcoin/index';
import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import {
  deriveMultisigAddresses,
  deriveUncheckedMultisigAddresses,
  multisigOutputScript,
  multisigPolicyKey,
  multisigScript,
  normalizeCosignerKey,
  verifyMultisigAddresses,
  type MultisigPolicy,
} from './multisig';
import type { MultisigScriptType } from './wallets';
import { parseMultisigImport } from './multisigImport';

const FIXTURES = new URL('../../../../tests/fixtures/multisig/', import.meta.url);
const fixture = (name: string) => readFileSync(new URL(name, FIXTURES), 'utf8');

const KEY_1 =
  'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz';
const KEY_2 =
  'xpub6EebMbEps7ZcV3FYEnddRsvrFWDrt2tiPmCeM7pPXQEmphvq9ZfJ1LWFUDjf3vxCeBuPrfyGrMazWUsYsetrnHatQZVLJH7LsgCjtMqdzgj';

function policy(
  scriptType: MultisigScriptType,
  sorted: boolean,
  keys: readonly string[],
  threshold = 2,
): MultisigPolicy {
  return { scriptType, threshold, sorted, cosigners: keys.map((key) => ({ key })) };
}

const electrumKeys = fixture('multisig-electrum-2of2-zpub.txt')
  .split('\n')
  .filter((line) => line && !line.startsWith('#'));

const VECTORS: Record<string, MultisigPolicy> = {
  'bip129-2of2/wsh-sortedmulti': policy('p2wsh', true, [KEY_1, KEY_2]),
  'bip129-2of2/sh-wsh-sortedmulti': policy('p2sh-p2wsh', true, [KEY_1, KEY_2]),
  'bip129-2of2/sh-sortedmulti': policy('p2sh', true, [KEY_1, KEY_2]),
  'bip129-2of2/wsh-multi-key2-first': policy('p2wsh', false, [KEY_2, KEY_1]),
  'electrum-ms-zpub/wsh-sortedmulti': parseMultisigImport(
    electrumKeys.slice(0, 2).join('\n'),
    'mainnet',
    { threshold: 2 },
  ).policy,
  'electrum-ms-xpub/sh-sortedmulti': parseMultisigImport(
    electrumKeys.slice(2, 4).join('\n'),
    'mainnet',
    { threshold: 2 },
  ).policy,
};

const expected = fixture('expected-addresses.csv')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [vector, script, chain, index, address] = line.split(',');
    return {
      id: `${vector}/${script}`,
      branch: Number(chain) as 0 | 1,
      index: Number(index),
      address,
    };
  });

describe('multisig address derivation', () => {
  it('covers every row of the expected-address table', () => {
    expect(expected).toHaveLength(30);
    expect(new Set(expected.map((row) => row.id))).toEqual(new Set(Object.keys(VECTORS)));
  });

  it.each(expected)('derives $id branch $branch index $index', ({ id, branch, index, address }) => {
    const [derived] = deriveMultisigAddresses(VECTORS[id], 'mainnet', branch, index, 1);
    expect(derived.address).toBe(address);
    expect(derived.path).toBe(`account/${branch}/${index}`);
    expect(derived.branch).toBe(branch);
    expect(derived.index).toBe(index);
  });

  it('derives a consecutive range equal to single derivations', () => {
    const wallet = VECTORS['bip129-2of2/wsh-sortedmulti'];
    const range = deriveMultisigAddresses(wallet, 'mainnet', 1, 0, 3).map((item) => item.address);
    expect(range).toEqual(
      expected
        .filter((row) => row.id === 'bip129-2of2/wsh-sortedmulti' && row.branch === 1)
        .sort((a, b) => a.index - b.index)
        .map((row) => row.address),
    );
  });

  it('matches the BIP-129 1-of-2 public key vector and its descriptor checksum', () => {
    const keys = [
      hexToBytes('026d15412460ba0d881c21837bb999233896085a9ed4e5445bd637c10e579768ba'),
      hexToBytes('030baf0497ab406ff50cb48b4013abac8a0338758d2fd54cd934927afa57cc2062'),
    ];
    const script = multisigOutputScript('p2wsh', multisigScript(1, keys, true));
    expect(scriptToAddress(script, 'mainnet')).toBe(
      'bc1quqy523xu3l8che3s8vja8n33qtg0uyugr9l5z092s3wa50p8t7rqy6zumf',
    );
    expect(
      descriptorChecksum(
        "wsh(sortedmulti(1,[59865f44/48'/0'/0'/2']026d15412460ba0d881c21837bb999233896085a9ed4e5445bd637c10e579768ba,[b7044ca6/48'/0'/0'/2']030baf0497ab406ff50cb48b4013abac8a0338758d2fd54cd934927afa57cc2062))",
      ),
    ).toBe('rzx9dffd');
  });

  it('pushes key counts above 16 as data, as CScript does', () => {
    const keys = Array.from({ length: 17 }, (_, i) =>
      hexToBytes(`02${(i + 1).toString(16).padStart(64, '0')}`),
    );
    const script = multisigScript(17, keys, false);
    expect(Array.from(script.subarray(0, 2))).toEqual([0x01, 17]);
    expect(Array.from(script.subarray(-3))).toEqual([0x01, 17, 0xae]);
    expect(script.length).toBe(2 + 17 * 34 + 3);
  });

  it('treats sorted key order as irrelevant and unsorted order as part of the policy', () => {
    expect(multisigPolicyKey(policy('p2wsh', true, [KEY_1, KEY_2]))).toBe(
      multisigPolicyKey(policy('p2wsh', true, [KEY_2, KEY_1])),
    );
    expect(multisigPolicyKey(policy('p2wsh', false, [KEY_1, KEY_2]))).not.toBe(
      multisigPolicyKey(policy('p2wsh', false, [KEY_2, KEY_1])),
    );
  });

  it('refuses invalid policies', () => {
    expect(() =>
      deriveMultisigAddresses(policy('p2wsh', true, [KEY_1, KEY_1]), 'mainnet', 0, 0, 1),
    ).toThrow('twice');
    expect(() =>
      deriveMultisigAddresses(policy('p2wsh', true, [KEY_1, KEY_2], 3), 'mainnet', 0, 0, 1),
    ).toThrow('threshold');
    expect(() =>
      deriveMultisigAddresses(policy('p2wsh', true, [KEY_1, KEY_2]), 'testnet4', 0, 0, 1),
    ).toThrow('mainnet');
    // Saved keys are neutral xpubs; a Zpub is accepted on import only.
    expect(() =>
      deriveMultisigAddresses(
        policy('p2wsh', true, [electrumKeys[0], electrumKeys[1]]),
        'mainnet',
        0,
        0,
        1,
      ),
    ).toThrow('xpub or tpub');
    expect(() =>
      deriveMultisigAddresses(policy('p2wsh', true, [KEY_1, KEY_2]), 'mainnet', 0, 0, 1001),
    ).toThrow('1–1000');
  });

  it('normalizes SLIP-132 multisig prefixes to xpub and reports their script type', () => {
    const zpub = normalizeCosignerKey(electrumKeys[0], 'mainnet');
    expect(zpub.key.startsWith('xpub')).toBe(true);
    expect(zpub.prefix).toBe('Zpub');
    expect(zpub.impliedScriptType).toBe('p2wsh');
    expect(normalizeCosignerKey(KEY_1, 'mainnet')).toMatchObject({ key: KEY_1, depth: 4 });
    expect(() => normalizeCosignerKey(`${KEY_1.slice(0, -1)}1`, 'mainnet')).toThrow('checksum');
  });
});

describe('multisig address verification', () => {
  const wallet = VECTORS['bip129-2of2/sh-wsh-sortedmulti'];
  const addresses = [
    ...deriveMultisigAddresses(wallet, 'mainnet', 0, 0, 3),
    ...deriveMultisigAddresses(wallet, 'mainnet', 1, 5, 2),
  ];

  it('accepts derived addresses in any order', () => {
    expect(() =>
      verifyMultisigAddresses(wallet, 'mainnet', [...addresses].reverse()),
    ).not.toThrow();
  });

  it('refuses a swapped, duplicated or foreign address', () => {
    const swapped = addresses.map((item, i) =>
      i === 1
        ? { ...item, address: addresses[2].address, scripthash: addresses[2].scripthash }
        : item,
    );
    expect(() => verifyMultisigAddresses(wallet, 'mainnet', swapped)).toThrow('does not match');
    expect(() => verifyMultisigAddresses(wallet, 'mainnet', [...addresses, addresses[0]])).toThrow(
      'duplicate',
    );
    const other = deriveMultisigAddresses(
      VECTORS['bip129-2of2/wsh-sortedmulti'],
      'mainnet',
      0,
      0,
      1,
    );
    expect(() => verifyMultisigAddresses(wallet, 'mainnet', other)).toThrow('does not match');
  });

  it('derives unchecked addresses up to the gap, raised to the floor', () => {
    const derived = deriveUncheckedMultisigAddresses(
      { ...wallet, scanFloor: { receive: 30, change: 0 } },
      'mainnet',
      20,
    );
    expect(derived.filter((item) => item.branch === 0)).toHaveLength(30);
    expect(derived.filter((item) => item.branch === 1)).toHaveLength(20);
  });
});
