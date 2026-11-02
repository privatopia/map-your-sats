import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../../../../../Core/ChainData';
import {
  createPrevoutResolver,
  mempoolScriptType,
  normalizeTransaction,
} from './normalizeTransaction';

const id = (n: number) => n.toString(16).padStart(64, '0');
const P2WPKH = `0014${'11'.repeat(20)}`;
const P2TR = `5120${'22'.repeat(32)}`;
const P2PKH = `76a914${'33'.repeat(20)}88ac`;
const P2SH = `a914${'44'.repeat(20)}87`;
const P2WSH = `0020${'55'.repeat(32)}`;
const OP_RETURN = '6a0568656c6c6f';

const parent: Transaction = {
  txid: id(1),
  vin: [{ coinbase: '03a08601', sequence: 0xffffffff }],
  vout: [
    { n: 0, value: 0.29, scriptPubKey: { hex: P2WPKH, type: 'witness_v0_keyhash' } },
    { n: 1, value: 0.57, scriptPubKey: { hex: P2TR, type: 'witness_v1_taproot' } },
  ],
  status: { kind: 'confirmed', blockHeight: 100, blockhash: id(900), blocktime: 1_700_000_000 },
  size: 200,
  vsize: 150,
};

describe('normalizeTransaction', () => {
  it('converts BTC values to exact integer sats', () => {
    const graph = normalizeTransaction(
      {
        txid: id(2),
        vin: [
          { txid: id(1), vout: 0, prevout: { value: 0.29, scriptPubKey: { hex: P2WPKH } } },
          { txid: id(1), vout: 1, prevout: { value: 0.57, scriptPubKey: { hex: P2TR } } },
        ],
        vout: [
          { n: 0, value: 0.1, scriptPubKey: { hex: P2WPKH } },
          { n: 1, value: 0.7, scriptPubKey: { hex: P2TR } },
          { n: 2, value: 0.00000001, scriptPubKey: { hex: P2PKH } },
        ],
        vsize: 211,
      },
      { network: 'mainnet' },
    );
    // 0.29 * 1e8 and 0.57 * 1e8 are not exact in binary floating point.
    expect(graph.vin.map((input) => input.prevout?.value)).toEqual([29_000_000, 57_000_000]);
    expect(graph.vout.map((output) => output.value)).toEqual([10_000_000, 70_000_000, 1]);
    expect(graph.fee).toBe(5_999_999);
    expect(graph.feeKnown).toBe(true);
    expect(graph.weight).toBe(844);
    expect(graph.vout.every((output) => Number.isSafeInteger(output.value))).toBe(true);
  });

  it('maps Core script types to mempool names', () => {
    const type = (hex: string | undefined, reported?: string) =>
      mempoolScriptType({ value: 0, scriptPubKey: { hex, type: reported } });
    expect(type(P2WPKH, 'witness_v0_keyhash')).toBe('v0_p2wpkh');
    expect(type(P2TR, 'witness_v1_taproot')).toBe('v1_p2tr');
    expect(type(P2PKH, 'pubkeyhash')).toBe('p2pkh');
    expect(type(P2SH, 'scripthash')).toBe('p2sh');
    expect(type(P2WSH, 'witness_v0_scripthash')).toBe('v0_p2wsh');
    expect(type(OP_RETURN, 'nulldata')).toBe('op_return');
    expect(type(undefined, 'witness_v1_taproot')).toBe('v1_p2tr');
    expect(type('51', 'nonstandard')).toBe('unknown');
    expect(type(undefined, 'multisig')).toBe('unknown');
    expect(type(undefined, 'anchor')).toBe('unknown');
    // Raw bytes win over a conflicting report.
    expect(type(P2WPKH, 'pubkeyhash')).toBe('unknown');
  });

  it('maps a coinbase input and leaves the fee unknown', () => {
    const graph = normalizeTransaction(parent, { network: 'mainnet' });
    expect(graph.vin).toEqual([
      {
        txid: '0'.repeat(64),
        vout: 0xffffffff,
        prevout: null,
        scriptsig: '03a08601',
        scriptsig_asm: '',
        is_coinbase: true,
        sequence: 0xffffffff,
      },
    ]);
    expect(graph.feeKnown).toBe(false);
    expect(graph.fee).toBe(0);
    expect(graph.status).toEqual({
      confirmed: true,
      block_height: 100,
      block_hash: id(900),
      block_time: 1_700_000_000,
    });
    expect(graph.vout[0].scriptpubkey_address).toMatch(/^bc1q/);
  });

  it('uses null for an unknown previous output and does not derive a fee', () => {
    const graph = normalizeTransaction(
      {
        txid: id(3),
        vin: [
          { txid: id(1), vout: 0, prevout: { value: 0.29, scriptPubKey: { hex: P2WPKH } } },
          { txid: id(77), vout: 3 },
        ],
        vout: [{ n: 0, value: 0.3, scriptPubKey: { hex: P2WPKH } }],
        status: { kind: 'mempool', confirmations: 0 },
      },
      { network: 'mainnet', resolvePrevout: () => undefined },
    );
    expect(graph.vin[1].prevout).toBeNull();
    expect(graph.feeKnown).toBe(false);
    expect(graph.fee).toBe(0);
    expect(graph.status).toEqual({ confirmed: false });
    expect(graph.weight).toBe(0);
    expect(graph.size).toBe(0);
  });

  it('fills missing previous outputs from workspace chain data and derives the fee', () => {
    const child: Transaction = {
      txid: id(4),
      vin: [
        { txid: id(1), vout: 0 },
        { txid: id(1), vout: 1 },
      ],
      vout: [{ n: 0, value: 0.859, scriptPubKey: { hex: P2WPKH } }],
      status: { kind: 'inactive', confirmations: -1, blockhash: id(901) },
    };
    const resolvePrevout = createPrevoutResolver({
      network: 'mainnet',
      transactions: { [parent.txid]: parent, [child.txid]: child },
    });
    const graph = normalizeTransaction(child, { network: 'mainnet', resolvePrevout });
    expect(graph.vin.map((input) => input.prevout?.scriptpubkey_type)).toEqual([
      'v0_p2wpkh',
      'v1_p2tr',
    ]);
    expect(graph.fee).toBe(100_000);
    expect(graph.feeKnown).toBe(true);
    // A transaction outside the active chain is not presented as confirmed.
    expect(graph.status.confirmed).toBe(false);
  });

  it('keeps a conflicting previous output unknown instead of using a session read', () => {
    const conflicting: Transaction = {
      txid: id(5),
      vin: [{ txid: id(1), vout: 7 }],
      vout: [{ n: 0, value: 0.1, scriptPubKey: { hex: P2WPKH } }],
    };
    const resolvePrevout = createPrevoutResolver(
      {
        network: 'mainnet',
        transactions: { [parent.txid]: parent, [conflicting.txid]: conflicting },
      },
      () => ({ ...parent, vout: [{ n: 7, value: 1, scriptPubKey: { hex: P2WPKH } }] }),
    );
    expect(
      normalizeTransaction(conflicting, { network: 'mainnet', resolvePrevout }).vin[0].prevout,
    ).toBeNull();
  });
});
