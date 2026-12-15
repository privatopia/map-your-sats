import { describe, expect, it, vi } from 'vitest';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  BulkImportPrivateKeyError,
  bulkWalletStatuses,
  decideScriptType,
  detectWalletScriptTypes,
  firstReceiveAddress,
  inspectBulkWalletEntry,
  parseBip329Wallets,
  parseWalletLines,
} from './walletBulkImport';
import { containsPrivateMaterial } from './privateMaterial';
import { deriveAddresses } from './walletDerivation';
import type { Wallet } from './wallets';
import vectors from './testVectors/walletPresetVectors.json';

// Public BIP84 and SLIP132 test vectors (see walletDerivation.test.ts and docs/references.md).
const zpub =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
const xpub =
  'xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj';
const xprv =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
// Bitcoin wiki's published WIF example.
const wif = '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ';
// The same key compressed, and as raw hex.
const compressedWif = 'KwdMAjGmerYanjeui5SHS7JkmpZvVipYvB2LJGU1ZxJwYvP98617';
const rawKey = '0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d';
// The public BIP39 test vector for an all-zero seed.
const seed =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const master =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
const base58 = base58check(sha256);
function reversion(key: string, version: number): string {
  const bytes = base58.decode(key);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(0, version);
  return base58.encode(bytes);
}
const wallet = (name: string, key: string, scriptType: Wallet['scriptType']): Wallet => ({
  id: crypto.randomUUID(),
  name,
  key,
  scriptType,
  color: '#f7931a',
  addresses: [],
});

describe('wallet list parsing', () => {
  it('accepts |, tab and ; separators with surrounding whitespace', () => {
    const entries = parseWalletLines(
      [`  Savings |  ${zpub}  `, `Spending\t${xpub}\ttaproot`, `Old;${xpub};LEGACY`].join('\n'),
    );
    expect(entries).toEqual([
      { line: 1, name: 'Savings', key: zpub },
      { line: 2, name: 'Spending', key: xpub, scriptType: 'p2tr' },
      { line: 3, name: 'Old', key: xpub, scriptType: 'p2pkh' },
    ]);
  });

  it('skips comments and empty lines, keeping physical line numbers', () => {
    const entries = parseWalletLines(
      ['# my wallets', '', '   ', `A | ${zpub} | p2wpkh`, '  # indented', `B|${xpub}|nested`].join(
        '\r\n',
      ),
    );
    expect(entries.map((entry) => [entry.line, entry.name, entry.scriptType])).toEqual([
      [4, 'A', 'p2wpkh'],
      [6, 'B', 'p2sh-p2wpkh'],
    ]);
  });

  it('maps every script type alias and reports unknown types and extra fields', () => {
    const types = [
      'legacy',
      'nested',
      'segwit',
      'taproot',
      'p2pkh',
      'p2sh-p2wpkh',
      'p2wpkh',
      'p2tr',
    ];
    expect(
      parseWalletLines(types.map((type) => `W | ${xpub} | ${type}`).join('\n')).map(
        (entry) => entry.scriptType,
      ),
    ).toEqual(['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr', 'p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']);
    const [unknown, extra] = parseWalletLines(`W | ${xpub} | bech32\nW | ${xpub} | p2tr | x`);
    expect(unknown.error).toContain('Unknown script type');
    expect(extra.error).toContain('at most three fields');
  });

  it('rejects the whole list when any part holds private material', () => {
    const lists = [
      `Hot | ${xprv}`,
      `${xprv} | swapped`,
      `Wif;${wif}`,
      `Compressed | ${compressedWif}`,
      `Savings | ${zpub}\nDescriptor | wpkh([d34db33f/84h/0h/0h]${xprv}/0/*)`,
      `Savings | ${zpub}\n${seed} | ${xpub}`,
      `Savings | ${zpub}\n# ${seed}`,
      `Raw | ${rawKey}`,
      `Savings | ${zpub} | ${rawKey.toUpperCase()}`,
      `Savings | ${reversion(xprv, 0x04b2430c)}`,
    ];
    for (const list of lists)
      expect(() => parseWalletLines(list), list.slice(0, 40)).toThrow(BulkImportPrivateKeyError);
    expect(() => parseWalletLines(`Hot | ${xprv}`)).toThrow(
      'This text contains a private key or seed phrase. Nothing was imported or kept.',
    );
  });

  it('accepts public keys and ordinary names without false alarms', () => {
    expect(
      parseWalletLines(
        [
          `my savings wallet from the old laptop | ${zpub}`,
          `Spending | ${xpub} | taproot`,
          `# keys exported from the node on the first of march`,
        ].join('\n'),
      ),
    ).toHaveLength(2);
    expect(containsPrivateMaterial(`${zpub} ${xpub} ${master}`)).toBe(false);
    // An eleven-word run is below the shortest seed phrase.
    expect(containsPrivateMaterial(seed.split(' ').slice(1).join(' '))).toBe(false);
    // A base58 string shaped like a WIF key without a valid checksum is not one.
    expect(containsPrivateMaterial(`5${wif.slice(1, -1)}x`)).toBe(false);
  });
});

