import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ElementsDecodeError,
  decodeElementsTransaction,
  explicitAssetId,
  explicitValue,
} from './elementsTransaction';

/*
 * Public test transactions (see docs/references.md):
 * - lwk-testnet-56f3dd52: Liquid testnet transaction from Blockstream LWK's
 *   lwk_wasm/test_data/update_with_mnemonic (MIT OR BSD-2-Clause).
 * - lwk-mainnet-b93dbfb3: Liquid transaction from LWK's
 *   lwk_wasm/test_data/update_test_balance_and_transactions.hex.
 * - rust-elements-pegin-d1402017: peg-in transaction from ElementsProject/rust-elements
 *   src/transaction/mod.rs, test `pegin` (CC0-1.0).
 */
const vector = (name: string) =>
  readFileSync(new URL(`./testVectors/${name}.hex`, import.meta.url), 'utf8').trim();

const TESTNET_LBTC = '144c654344aa716d6f3abcc1ca90e5641e4e2a7f633bc09fe3baf64585819a49';

describe('Elements transaction decoding', () => {
  it('computes the txid of each vector from its serialization without witness', () => {
    expect(decodeElementsTransaction(vector('lwk-testnet-56f3dd52')).txid).toBe(
      '56f3dd5212b35ccf079b2d71aeb2af61b2779df8a20f2f400a0a9f35bcffc896',
    );
    expect(decodeElementsTransaction(vector('lwk-mainnet-b93dbfb3')).txid).toBe(
      'b93dbfb3fa1929b6f82ed46c4a5d8e1c96239ca8b3d9fce00c321d7dadbdf6e0',
    );
    expect(decodeElementsTransaction(vector('rust-elements-pegin-d1402017')).txid).toBe(
      'd1402017060761d77ee516f388134660d31ce9a72e546676303ac2fc3400656f',
    );
  });

  it('reads confidential outputs as commitments and the fee output as explicit', () => {
    const transaction = decodeElementsTransaction(vector('lwk-testnet-56f3dd52'));
    expect(transaction.outputs).toHaveLength(3);
    const [own, foreign, fee] = transaction.outputs;
    for (const output of [own, foreign]) {
      expect(output.asset.kind).toBe('commitment');
      expect(output.value.kind).toBe('commitment');
      expect(output.nonce.kind).toBe('commitment');
      expect(output.rangeProof.length).toBeGreaterThan(0);
      expect(explicitValue(output.value)).toBeUndefined();
    }
    expect(Buffer.from(own.script).toString('hex')).toBe(
      '0014b15328f92ac08a8ec8a231c2a62d3bff1dc4add6',
    );
    expect(fee.script).toHaveLength(0);
    expect(explicitAssetId(fee.asset)).toBe(TESTNET_LBTC);
    expect(explicitValue(fee.value)).toBe(35n);
  });

  it('reads the peg-in flag, the claimed Bitcoin outpoint and the peg-in witness', () => {
    const transaction = decodeElementsTransaction(vector('rust-elements-pegin-d1402017'));
    expect(transaction.inputs).toEqual([
      {
        txid: 'c9d88eb5130365deed045eab11cfd3eea5ba32ad45fa2e156ae6ead5f1fce93f',
        vout: 0,
        coinbase: false,
        issuance: false,
        pegin: {
          txid: 'c9d88eb5130365deed045eab11cfd3eea5ba32ad45fa2e156ae6ead5f1fce93f',
          vout: 0,
          witness: {
            value: 100_000_000n,
            asset: '630ed6f9b176af03c0cd3f8aa430f9e7b4d988cf2d0b2f204322488f03b00bf8',
            // Bitcoin regtest genesis: the vector comes from Elements' regtest integration tests.
            parentGenesis: '0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206',
          },
        },
      },
    ]);
    const [payment, fee] = transaction.outputs;
    expect(explicitValue(payment.value)).toBe(99_993_740n);
    expect(explicitAssetId(payment.asset)).toBe(transaction.inputs[0].pegin?.witness?.asset);
    expect(explicitValue(fee.value)).toBe(6_260n);
  });

  it('rejects truncated, extended, malformed and oversized input as a whole', () => {
    const hex = vector('lwk-testnet-56f3dd52');
    const rejects = (input: string) =>
      expect(() => decodeElementsTransaction(input)).toThrow(ElementsDecodeError);
    rejects(hex.slice(0, -2));
    rejects(hex.slice(0, hex.length / 2));
    rejects(`${hex}00`);
    rejects(`${hex}0`);
    rejects('');
    rejects('zz');
    // Witness flag 2 does not exist.
    rejects(`${hex.slice(0, 8)}02${hex.slice(10)}`);
    // An input count far beyond the data.
    rejects(`${hex.slice(0, 10)}fe00e1f505${hex.slice(12)}`);
    rejects('00'.repeat(4_000_001));
  });
});
