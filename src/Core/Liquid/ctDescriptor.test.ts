import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { HDKey } from '@scure/bip32';
import { describe, expect, it } from 'vitest';
import { blindingKeyFor, deriveScript, parseCtDescriptor } from './ctDescriptor';
import { witnessKeyHashAddresses } from './liquidAddress';
import { LiquidDescriptorError, type CtDescriptor } from './descriptor';
import { descriptorChecksum } from './descriptorChecksum';
import { LiquidPrimitiveError } from './primitives';

/*
 * Public test vectors from Blockstream's Liquid Wallet Kit (github.com/Blockstream/lwk, MIT OR
 * BSD-2-Clause, master 45d2029c of 9 Dec 2026):
 * - TESTNET: lwk_wasm/test_data/update_with_mnemonic/descriptor.txt, first address from
 *   lwk_wasm/src/lib.rs `test_data`; further addresses as LWK 0.21.0 derives them.
 * - MAINNET: lwk_wasm/src/wollet.rs `DESCRIPTOR` and `test_wollet_address`.
 */
const TESTNET =
  "ct(slip77(b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4),elwpkh([5abf90c6/84'/1'/0']tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh/<0;1>/*))#0eyzu7yr";
const MAINNET =
  "ct(slip77(0371e66dde8ab9f3cb19d2c20c8fa2d7bd1ddc73454e6b7ef15f0c5f624d4a86),elsh(wpkh([75ea4a43/49'/1776'/0']xpub6D3Y5EKNsmegjE7azkF2foAYFivHrV5u7tcnN2TXELxv1djNtabCHtp3jMvxqEhTU737mYSUqHD1sA5MdZXQ8DWJLNft1gwtpzXZDsRnrZd/<0;1>/*)))#efvhq75f";
const TESTNET_MASTER_KEY = 'b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4';

const TESTNET_RECEIVE = [
  {
    address:
      'tlq1qqwql6y6tswwhdx5423yraz27fghllv04tutsgwje6sumc34ux8pmpv2n9ruj4sy23my2yvwz5cknhlcacjkavu07vn5fr5e8s',
    scriptPubKey: '0014b15328f92ac08a8ec8a231c2a62d3bff1dc4add6',
    unconfidentialAddress: 'tex1qk9fj37f2cz9gaj9zx8p2vtfmluwuftwk0l0fv0',
    blindingPublicKey: '0381fd134b839d769a9554483e895e4a2fffb1f55f17043a59d439bc46bc31c3b0',
  },
  {
    address:
      'tlq1qqgf5clkqat728qxf7f235qj6e6724lngdyqaarq2qrcpeezdqys6w7uwmsydx78vhr9y9tvknec23pg6y5rtx4rluals6tm2h',
    scriptPubKey: '00147b8edc08d378ecb8ca42ad969e70a8851a2506b3',
    unconfidentialAddress: 'tex1q0w8dczxn0rkt3jjz4ktfuu9gs5dz2p4nmhe83j',
    blindingPublicKey: '02134c7ec0eafca380c9f2551a025acebcaafe686901de8c0a00f01ce44d0121a7',
  },
  {
    address:
      'tlq1qq2y29w6e5e7lwdnq7q0w7aalehfwvdgmpqtrdzm4uxdhqyqd4qwhvyq58hrx0xsggutj0dwq5ahm3t989jzgc30p29ey6w7j4',
    scriptPubKey: '001410143dc6679a08471727b5c0a76fb8aca72c848c',
    unconfidentialAddress: 'tex1qzq2rm3n8ngyyw9e8khq2wmac4jnjepyv2t80mz',
    blindingPublicKey: '0288a2bb59a67df73660f01eef77bfcdd2e6351b0816368b75e19b70100da81d76',
  },
  {
    address:
      'tlq1qq2mre9tr30d29avlv3vtkpzhmwx5mmd78lleh9kj5l726cftrnwynk3s98f40m2pmtjppaxe79cwtdz3wmxlwldz2t892jel5',
    scriptPubKey: '0014da3029d357ed41dae410f4d9f170e5b45176cdf7',
    unconfidentialAddress: 'tex1qmgczn56ha4qa4eqs7nvlzu89k3ghdn0hl5qhu5',
    blindingPublicKey: '02b63c95638bdaa2f59f6458bb0457db8d4dedbe3fff9b96d2a7fcad612b1cdc49',
  },
  {
    address:
      'tlq1qqtgvpg52h0wsl3628kst75azz47kfzh8qh7zuhtgpjuwlusqu7e97ur7dsycwl7dracpyu3lf2mjxczaww2synx9vck278se5',
    scriptPubKey: '0014707e6c09877fcd1f7012723f4ab723605d739502',
    unconfidentialAddress: 'tex1qwplxczv80lx37uqjwgl54dervpwh89gzhamux6',
    blindingPublicKey: '02d0c0a28abbdd0fc74a3da0bf53a2157d648ae705fc2e5d680cb8eff200e7b25f',
  },
];
const TESTNET_CHANGE_0 =
  'tlq1qq2c50qwds6at7kf4xg873gfm6vfaqw5f8pvy4n2vmnq8k893nsdgrzra8n0qra94j2gawyd88slttey8l3627gqxcw2prwmkx';

