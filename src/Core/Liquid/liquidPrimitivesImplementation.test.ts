import { readFileSync } from 'node:fs';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { LBTC_ASSET_ID } from './assets';
import { decodeElementsTransaction } from './elementsTransaction';
import { loadLiquidPrimitives } from './liquidPrimitivesImplementation';
import {
  LiquidPrimitiveError,
  type LiquidBlindingKey,
  type LiquidDecodedOutput,
  type LiquidPrimitives,
} from './primitives';

/*
 * Public vectors (see docs/references.md and ctDescriptor.test.ts): Blockstream LWK's testnet
 * wallet and transaction 56f3dd52 (its output 0 pays that wallet 100000 tL-BTC, output 1 pays
 * someone else), LWK's mainnet elsh(wpkh) wallet and transaction b93dbfb3 (output 0 pays it
 * 5000 L-BTC), and the rust-elements peg-in transaction d1402017.
 */
const vector = (name: string) =>
  readFileSync(new URL(`./testVectors/${name}.hex`, import.meta.url), 'utf8').trim();

const TESTNET =
  "ct(slip77(b1ec7bea2eb2bb601a30988faaf573b6c6ff1675230448a368410260f0d164c4),elwpkh([5abf90c6/84'/1'/0']tpubDCizYVR8XSRjeBEhzmb1jY66pZrrR5y1jXtibzLv57y4HdqBPDzfEsDKA7cfaKJLqrU4g9Ps1ayWhTekCnde9bYENsFFugYHR7Ded9GEfEh/<0;1>/*))#0eyzu7yr";
const MAINNET =
  "ct(slip77(0371e66dde8ab9f3cb19d2c20c8fa2d7bd1ddc73454e6b7ef15f0c5f624d4a86),elsh(wpkh([75ea4a43/49'/1776'/0']xpub6D3Y5EKNsmegjE7azkF2foAYFivHrV5u7tcnN2TXELxv1djNtabCHtp3jMvxqEhTU737mYSUqHD1sA5MdZXQ8DWJLNft1gwtpzXZDsRnrZd/<0;1>/*)))#efvhq75f";
const BITCOIN_MAINNET_GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
const REGTEST_GENESIS = '0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206';
const REGTEST_ASSET = '630ed6f9b176af03c0cd3f8aa430f9e7b4d988cf2d0b2f204322488f03b00bf8';

const internal = (displayHex: string) => bytesToHex(hexToBytes(displayHex).reverse());

let primitives: LiquidPrimitives;
beforeAll(async () => {
  primitives = await loadLiquidPrimitives();
});

const failure = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(LiquidPrimitiveError);
    return (error as LiquidPrimitiveError).code;
  }
  return undefined;
};

describe('loading', () => {
  it('loads the library once and reuses it', async () => {
    expect(await loadLiquidPrimitives()).toBe(primitives);
  });
});