describe('BIP329 wallet records', () => {
  it('takes xpub records, labels and descriptor origins; skips everything else', () => {
    const { entries, ignored } = parseBip329Wallets(
      [
        JSON.stringify({ type: 'xpub', ref: zpub, label: ' Savings ' }),
        JSON.stringify({ type: 'tx', ref: 'a'.repeat(64), label: 'Rent' }),
        JSON.stringify({
          type: 'xpub',
          ref: xpub,
          label: 'Vault',
          origin: 'tr([d34db33f/86h/0h/0h])',
        }),
        JSON.stringify({ type: 'xpub', ref: xpub, origin: "sh(wpkh([d34db33f/49'/0'/0']))" }),
        'not json',
        '',
      ].join('\n'),
    );
    expect(ignored).toBe(2);
    expect(entries).toEqual([
      { line: 1, name: 'Savings', key: zpub, scriptType: undefined },
      { line: 3, name: 'Vault', key: xpub, scriptType: 'p2tr' },
      { line: 4, name: '', key: xpub, scriptType: 'p2sh-p2wpkh' },
    ]);
  });

  it('rejects the whole file when any record or field holds private material', () => {
    const savings = JSON.stringify({ type: 'xpub', ref: zpub, label: 'Savings' });
    const rows = [
      { type: 'xpub', ref: xprv, label: 'Hot' },
      { type: 'xpub', ref: `wpkh([d34db33f/84h/0h/0h]${xprv}/0/*)` },
      { type: 'xpub', ref: zpub, label: seed },
      { type: 'tx', ref: 'a'.repeat(64), label: `backup ${wif}` },
      { type: 'xpub', ref: zpub, origin: rawKey },
      { type: 'tx', ref: 'a'.repeat(64), label: 'Rent', note: { key: rawKey } },
      { type: 'key', ref: rawKey },
    ];
    for (const row of rows)
      expect(() => parseBip329Wallets(`${savings}\n${JSON.stringify(row)}`)).toThrow(
        'This file contains a private key or seed phrase. Nothing was imported or kept.',
      );
    expect(() => parseBip329Wallets(`${savings}\nnot json ${rawKey}`)).toThrow(
      BulkImportPrivateKeyError,
    );
  });
});

