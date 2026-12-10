import { describe, expect, it } from 'vitest';
import { scriptHashHex } from '../Bitcoin/scripts';
import { LBTC_ASSET_ID } from './assets';
import {
  createFakeLiquidPrimitives,
  encodeFakeLiquidTransaction,
  fakeCtDescriptorText,
  fakeLiquidTxid,
} from './fakeLiquidPrimitives';
import { LiquidPrimitiveError } from './primitives';

const TPUB =
  'tpubD6NzVbkrYhZ4XgiXtGrdW5XDAPFCL9h7we1vwNCpn8tGbBcgfVYjXyhWo4E1xkh56hjod1RhGjxbaTLV3X4FyWuejifB9jusQ46QzG87VKp';
const primitives = createFakeLiquidPrimitives();
const descriptor = primitives.parseCtDescriptor(fakeCtDescriptorText(TPUB), 'liquidtestnet');
const LBTC = LBTC_ASSET_ID.liquidtestnet;

describe('fake Liquid primitives', () => {
  it('derives the same scripts on every call, distinct per branch and index', () => {
    const first = primitives.deriveScript(descriptor, 0, 0);
    expect(primitives.deriveScript(descriptor, 0, 0)).toEqual(first);
    expect(first.scriptPubKey).toMatch(/^0014[0-9a-f]{40}$/);
    expect(first.scripthash).toBe(scriptHashHex(first.scriptPubKey));
    expect(first.address).toMatch(/^tlq1/);
    const scripts = new Set(
      [0, 1].flatMap((branch) =>
        [0, 1, 2].map(
          (index) => primitives.deriveScript(descriptor, branch as 0 | 1, index).scriptPubKey,
        ),
      ),
    );
    expect(scripts.size).toBe(6);
    const nested = primitives.parseCtDescriptor(
      fakeCtDescriptorText(TPUB, undefined, 'elsh-wpkh'),
      'liquidtestnet',
    );
    expect(primitives.deriveScript(nested, 1, 5).scriptPubKey).toMatch(/^a914[0-9a-f]{40}87$/);
    expect(() => primitives.deriveScript(descriptor, 0, -1)).toThrow(LiquidPrimitiveError);
    expect(() => primitives.deriveScript(descriptor, 0, 0x80000000)).toThrow(LiquidPrimitiveError);
  });

  it('unblinds an own output, keeps a foreign one closed and never reports a zero', () => {
    const own = primitives.deriveScript(descriptor, 0, 0).scriptPubKey;
    const key = primitives.blindingKeyFor(descriptor, own);
    const other = primitives.blindingKeyFor(
      descriptor,
      primitives.deriveScript(descriptor, 1, 0).scriptPubKey,
    );
    expect(key).not.toBe(other);
    const hex = encodeFakeLiquidTransaction({
      network: 'liquidtestnet',
      inputs: [{ txid: '1'.repeat(64), vout: 0 }],
      outputs: [
        { kind: 'blinded', scriptPubKey: own, asset: LBTC, amount: 50_000n, blindedTo: key },
        { kind: 'blinded', scriptPubKey: '0014' + 'ee'.repeat(20), asset: LBTC, amount: 20_000 },
        { kind: 'fee', asset: LBTC, amount: 30 },
      ],
    });
    const decoded = primitives.decodeTransaction(hex, 'liquidtestnet');
    expect(decoded.txid).toBe(fakeLiquidTxid(hex));
    expect(decoded.outputs.map((output) => output.confidential)).toEqual([true, true, false]);
    expect(decoded.outputs[0].asset).toBeUndefined();
    expect(primitives.unblindOutput(decoded.outputs[0], key)).toEqual({
      asset: LBTC,
      amount: 50_000n,
    });
    for (const [output, wrong] of [
      [decoded.outputs[0], other],
      [decoded.outputs[1], key],
    ] as const) {
      let failure: unknown;
      try {
        primitives.unblindOutput(output, wrong);
      } catch (error) {
        failure = error;
      }
      expect(failure).toMatchObject({ code: 'unblind-failed' });
      expect((failure as Error).message).not.toContain(wrong);
    }
    expect(primitives.unblindOutput(decoded.outputs[2], key)).toEqual({ asset: LBTC, amount: 30n });
  });

  it('rejects other data and transactions of the other network', () => {
    const hex = encodeFakeLiquidTransaction({
      network: 'liquid',
      inputs: [{ txid: '1'.repeat(64), vout: 0, pegin: { txid: '2'.repeat(64), vout: 1 } }],
      outputs: [{ kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 30 }],
    });
    expect(primitives.decodeTransaction(hex, 'liquid').inputs[0].pegin).toEqual({
      txid: '2'.repeat(64),
      vout: 1,
    });
    expect(() => primitives.decodeTransaction(hex, 'liquidtestnet')).toThrow(
      expect.objectContaining({ code: 'network-mismatch' }),
    );
    expect(() => primitives.decodeTransaction('00ff', 'liquid')).toThrow(
      expect.objectContaining({ code: 'invalid-transaction' }),
    );
  });
});