describe('unblinding', () => {
  it('opens the wallet’s own output with its SLIP-77 key, as LWK does', () => {
    const descriptor = primitives.parseCtDescriptor(TESTNET, 'liquidtestnet');
    const transaction = primitives.decodeTransaction(
      vector('lwk-testnet-56f3dd52'),
      'liquidtestnet',
    );
    expect(transaction.txid).toBe(
      '56f3dd5212b35ccf079b2d71aeb2af61b2779df8a20f2f400a0a9f35bcffc896',
    );
    const [own, foreign, fee] = transaction.outputs;
    expect(own).toMatchObject({ index: 0, fee: false, confidential: true });
    expect(own.asset).toBeUndefined();
    expect(own.amount).toBeUndefined();
    expect(own.scriptPubKey).toBe(primitives.deriveScript(descriptor, 0, 0).scriptPubKey);
    const key = primitives.blindingKeyFor(descriptor, own.scriptPubKey);
    expect(primitives.unblindOutput(own, key)).toEqual({
      asset: LBTC_ASSET_ID.liquidtestnet,
      amount: 100_000n,
    });
    // The fee output is explicit and needs no key.
    expect(fee).toMatchObject({ fee: true, confidential: false, scriptPubKey: '' });
    expect(primitives.unblindOutput(fee, key)).toEqual({
      asset: LBTC_ASSET_ID.liquidtestnet,
      amount: 35n,
    });
    // Someone else's output fails with this wallet's key for it, never reads as zero.
    const foreignKey = primitives.blindingKeyFor(descriptor, foreign.scriptPubKey);
    expect(failure(() => primitives.unblindOutput(foreign, foreignKey))).toBe('unblind-failed');
    expect(failure(() => primitives.unblindOutput(foreign, key))).toBe('unblind-failed');
  });

  it('fails with a wrong key and never returns a value', () => {
    const transaction = primitives.decodeTransaction(
      vector('lwk-testnet-56f3dd52'),
      'liquidtestnet',
    );
    const own = transaction.outputs[0];
    const otherWallet = primitives.parseCtDescriptor(
      TESTNET.replace('b1ec7bea', 'a1ec7bea').replace(/#.*$/, ''),
      'liquidtestnet',
    );
    const wrongKeys = [
      primitives.blindingKeyFor(otherWallet, own.scriptPubKey),
      '11'.repeat(32) as LiquidBlindingKey,
      '00'.repeat(32) as LiquidBlindingKey,
      'ff'.repeat(32) as LiquidBlindingKey,
      'not a key' as LiquidBlindingKey,
    ];
    for (const key of wrongKeys)
      expect(failure(() => primitives.unblindOutput(own, key))).toBe('unblind-failed');
  });

  it('opens the elsh(wpkh) mainnet output LWK reports as 5000 L-BTC', () => {
    const descriptor = primitives.parseCtDescriptor(MAINNET, 'liquid');
    const transaction = primitives.decodeTransaction(vector('lwk-mainnet-b93dbfb3'), 'liquid');
    const own = transaction.outputs[0];
    expect(own.scriptPubKey).toBe(primitives.deriveScript(descriptor, 0, 0).scriptPubKey);
    expect(
      primitives.unblindOutput(own, primitives.blindingKeyFor(descriptor, own.scriptPubKey)),
    ).toEqual({ asset: LBTC_ASSET_ID.liquid, amount: 5000n });
  });

  it('rejects commitments it did not decode and a tampered range proof', () => {
    const descriptor = primitives.parseCtDescriptor(TESTNET, 'liquidtestnet');
    const hex = vector('lwk-testnet-56f3dd52');
    const own = primitives.decodeTransaction(hex, 'liquidtestnet').outputs[0];
    const key = primitives.blindingKeyFor(descriptor, own.scriptPubKey);
    const forged: LiquidDecodedOutput = { ...own, commitments: { ...(own.commitments as object) } };
    expect(failure(() => primitives.unblindOutput(forged, key))).toBe('unblind-failed');
    const missing: LiquidDecodedOutput = { ...own, commitments: undefined };
    expect(failure(() => primitives.unblindOutput(missing, key))).toBe('unblind-failed');
    // Flip one byte in the middle of output 0's range proof; the witness is not in the txid.
    const proof = bytesToHex(decodeElementsTransaction(hex).outputs[0].rangeProof);
    const at = hex.indexOf(proof) + 2 * Math.floor(proof.length / 4);
    expect(hex.indexOf(proof)).toBeGreaterThan(0);
    const flipped = (parseInt(hex.slice(at, at + 2), 16) ^ 0x01).toString(16).padStart(2, '0');
    const tampered = `${hex.slice(0, at)}${flipped}${hex.slice(at + 2)}`;
    const decoded = primitives.decodeTransaction(tampered, 'liquidtestnet');
    expect(decoded.txid).toBe('56f3dd5212b35ccf079b2d71aeb2af61b2779df8a20f2f400a0a9f35bcffc896');
    let opened: unknown;
    try {
      opened = primitives.unblindOutput(decoded.outputs[0], key);
    } catch (error) {
      opened = (error as LiquidPrimitiveError).code;
    }
    // Either the proof no longer opens, or the flipped byte was one rewinding does not read.
    expect([
      'unblind-failed',
      JSON.stringify({ asset: LBTC_ASSET_ID.liquidtestnet, amount: '100000' }),
    ]).toContain(
      typeof opened === 'string'
        ? opened
        : JSON.stringify({
            ...(opened as { asset: string }),
            amount: String((opened as { amount: bigint }).amount),
          }),
    );
  });

  it('keeps commitments and keys out of errors and serialized output', () => {
    const descriptor = primitives.parseCtDescriptor(TESTNET, 'liquidtestnet');
    const foreign = primitives.decodeTransaction(vector('lwk-testnet-56f3dd52'), 'liquidtestnet')
      .outputs[1];
    const key = primitives.blindingKeyFor(descriptor, foreign.scriptPubKey);
    expect(JSON.stringify(foreign)).not.toContain('commitments');
    expect(Object.keys(foreign.commitments as object)).toEqual([]);
    try {
      primitives.unblindOutput(foreign, key);
    } catch (error) {
      expect(String(error)).not.toContain(key);
      expect(String(error)).not.toContain(descriptor.masterBlindingKey);
    }
  });
});

describe('decoding', () => {
  it('rejects a transaction of the other Liquid network', () => {
    expect(
      failure(() => primitives.decodeTransaction(vector('lwk-testnet-56f3dd52'), 'liquid')),
    ).toBe('network-mismatch');
    expect(
      failure(() => primitives.decodeTransaction(vector('lwk-mainnet-b93dbfb3'), 'liquidtestnet')),
    ).toBe('network-mismatch');
  });

  it('rejects malformed hex as unreadable', () => {
    const hex = vector('lwk-testnet-56f3dd52');
    expect(failure(() => primitives.decodeTransaction(hex.slice(0, -4), 'liquidtestnet'))).toBe(
      'invalid-transaction',
    );
    expect(failure(() => primitives.decodeTransaction('', 'liquid'))).toBe('invalid-transaction');
  });

  it('reports the Bitcoin outpoint a Liquid peg-in claims', () => {
    // The rust-elements peg-in comes from a regtest chain. Moved to Liquid's parameters (policy
    // asset and parent genesis; neither is part of the outpoint) it reads as a Liquid peg-in.
    const regtest = vector('rust-elements-pegin-d1402017');
    expect(failure(() => primitives.decodeTransaction(regtest, 'liquid'))).toBe('network-mismatch');
    expect(failure(() => primitives.decodeTransaction(regtest, 'liquidtestnet'))).toBe(
      'network-mismatch',
    );
    const liquid = regtest
      .replaceAll(internal(REGTEST_ASSET), internal(LBTC_ASSET_ID.liquid))
      .replace(internal(REGTEST_GENESIS), internal(BITCOIN_MAINNET_GENESIS));
    const transaction = primitives.decodeTransaction(liquid, 'liquid');
    expect(transaction.inputs).toEqual([
      {
        txid: 'c9d88eb5130365deed045eab11cfd3eea5ba32ad45fa2e156ae6ead5f1fce93f',
        vout: 0,
        pegin: {
          txid: 'c9d88eb5130365deed045eab11cfd3eea5ba32ad45fa2e156ae6ead5f1fce93f',
          vout: 0,
        },
      },
    ]);
    expect(
      transaction.outputs.map(({ fee, asset, amount, confidential }) => ({
        fee,
        asset,
        amount,
        confidential,
      })),
    ).toEqual([
      { fee: false, asset: LBTC_ASSET_ID.liquid, amount: 99_993_740n, confidential: false },
      { fee: true, asset: LBTC_ASSET_ID.liquid, amount: 6_260n, confidential: false },
    ]);
    // A Liquid testnet transaction cannot claim a Bitcoin mainnet peg-in.
    const testnet = liquid.replaceAll(
      internal(LBTC_ASSET_ID.liquid),
      internal(LBTC_ASSET_ID.liquidtestnet),
    );
    expect(failure(() => primitives.decodeTransaction(testnet, 'liquidtestnet'))).toBe(
      'network-mismatch',
    );
  });
});