describe('bulk wallet validation', () => {
  it('constrains SLIP132 encodings and rejects master or mismatched keys', () => {
    expect(inspectBulkWalletEntry({ line: 1, name: 'A', key: zpub }, 'mainnet')).toMatchObject({
      fixedType: 'p2wpkh',
      scriptType: 'p2wpkh',
    });
    expect(
      inspectBulkWalletEntry({ line: 1, name: 'A', key: zpub, scriptType: 'p2tr' }, 'mainnet')
        .error,
    ).toBe('zpub requires p2wpkh.');
    expect(inspectBulkWalletEntry({ line: 1, name: 'A', key: master }, 'mainnet').error).toContain(
      'master public key',
    );
    expect(inspectBulkWalletEntry({ line: 1, name: 'A', key: zpub }, 'testnet4').error).toContain(
      'belongs to mainnet',
    );
    const plain = inspectBulkWalletEntry({ line: 1, name: 'A', key: xpub }, 'mainnet');
    expect(plain.fixedType).toBeUndefined();
    expect(plain.scriptType).toBeUndefined();
  });

  it('detects duplicates against the workspace (any encoding) and earlier rows', () => {
    const asXpub = reversion(zpub, 0x0488b21e);
    const rows = [
      { line: 1, name: 'Again', key: asXpub, scriptType: 'p2wpkh' as const },
      { line: 2, name: 'Other type', key: asXpub, scriptType: 'p2tr' as const },
      { line: 3, name: 'Copy', key: asXpub, scriptType: 'p2tr' as const },
      { line: 4, name: 'Undecided', key: xpub },
      { line: 5, name: ' ', key: xpub, scriptType: 'p2pkh' as const },
    ].map((entry) => inspectBulkWalletEntry(entry, 'mainnet'));
    expect(bulkWalletStatuses(rows, [wallet('Savings', zpub, 'p2wpkh')], 'mainnet')).toEqual([
      { kind: 'duplicate', existing: 'Savings' },
      { kind: 'ready' },
      { kind: 'duplicate', earlier: 'Other type' },
      { kind: 'needs-type' },
      { kind: 'invalid', message: 'Enter a wallet name.' },
    ]);
  });
});

describe('LND hybrid rows', () => {
  const ypub = reversion(xpub, 0x049d7cb2);
  it('parses the hybrid type and keeps ypub encodings compatible with it', () => {
    const [entry] = parseWalletLines(`Umbrel | ${ypub} | hybrid`);
    expect(entry).toMatchObject({ scriptType: 'p2sh-p2wpkh', changeScriptType: 'p2wpkh' });
    const candidate = inspectBulkWalletEntry(entry, 'mainnet');
    expect(candidate.error).toBeUndefined();
    expect(candidate.fixedType).toBe('p2sh-p2wpkh');
    expect(
      inspectBulkWalletEntry(parseWalletLines(`Z | ${zpub} | hybrid`)[0], 'mainnet').error,
    ).toBe('zpub requires p2wpkh.');
  });

  it('distinguishes a hybrid wallet from a plain nested wallet on the same key', () => {
    const nested = wallet('Nested', ypub, 'p2sh-p2wpkh');
    const rows = parseWalletLines(
      [
        `Hybrid | ${ypub} | hybrid`,
        `Plain | ${ypub} | nested`,
        `Again | ${ypub} | lnd-hybrid`,
      ].join('\n'),
    ).map((entry) => inspectBulkWalletEntry(entry, 'mainnet'));
    expect(bulkWalletStatuses(rows, [nested], 'mainnet')).toEqual([
      { kind: 'ready' },
      { kind: 'duplicate', existing: 'Nested' },
      { kind: 'duplicate', earlier: 'Hybrid' },
    ]);
  });
});