const descriptorRejection = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    // No rejection repeats key material from the input.
    expect((error as Error).message).not.toContain(TESTNET_MASTER_KEY);
    expect((error as Error).message).not.toContain('tpubDCizYVR8');
    if (error instanceof LiquidDescriptorError || error instanceof LiquidPrimitiveError)
      return error.code;
    throw error;
  }
  return undefined;
};

describe('descriptor checksum', () => {
  it('matches the checksums LWK writes for both supported forms', () => {
    expect(descriptorChecksum(TESTNET.slice(0, -9))).toBe('0eyzu7yr');
    expect(descriptorChecksum(MAINNET.slice(0, -9))).toBe('efvhq75f');
  });

  it('refuses characters descriptors cannot contain', () => {
    expect(descriptorChecksum('ct(é)')).toBeUndefined();
  });
});

describe('CT descriptor parsing', () => {
  it('accepts both forms with a correct checksum and returns the canonical text', () => {
    const testnet = parseCtDescriptor(TESTNET, 'liquidtestnet');
    expect(testnet).toMatchObject({
      network: 'liquidtestnet',
      masterBlindingKey: TESTNET_MASTER_KEY,
      scriptType: 'elwpkh',
      origin: { fingerprint: '5abf90c6', path: "84'/1'/0'" },
      text: TESTNET.slice(0, -9),
    });
    expect(parseCtDescriptor(MAINNET, 'liquid')).toMatchObject({
      network: 'liquid',
      scriptType: 'elsh-wpkh',
      text: MAINNET.slice(0, -9),
    });
    // Without a checksum there is nothing to verify.
    expect(parseCtDescriptor(TESTNET.slice(0, -9), 'liquidtestnet').text).toBe(testnet.text);
  });

  it('rejects a wrong or tampered checksum', () => {
    expect(
      descriptorRejection(() =>
        parseCtDescriptor(`${TESTNET.slice(0, -8)}aaaaaaaa`, 'liquidtestnet'),
      ),
    ).toBe('invalid-descriptor');
    const tampered = TESTNET.replace('b1ec7bea', 'b1ec7beb');
    expect(descriptorRejection(() => parseCtDescriptor(tampered, 'liquidtestnet'))).toBe(
      'invalid-descriptor',
    );
  });

  it('rejects every form other than slip77 with elwpkh or elsh(wpkh)', () => {
    const tpub =
      'tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh';
    const cases: [string, string][] = [
      // ELIP-150 bare blinding key and ELIP-151, both of which LWK itself accepts.
      [`ct(${TESTNET_MASTER_KEY},elwpkh(${tpub}/<0;1>/*))`, 'unsupported-blinding-key'],
      [`ct(elip151,elwpkh(${tpub}/<0;1>/*))`, 'unsupported-blinding-key'],
      [`elwpkh(${tpub}/<0;1>/*)`, 'not-descriptor'],
      [`ct(slip77(${TESTNET_MASTER_KEY}),elwsh(multi(1,${tpub}/<0;1>/*)))`, 'unsupported-script'],
      [`ct(slip77(${TESTNET_MASTER_KEY}),eltr(${tpub}/<0;1>/*))`, 'unsupported-script'],
      [`ct(slip77(${TESTNET_MASTER_KEY}),elwpkh(${tpub}/0/*))`, 'unsupported-path'],
    ];
    for (const [text, code] of cases)
      expect(descriptorRejection(() => parseCtDescriptor(text, 'liquidtestnet'))).toBe(code);
    expect(descriptorRejection(() => parseCtDescriptor(TESTNET, 'liquid'))).toBe(
      'network-mismatch',
    );
  });
});

