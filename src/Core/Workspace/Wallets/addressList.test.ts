// Addresses from BIP-173 (BSD-2-Clause) and the multisig samples in tests/fixtures/multisig/.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { addressToScriptHash } from '../../Bitcoin/index';
import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import {
  AddressListError,
  mergeAddressLists,
  parseAddressList,
  type AddressListErrorCode,
} from './addressList';
import { MAX_ADDRESS_SET_ADDRESSES } from './wallets';

const SAMPLE = readFileSync(
  new URL('../../../../tests/fixtures/multisig/address-list-sample.txt', import.meta.url),
  'utf8',
);
const [A, B, C] = SAMPLE.split('\n').filter((line) => line && !line.startsWith('#'));
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const XPUB =
  'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz';

function codeOf(run: () => unknown): AddressListErrorCode | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof AddressListError) return error.code;
    throw error;
  }
  return undefined;
}

describe('address-list wallets', () => {
  it('reads one address per line with comments', () => {
    const parsed = parseAddressList(SAMPLE, 'mainnet');
    expect(parsed.format).toBe('plain');
    expect(parsed.addresses).toEqual(
      [A, B, C].map((address) => ({
        address,
        scripthash: addressToScriptHash(address, 'mainnet'),
      })),
    );
    expect(parsed.rejected).toEqual([]);
  });

  it('splits on whitespace, commas and semicolons and counts duplicates once', () => {
    const parsed = parseAddressList(`${A}, ${B}; ${A}\n\t${C} # note\n${B}`, 'mainnet');
    expect(parsed.addresses.map((entry) => entry.address)).toEqual([A, B, C]);
    expect(parsed.duplicates).toBe(2);
  });

  it('reads addr() descriptors, checking a checksum when present', () => {
    const good = `addr(${A})#${descriptorChecksum(`addr(${A})`)}`;
    const bad = `addr(${B})#qqqqqqqq`;
    const parsed = parseAddressList(`${good}\naddr(${C})\n${bad}`, 'mainnet');
    expect(parsed.format).toBe('descriptors');
    expect(parsed.addresses.map((entry) => entry.address)).toEqual([A, C]);
    expect(parsed.rejected).toEqual([{ line: 3, reason: 'checksum' }]);
  });

  it('reads Bitcoin Core descriptor JSON', () => {
    const json = JSON.stringify({
      descriptors: [
        { desc: `addr(${A})#${descriptorChecksum(`addr(${A})`)}`, timestamp: 'now' },
        { desc: `addr(${P2WPKH})` },
      ],
    });
    expect(parseAddressList(json, 'mainnet').addresses.map((entry) => entry.address)).toEqual([
      A,
      P2WPKH,
    ]);
  });

  it('reads the Sparrow and Specter address exports by their address column', () => {
    const sparrow = [
      'Index,Payment Address,Derivation,Label',
      `0,${A},m/48'/0'/0'/2'/0/0,"Rent, March"`,
      `1,${B},m/48'/0'/0'/2'/0/1,`,
    ].join('\r\n');
    const parsedSparrow = parseAddressList(sparrow, 'mainnet');
    expect(parsedSparrow.format).toBe('sparrow-csv');
    expect(parsedSparrow.addresses.map((entry) => entry.address)).toEqual([A, B]);
    expect(parsedSparrow.hadLabels).toBe(true);
    const specter = [
      'Index,Address,Type,Label,Used,UTXO,Amount (BTC)',
      `0,${C},receive,,Yes,1,0.001`,
      `1,${TESTNET},change,,No,0,0`,
    ].join('\n');
    const parsedSpecter = parseAddressList(specter, 'mainnet');
    expect(parsedSpecter.format).toBe('specter-csv');
    expect(parsedSpecter.addresses.map((entry) => entry.address)).toEqual([C]);
    expect(parsedSpecter.rejected).toEqual([{ line: 3, reason: 'other-network' }]);
  });

  it('saves bech32 in lowercase and rejects mixed case, keys, other descriptors and junk', () => {
    const parsed = parseAddressList(
      [
        A.toUpperCase(),
        `${P2WPKH.slice(0, 10)}${P2WPKH.slice(10).toUpperCase()}`,
        XPUB,
        `wpkh(${XPUB}/0/*)`,
        'hello',
      ].join('\n'),
      'mainnet',
    );
    expect(parsed.addresses.map((entry) => entry.address)).toEqual([A]);
    expect(parsed.rejected).toEqual([
      { line: 2, reason: 'invalid' },
      { line: 3, reason: 'extended-key' },
      { line: 4, reason: 'descriptor' },
      { line: 5, reason: 'invalid' },
    ]);
  });

  it('rejects addresses already in an address-list wallet', () => {
    const known = new Set([addressToScriptHash(B, 'mainnet')]);
    const parsed = parseAddressList(`${A}\n${B}`, 'mainnet', { known });
    expect(parsed.addresses.map((entry) => entry.address)).toEqual([A]);
    expect(parsed.rejected).toEqual([{ line: 2, reason: 'known' }]);
  });

  it('works on testnet4 and reports mainnet addresses there', () => {
    const parsed = parseAddressList(`${TESTNET}\n${A}`, 'testnet4');
    expect(parsed.addresses.map((entry) => entry.address)).toEqual([TESTNET]);
    expect(parsed.rejected).toEqual([{ line: 2, reason: 'other-network' }]);
  });

  it('holds the address budget', () => {
    expect(codeOf(() => parseAddressList(`${A}\n${B}\n${C}`, 'mainnet', { capacity: 2 }))).toBe(
      'too-many',
    );
    const many = Array.from({ length: MAX_ADDRESS_SET_ADDRESSES }, (_, index) => ({
      address: `a${index}`,
      scripthash: index.toString(16).padStart(64, '0'),
    }));
    expect(() =>
      mergeAddressLists(many, [{ address: A, scripthash: addressToScriptHash(A, 'mainnet') }]),
    ).toThrow(AddressListError);
    expect(mergeAddressLists(many.slice(0, 2), [many[1], many[2]])).toEqual({
      addresses: many.slice(0, 3),
      added: 1,
    });
  });

  it('refuses empty input, input without addresses and private material', () => {
    expect(codeOf(() => parseAddressList(' \n', 'mainnet'))).toBe('empty');
    expect(codeOf(() => parseAddressList('# only a comment\nfoo', 'mainnet'))).toBe('no-addresses');
    const wif = base58check(sha256).encode(
      Uint8Array.from([0x80, ...new Uint8Array(32).fill(7), 1]),
    );
    expect(codeOf(() => parseAddressList(`${A}\n${wif}`, 'mainnet'))).toBe('wif');
    let message = '';
    try {
      parseAddressList(`${A}\n${wif}`, 'mainnet');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toContain(wif.slice(2, 12));
  });
});