describe('script type detection', () => {
  const active = (type: Wallet['scriptType']) =>
    new Set(deriveAddresses(xpub, 'mainnet', type, 1, 0, 1).map((item) => item.scripthash));

  it('reports types whose first receive or change addresses have history, within 12 lookups', async () => {
    const used = new Set([...active('p2tr'), ...active('p2pkh')]);
    const lookup = vi.fn(async (_network: string, hash: string) =>
      used.has(hash) ? [{ tx_hash: 'a'.repeat(64), height: 1 }] : [],
    );
    await expect(detectWalletScriptTypes(xpub, 'mainnet', { lookup })).resolves.toEqual([
      'p2tr',
      'p2pkh',
    ]);
    expect(lookup).toHaveBeenCalledTimes(12);
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    const lookup = vi.fn(async () => {
      controller.abort();
      return [];
    });
    await expect(
      detectWalletScriptTypes(xpub, 'mainnet', { lookup, signal: controller.signal }),
    ).rejects.toThrow();
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('decides between a single, several or no active type', () => {
    expect(decideScriptType(['p2wpkh'])).toEqual({ kind: 'detected', scriptType: 'p2wpkh' });
    expect(decideScriptType(['p2wpkh', 'p2tr'])).toEqual({
      kind: 'ambiguous',
      candidates: ['p2wpkh', 'p2tr'],
    });
    expect(decideScriptType([])).toEqual({ kind: 'no-activity' });
  });
});

describe('descriptor lines', () => {
  // Synthetic keys from BIP32 test vector 1, addresses from embit (testVectors/).
  const vector = (name: string) => vectors.cases.find((item) => item.name === name)!;
  const electrum = vector('electrum-standard');
  const bisq = vector('bisq-segwit');

  it('keeps <0;1> whole when ; separates the fields', () => {
    const plain = electrum.descriptor.split('#')[0];
    const entries = parseWalletLines(
      [`Electrum;${electrum.descriptor}`, `Bisq | ${bisq.descriptor} | segwit`, plain].join('\n'),
    );
    expect(entries).toEqual([
      { line: 1, name: 'Electrum', key: electrum.descriptor },
      { line: 2, name: 'Bisq', key: bisq.descriptor, scriptType: 'p2wpkh' },
      { line: 3, name: '', key: plain },
    ]);
  });

  it('takes key, script type, origin and marker from the descriptor, also for a master key', () => {
    const candidate = inspectBulkWalletEntry(
      { line: 1, name: 'Electrum', key: electrum.descriptor },
      'mainnet',
    );
    expect(candidate).toMatchObject({
      key: electrum.key,
      origin: { fingerprint: vectors.fingerprint, path: '' },
      nonStandardKey: true,
      fromDescriptor: true,
      scriptType: 'p2pkh',
      fixedType: 'p2pkh',
    });
    const account = inspectBulkWalletEntry(
      { line: 1, name: 'Bisq', key: bisq.descriptor },
      'mainnet',
    );
    expect(account.origin).toEqual({ fingerprint: vectors.fingerprint, path: "44'/0'/1'" });
    expect(account.nonStandardKey).toBeUndefined();
    expect(candidate.error).toBeUndefined();
    expect(firstReceiveAddress(candidate.key, 'mainnet', 'p2pkh', candidate.nonStandardKey)).toBe(
      electrum.receive[0],
    );
    expect(firstReceiveAddress(candidate.key, 'mainnet', 'p2pkh')).toBeUndefined();
    expect(bulkWalletStatuses([candidate], [], 'mainnet')).toEqual([{ kind: 'ready' }]);
    // A plain master key still needs a descriptor in a list.
    expect(
      inspectBulkWalletEntry({ line: 2, name: 'Root', key: electrum.key }, 'mainnet').error,
    ).toContain('master public key');
  });

  it('reports a conflicting type field and refuses unsupported descriptors without echoing them', () => {
    expect(
      inspectBulkWalletEntry(
        { line: 1, name: 'Bisq', key: bisq.descriptor, scriptType: 'p2tr' },
        'mainnet',
      ).error,
    ).toBe('The descriptor sets its own script type.');
    const multisig = inspectBulkWalletEntry(
      { line: 1, name: 'Vault', key: `wsh(sortedmulti(1,${xpub}/<0;1>/*))` },
      'mainnet',
    );
    expect(multisig.error).toBe('Add a multisig descriptor in the Multisig tab.');
    expect(multisig.key).toBe('');
  });

  it('finds a descriptor wallet already in the workspace under its plain key', () => {
    const candidate = inspectBulkWalletEntry(
      { line: 1, name: 'Bisq again', key: bisq.descriptor },
      'mainnet',
    );
    expect(
      bulkWalletStatuses([candidate], [wallet('Bisq', bisq.key, 'p2wpkh')], 'mainnet'),
    ).toEqual([{ kind: 'duplicate', existing: 'Bisq' }]);
  });
});