describe('script derivation', () => {
  it('derives the receive and change addresses LWK derives for elwpkh on Liquid testnet', () => {
    const descriptor = parseCtDescriptor(TESTNET, 'liquidtestnet');
    TESTNET_RECEIVE.forEach((expected, index) => {
      const derived = deriveScript(descriptor, 0, index);
      expect(derived).toMatchObject({
        branch: 0,
        index,
        address: expected.address,
        scriptPubKey: expected.scriptPubKey,
        unconfidentialAddress: expected.unconfidentialAddress,
      });
      // Electrum script hash: SHA-256 of the script, byte-reversed.
      expect(derived.scripthash).toMatch(/^[0-9a-f]{64}$/);
      // SLIP-77: the address carries the public key of HMAC-SHA256(master key, script).
      const key = blindingKeyFor(descriptor, derived.scriptPubKey);
      expect(bytesToHex(secp256k1.getPublicKey(hexToBytes(key), true))).toBe(
        expected.blindingPublicKey,
      );
    });
    expect(deriveScript(descriptor, 1, 0).address).toBe(TESTNET_CHANGE_0);
  });

  it('derives the elsh(wpkh) mainnet address LWK derives', () => {
    const derived = deriveScript(parseCtDescriptor(MAINNET, 'liquid'), 0, 0);
    expect(derived.address).toBe(
      'VJLAQiChRTcVDXEBKrRnSBnGccJLxNg45zW8cuDwkhbxb8NVFkb4U2QMWAzot4idqhLMWjtZ7SXA4nrA',
    );
    expect(derived.scriptPubKey).toBe('a9148aa4ffe968d00861bf4c98ad14a68595cb2f54ba87');
    expect(derived.unconfidentialAddress).toBe('GupcK5uQ4T8od8gV2xfrNKyHf32FEqxWqH');
  });

  it('refuses indexes outside unhardened derivation and descriptors it did not parse', () => {
    const descriptor = parseCtDescriptor(TESTNET, 'liquidtestnet');
    for (const index of [-1, 0x80000000, 1.5, Number.NaN])
      expect(descriptorRejection(() => deriveScript(descriptor, 0, index))).toBe(
        'invalid-derivation',
      );
    expect(descriptorRejection(() => deriveScript(descriptor, 2 as 0, 0))).toBe(
      'invalid-derivation',
    );
    const forged = { ...descriptor, masterBlindingKey: 'zz' } as CtDescriptor;
    expect(descriptorRejection(() => deriveScript(forged, 0, 0))).toBe('invalid-descriptor');
    expect(descriptorRejection(() => blindingKeyFor(descriptor, 'not hex'))).toBe(
      'invalid-derivation',
    );
  });
});

/*
 * ELIP-150 (github.com/ElementsProject/ELIPs, elip-0150.mediawiki), test vector "View
 * Descriptor": ct(<xprv>,elwpkh(<xpub>)) and the address it generates.
 */
const ELIP150_VIEW_KEY =
  'xprv9s21ZrQH143K28NgQ7bHCF61hy9VzwquBZvpzTwXLsbmQLRJ6iV9k2hUBRt5qzmBaSpeMj5LdcsHaXJvM7iFEivPryRcL8irN7Na9p65UUb';
const ELIP150_XPUB =
  'xpub69H7F5d8KSRgmmdJg2KhpAK8SR3DjMwAdkxj3ZuxV27CprR9LgpeyGmXUbC6wb7ERfvrnKZjXoUmmDznezpbZb7ap6r1D3tgFxHmwMkQTPH';

