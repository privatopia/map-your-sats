// Extended public key and private material cases from Kassiber's wallet descriptor test vectors
// (MIT, Copyright (c) 2026 Bitcoin Austria), compared with the addresses and refusals Kassiber
// expects. Source, commits and case names: tests/fixtures/kassiber/descriptors/SOURCE.md.
//
// Kassiber also reads output descriptors, BSMS records and Bitcoin Core descriptor JSON. Wallets
// here are an account key and a script type, so only the bare key cases are compared.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Network, ScriptType } from '../../Bitcoin';
import {
  BulkImportPrivateKeyError,
  inspectBulkWalletEntry,
  parseWalletLines,
} from './walletBulkImport';
import { deriveWalletAddresses } from './walletDerivation';
import { findPrivateMaterial } from './privateMaterial';

interface KeyCase {
  name: string;
  material: string;
  scriptType?: ScriptType;
  network?: 'main' | 'test';
  addresses?: { branch: string; index: number; address: string; path: string }[];
  error?: string;
}
const vectors = JSON.parse(
  readFileSync(
    new URL('../../../../tests/fixtures/kassiber/descriptors/previews.json', import.meta.url),
    'utf8',
  ),
) as { keys: KeyCase[]; privateMaterial: KeyCase[] };

const networkOf = (network: 'main' | 'test'): Network =>
  network === 'main' ? 'mainnet' : 'testnet4';

describe('Kassiber extended public key cases', () => {
  for (const vector of vectors.keys.filter((item) => item.addresses)) {
    it(`derives Kassiber's addresses: ${vector.name}`, () => {
      const network = networkOf(vector.network!);
      const entry = inspectBulkWalletEntry(
        { line: 1, name: '', key: vector.material, scriptType: vector.scriptType },
        network,
      );
      expect(entry.error).toBeUndefined();
      for (const address of vector.addresses!) {
        const branch = address.branch === 'change' ? 1 : 0;
        expect(address.path).toBe(`m/${branch}/${address.index}`);
        const [derived] = deriveWalletAddresses(
          { key: vector.material, scriptType: entry.scriptType! },
          network,
          branch,
          address.index,
          1,
        );
        expect(derived.address).toBe(address.address);
      }
    });
  }

  // Kassiber refuses a bare xpub or tpub without a script type. Here the entry is accepted
  // without a script type, which is then taken from the key's on-chain history or chosen by the
  // user. Neither side guesses one.
  it('does not assign a script type to a bare xpub', () => {
    const vector = vectors.keys.find((item) => item.name === 'material-xpub-ambiguous')!;
    expect(vector.error).toBeDefined();
    const entry = inspectBulkWalletEntry({ line: 1, name: '', key: vector.material }, 'mainnet');
    expect(entry.scriptType).toBeUndefined();
  });

  // Kassiber reports the bad-checksum key as an ambiguous bare xpub, since it checks the script
  // type first; both refuse it.
  for (const name of ['material-invalid-base58', 'material-bad-key-checksum']) {
    it(`refuses what Kassiber refuses: ${name}`, () => {
      const vector = vectors.keys.find((item) => item.name === name)!;
      expect(vector.error).toBeDefined();
      for (const network of ['mainnet', 'testnet4'] as const)
        expect(
          inspectBulkWalletEntry(
            { line: 1, name: '', key: vector.material, scriptType: 'p2wpkh' },
            network,
          ).error,
        ).toBeDefined();
    });
  }

  for (const vector of vectors.privateMaterial) {
    it(`refuses private material Kassiber refuses: ${vector.name}`, () => {
      expect(vector.error).toBe('Spending-private wallet material is not accepted');
      expect(findPrivateMaterial(vector.material)).toBeDefined();
      expect(() => parseWalletLines(vector.material)).toThrow(BulkImportPrivateKeyError);
    });
  }
});
