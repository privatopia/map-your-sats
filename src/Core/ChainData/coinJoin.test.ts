import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import {
  detectCoinJoin,
  detectTransactionCoinJoin,
  mayBeCoinJoin,
  type CoinJoinCandidate,
  type CoinJoinInput,
  type CoinJoinOutput,
} from './coinJoin';

let counter = 0;
const fresh = () => `bc1qaddress${String(++counter).padStart(30, '0')}`;
const vin = (valueSats: number, address = fresh(), scriptType = 'p2wpkh' as const) =>
  ({ prevout: { valueSats, address, scriptType } }) satisfies CoinJoinInput;
const vout = (valueSats: number, address = fresh()): CoinJoinOutput => ({
  valueSats,
  address,
  script: `0014${address.slice(-40).padStart(40, '0')}`,
  scriptType: 'p2wpkh',
});
const times = <T>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));
const candidate = (inputs: CoinJoinInput[], outputs: CoinJoinOutput[]): CoinJoinCandidate => ({
  vin: inputs,
  vout: outputs,
});

describe('detectCoinJoin', () => {
  it('detects Whirlpool rounds of 5, 8 and 9 equal outputs at a pool denomination', () => {
    for (const count of [5, 8, 9])
      expect(
        detectCoinJoin(
          candidate(
            times(count, () => vin(1_000_000)),
            times(count, () => vout(1_000_000)),
          ),
        ),
      ).toBe('whirlpool');
    // Four outputs are not a round; a tx0 premix splitting one coin is not a mix either.
    expect(
      detectCoinJoin(
        candidate(
          times(4, () => vin(1_000_000)),
          times(4, () => vout(1_000_000)),
        ),
      ),
    ).toBeUndefined();
    expect(
      detectCoinJoin(
        candidate(
          [vin(5_200_000)],
          [...times(5, () => vout(1_000_000)), vout(50_000), vout(140_000)],
        ),
      ),
    ).toBeUndefined();
  });

  it('detects Wasabi 1.x from its mixing levels or its coordinator address', () => {
    const inputs = times(20, () => vin(40_000_000));
    expect(
      detectCoinJoin(
        candidate(inputs, [
          ...times(12, () => vout(9_564_600)),
          ...times(3, () => vout(19_127_228)),
          ...times(2, () => vout(38_254_456)),
          vout(4_321_000),
          vout(1_234_567),
        ]),
      ),
    ).toBe('wasabi1');
    expect(
      detectCoinJoin(
        candidate(
          times(15, () => vin(12_000_000)),
          [
            ...times(12, () => vout(9_981_451)),
            vout(786_843, 'bc1qs604c7jv6amk4cxqlnvuxv26hv3e48cds4m0ew'),
            vout(2_507_339),
          ],
        ),
      ),
    ).toBe('wasabi1');
  });

  it('detects a WabiSabi round by its standard denominations and coordinator structure', () => {
    const outputs = [8_388_608, 4_782_969, 2_000_000, 1_594_323, 1_062_882, 1_000_000, 531_441].map(
      (value) => vout(value),
    );
    const inputs = times(6, (i) => ({ ...vin(4_000_000 - i * 10_000), sequence: 0xffffffff }));
    expect(detectCoinJoin({ locktime: 0, vin: inputs, vout: outputs })).toBe('wabisabi');
    // Shuffled outputs or replaceable inputs break the coordinator's structure.
    expect(detectCoinJoin({ vin: inputs, vout: [...outputs].reverse() })).toBeUndefined();
    expect(
      detectCoinJoin({
        vin: inputs.map((input) => ({ ...input, sequence: 0xfffffffd })),
        vout: outputs,
      }),
    ).toBeUndefined();
  });

  it('detects JoinMarket rounds, small and with one dominant denomination', () => {
    expect(
      detectCoinJoin(
        candidate(
          times(4, () => vin(1_000_000)),
          [vout(500_000), vout(500_000), vout(500_000), vout(300_000), vout(200_000)],
        ),
      ),
    ).toBe('joinmarket');
    expect(
      detectCoinJoin(
        candidate(
          times(5, () => vin(1_000_000)),
          [...times(5, () => vout(75_000)), vout(10_000)],
        ),
      ),
    ).toBe('joinmarket');
    // Equal outputs to one address are one recipient, not several participants.
    const same = fresh();
    expect(
      detectCoinJoin(
        candidate(
          times(3, () => vin(1_000_000)),
          [vout(500_000, same), vout(500_000, same), vout(300_000), vout(200_000)],
        ),
      ),
    ).toBeUndefined();
  });

  it('detects a generic CoinJoin with several tiers of equal outputs', () => {
    expect(
      detectCoinJoin(
        candidate(
          times(12, () => vin(1_000_000)),
          [...times(6, () => vout(500_000)), ...times(4, () => vout(250_000)), vout(123_456)],
        ),
      ),
    ).toBe('generic');
  });

  it('ignores equal outputs from a single owner or paid back to an input address', () => {
    const owner = fresh();
    expect(
      detectCoinJoin(
        candidate(
          [vin(600_000, owner), vin(900_000, owner)],
          [...times(6, () => vout(200_000)), vout(290_000)],
        ),
      ),
    ).toBeUndefined();
    expect(
      detectCoinJoin(
        candidate(
          [vin(400_000, owner), vin(100_000)],
          [vout(50_000), ...times(6, () => vout(50_000, owner))],
        ),
      ),
    ).toBeUndefined();
  });

  it('pre-checks shapes cheaply', () => {
    expect(mayBeCoinJoin(1, [1, 1])).toBe(false);
    expect(mayBeCoinJoin(2, [1, 2])).toBe(false);
    expect(mayBeCoinJoin(2, [1, 1, 2])).toBe(true);
    expect(mayBeCoinJoin(5, [1, 2, 3, 4, 5])).toBe(true);
  });
});

describe('detectTransactionCoinJoin', () => {
  const script = (n: number) => {
    const bytes = new Uint8Array(20);
    bytes[0] = n;
    bytes[3] = 5;
    return bytesToHex(bitcoinAddress.toOutputScript(bitcoinAddress.toBech32(bytes, 0, 'bc')));
  };
  it('reads loaded transactions, resolving inputs through the given previous outputs', () => {
    const transaction = {
      vin: times(5, (i) => ({ txid: String(i).repeat(64), vout: 0 })),
      vout: times(5, (i) => ({ n: i, value: 0.01, scriptPubKey: { hex: script(100 + i) } })),
    };
    const prevouts = (input: { txid?: string }) => ({
      value: 0.0101,
      scriptPubKey: { hex: script(Number(input.txid![0])) },
    });
    expect(detectTransactionCoinJoin(transaction, 'mainnet', prevouts)).toBe('whirlpool');
    // Without previous outputs every input may be one owner's, yet Whirlpool needs none.
    expect(detectTransactionCoinJoin(transaction, 'mainnet')).toBe('whirlpool');
    const payment = { ...transaction, vout: transaction.vout.slice(0, 2) };
    expect(detectTransactionCoinJoin(payment, 'mainnet', prevouts)).toBeUndefined();
  });
});