describe('ELIP-150 view keys', () => {
  const publicOf = (key: string) => secp256k1.getPublicKey(hexToBytes(key), true);

  it('derives the blinding key of the ELIP-150 view descriptor vector', () => {
    // The vector's script key has no path; here it is the account key and the vector's script
    // is that key's own witness program, which the unranged view key blinds the same way.
    const descriptor = parseCtDescriptor(
      `ct(${ELIP150_VIEW_KEY},elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
      'liquid',
    );
    expect(descriptor.viewKey).toEqual({ key: ELIP150_VIEW_KEY, ranged: false });
    expect(descriptor.masterBlindingKey).toBeUndefined();
    const program = ripemd160(sha256(HDKey.fromExtendedKey(ELIP150_XPUB).publicKey!));
    const script = bytesToHex(concatBytes(Uint8Array.of(0x00, 0x14), program));
    expect(
      witnessKeyHashAddresses('liquid', program, publicOf(blindingKeyFor(descriptor, script))),
    ).toEqual({
      address:
        'lq1qq2r0pdvcknjpwev96qu9975alzqs78cvsut5ju82t7tv8d645dgmwknpl78t02k2xqgdh9ltmfmpy9ssk7qfvtk83xqzx62q4',
      unconfidentialAddress: 'ex1qtfsllr4h4t9rqyxmjl4a5asjzcgt0qyktcafre',
    });
  });

  it('blinds each script with the view key of its branch and index when written /<0;1>/*', () => {
    const ranged = parseCtDescriptor(
      `ct(${ELIP150_VIEW_KEY}/<0;1>/*,elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
      'liquid',
    );
    const unranged = parseCtDescriptor(
      `ct(${ELIP150_VIEW_KEY},elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
      'liquid',
    );
    const view = HDKey.fromExtendedKey(ELIP150_VIEW_KEY);
    const keys = new Set<string>();
    for (const [branch, index] of [
      [0, 0],
      [0, 1],
      [1, 0],
    ] as const) {
      const derived = deriveScript(ranged, branch, index);
      const key = blindingKeyFor(ranged, derived.scriptPubKey, { branch, index });
      keys.add(key);
      // The address carries the public key of the blinding key for its slot.
      const program = hexToBytes(derived.scriptPubKey.slice(4));
      expect(witnessKeyHashAddresses('liquid', program, publicOf(key)).address).toBe(
        derived.address,
      );
      // The same script under the unranged key, tweaked from the key itself, differs.
      expect(blindingKeyFor(unranged, derived.scriptPubKey)).not.toBe(key);
      // The ranged key is the unranged reading of the slot's child key.
      const child = parseCtDescriptor(
        `ct(${view.deriveChild(branch).deriveChild(index).privateExtendedKey},elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
        'liquid',
      );
      expect(blindingKeyFor(child, derived.scriptPubKey)).toBe(key);
    }
    expect(keys.size).toBe(3);
    expect(
      descriptorRejection(() => blindingKeyFor(ranged, deriveScript(ranged, 0, 0).scriptPubKey)),
    ).toBe('invalid-derivation');
  });

  /*
   * elements-miniscript (github.com/ElementsProject/elements-miniscript, CC0-1.0) at 3fff570c,
   * src/confidential/mod.rs, test `descriptor_wildcard`: ct(<xprv>/*,elwpkh(<xpub>/*)) at index
   * 1 blinds with the view key's child 1. Our parser takes only `/<0;1>/*`, so the child is given
   * as an unranged view key and the script is the vector's.
   */
  it('matches the elements-miniscript wildcard view key vector', () => {
    const masterXpub =
      'xpub661MyMwAqRbcEcT9W98HZP2kFzyzQQZkYnrRnrM8uD8kH8kSeFoQHq1x2iihLgC6PXGy5LrjCL66uSNhJ8pwjfx2rMUTLWuRMns2EG9xnjs';
    const child = parseCtDescriptor(
      `ct(${HDKey.fromExtendedKey(ELIP150_VIEW_KEY).deriveChild(1).privateExtendedKey},elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
      'liquid',
    );
    const program = ripemd160(sha256(HDKey.fromExtendedKey(masterXpub).deriveChild(1).publicKey!));
    const script = bytesToHex(concatBytes(Uint8Array.of(0x00, 0x14), program));
    expect(
      witnessKeyHashAddresses('liquid', program, publicOf(blindingKeyFor(child, script))),
    ).toEqual({
      address:
        'lq1qqf6690fpw2y00hv5a84zsydjgztg2089d5xnll4k4cstzn63uvgudd907qpvlvvwd5ym9gx7j0v46elf23kfxhmutc58z4k24',
      unconfidentialAddress: 'ex1qkjhlqqk0kx8x6zdj5r0f8k2avl54gmynyjcw4v',
    });
  });

  /*
   * Neither LWK nor elements-miniscript derives addresses from ct(<xprv>/<0;1>/*,...) itself:
   * LWK refuses it (lwk_wollet/src/descriptor.rs, BlindingViewMultiUnsupported) and
   * elements-miniscript's at_derivation_index returns ConversionError::MultiKey. These
   * addresses are its BIP 389 reading, ct(<xprv>/<b>/*,elwpkh(<xpub>/<b>/*)) for b = 0 and 1,
   * as elements-miniscript 3fff570c derives them (`at_derivation_index` and `address`). Generated
   * by a one-off GitHub Actions job, map-your-sats commit 44a2cecb (.github/elip150-vector),
   * run 48758291647, with the ELIP-150 vector keys.
   */
  it('matches elements-miniscript addresses for a /<0;1>/* view key', () => {
    const ranged = parseCtDescriptor(
      `ct(${ELIP150_VIEW_KEY}/<0;1>/*,elwpkh(${ELIP150_XPUB}/<0;1>/*))`,
      'liquid',
    );
    const vectors = [
      [
        0,
        0,
        'lq1qqtqxqarr6apvtp2duyj3rf2ukv3rh2fg0gfsefpcmsuv4q3cfkne265es462u0wesu26mzqy0j0zfh0xpx42g40ac82gt4c8n',
        'ex1qd2vc2a9w8hvcw9dd3qz8e83ymhnqn24y9zaw28',
        '02c0607463d742c5854de12511a55cb3223ba9287a130ca438dc38ca82384da795',
      ],
      [
        0,
        1,
        'lq1qqt25rw3upx2vtkgjg8h06g6dun96pme50ld4a6zyf4yr93670gs5mn8jwn0xu32wng0rnpx62s5rkj5l7ypeclpq3mgqvec5v',
        'ex1qene8fhnwg48f583esnd9g2pmf20lzquu5l4mwd',
        '02d541ba3c0994c5d91241eefd234de4cba0ef347fdb5ee8444d4832c75e7a214d',
      ],
      [
        0,
        2,
        'lq1qqdeu5hgzcqeffumjd44lv9dyunqr53rn4kmv55nkct4tm9rf8p9ae7uujva3feu29a280pydaqjw2vfjar6c69w7m4q5sulje',
        'ex1qlwwfxwc5u79z74rhsjx7sf89xyew3avdjsgk9k',
        '0373ca5d02c03294f3726d6bf615a4e4c03a4473adb6ca5276c2eabd9469384bdc',
      ],
      [
        1,
        0,
        'lq1qqgdgget4awxlu7v8wf6yuavp5wl74m6vsn8hrfjzlnt4vk9cn0j4judnysrz2f6crt0z5v3ynl7wu075flfpz4njwftd7d4kg',
        'ex1qwxejgp39yavp4h32xgjfll8w8l2yl5s39s909k',
        '021a846575eb8dfe798772744e7581a3bfeaef4c84cf71a642fcd75658b89be559',
      ],
      [
        1,
        1,
        'lq1qqvm8ckk34r7xr6q8up4ddwfdgzzxjfjcjs84j2fhhtnt8uwapey6jrpl4llnhssy9y2z4ksv5r2szxet670z7fnsg6hhucetm',
        'ex1qpsl6llemcgzzj9p2mgx2p4gprv4a0830ztqzxg',
        '03367c5ad1a8fc61e807e06ad6b92d4084692658940f592937bae6b3f1dd0e49a9',
      ],
      [
        1,
        2,
        'lq1qqgh4c3kljhyx983msy8ksud9wm8lccjwp4e5mghvlat3cc8dr7l05w85jh4w42dmmfl68d50v52qkxs52v5fj5pj7fk493xrx',
        'ex1q8r6ft6h24xaa5lark68k29qtrg29x2yemffvq7',
        '022f5c46df95c8629e3b810f6871a576cffc624e0d734da2ecff571c60ed1fbefa',
      ],
    ] as const;
    for (const [branch, index, address, unconfidentialAddress, blindingPublicKey] of vectors) {
      const derived = deriveScript(ranged, branch, index);
      expect(derived).toMatchObject({ address, unconfidentialAddress });
      expect(
        bytesToHex(publicOf(blindingKeyFor(ranged, derived.scriptPubKey, { branch, index }))),
      ).toBe(blindingPublicKey);
    }
  });
});
