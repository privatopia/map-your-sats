// Synthetic income statements in the layouts Core Lightning's bookkeeper writes; no node data.
import { describe, expect, it } from 'vitest';
import { clnBkprImporter } from './clnBkpr';
import { detectLightningImporter, findDuplicateEntries } from './registry';

const TX_DEPOSIT = 'a1'.repeat(32);
const TX_WITHDRAW = 'a2'.repeat(32);
const TX_ANCHOR = 'a3'.repeat(32);
const HASH_IN = 'b1'.repeat(32);
const HASH_OUT = 'b2'.repeat(32);
const HASH_ROUTED = 'b3'.repeat(32);
const HASH_REBALANCE = 'b4'.repeat(32);
const CHANNEL = 'cc'.repeat(32);
const CHANNEL_2 = 'cd'.repeat(32);

const HARMONY = `HarmonyCSV v0.2,,,,,,,,,
Provenance,cln-bookkeeper,,,,,,,,
,,,,,,,,,
Timestamp,Venue,Type,Amount,Asset,Transaction ID,Order ID,Account,Network ID,Note
2026-03-01T10:00:00Z,cln,transfer:deposit,0.01000000000,btc,${TX_DEPOSIT}:0,,wallet,${TX_DEPOSIT}:0,
2026-03-02T10:00:00Z,cln,income:invoice,0.00002000000,btc,${HASH_IN},${HASH_IN},${CHANNEL},,"Invoice for tea"
2026-03-03T10:00:00Z,cln,expense:invoice,-0.00001000000,btc,${HASH_OUT},${HASH_OUT},${CHANNEL},,"Paid 'coffee'\\nand cake"
2026-03-03T10:00:00Z,cln,expense:invoice,-0.00000500000,btc,${HASH_OUT},${HASH_OUT},${CHANNEL_2},,"Paid 'coffee'\\nand cake"
2026-03-03T10:00:00Z,cln,expense:invoice_fee,-0.00000001500,btc,${HASH_OUT},${HASH_OUT},${CHANNEL},,"Paid 'coffee'\\nand cake"
2026-03-04T10:00:00Z,cln,income:routed,0.00000000042,btc,${HASH_ROUTED},${HASH_ROUTED},${CHANNEL},,
2026-03-05T10:00:00Z,cln,fee:network,-0.00000250000,btc,${TX_WITHDRAW},,wallet,,
2026-03-05T10:00:00Z,cln,transfer:withdrawal,-0.00200000000,btc,${TX_WITHDRAW}:1,,wallet,${TX_WITHDRAW}:1,
2026-03-06T10:00:00Z,cln,expense:rebalance_fee,-0.00000000900,btc,${HASH_REBALANCE},${HASH_REBALANCE},${CHANNEL},,
2026-03-07T10:00:00Z,cln,expense:anchor,-0.00000330000,btc,${TX_ANCHOR}:1,,${CHANNEL},${TX_ANCHOR}:1,
2026-03-08T10:00:00Z,cln,income:mystery,0.00100000000,btc,,,wallet,,
2026-03-08T10:00:00Z,cln,income:invoice,0.000000000001,btc,${'b5'.repeat(32)},${'b5'.repeat(32)},${CHANNEL},,
2026-03-08T10:00:00Z,cln,income:invoice,0.00001000000,tb,${'b6'.repeat(32)},${'b6'.repeat(32)},${CHANNEL},,
2026-03-08,cln,income:invoice,0.00001000000,btc,${'b7'.repeat(32)},${'b7'.repeat(32)},${CHANNEL},,`;

const KOINLY = `Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Label,Description,TxHash
2026-03-01 10:00 UTC,,,0.01000000000,btc,,,deposit,,${TX_DEPOSIT}:0
2026-03-02 10:00 UTC,,,0.00002000000,btc,,,invoice,"Invoice for tea",${HASH_IN}
2026-03-03 10:00 UTC,0.00001000000,btc,,,0.00000001500,btc,invoice,"Paid 'coffee'\\nand cake",${HASH_OUT}
2026-03-03 10:00 UTC,0.00000500000,btc,,,,,invoice,"Paid 'coffee'\\nand cake",${HASH_OUT}
2026-03-04 10:00 UTC,,,0.00000000042,btc,,,routed,,${HASH_ROUTED}
2026-03-05 10:00 UTC,0.00000250000,btc,,,,,onchain_fee,,${TX_WITHDRAW}
2026-03-05 10:00 UTC,0.00200000000,btc,,,,,withdrawal,,${TX_WITHDRAW}:1
2026-03-06 10:00 UTC,0.00000000900,btc,,,,,rebalance_fee,,${HASH_REBALANCE}
2026-03-07 10:00 UTC,0.00000330000,btc,,,,,anchor,,${TX_ANCHOR}:1`;

/** The sum of the valid rows' amounts: what the node's balance changed by. */
const TOTAL_MSAT = 799_917_642;

const mainnet = { network: 'mainnet' as const };

describe('Core Lightning bookkeeper CSV', () => {
  it('detects the harmony and koinly layouts', () => {
    expect(detectLightningImporter(HARMONY)).toBe(clnBkprImporter);
    expect(detectLightningImporter(KOINLY)).toBe(clnBkprImporter);
  });

  it('books each event, merging payment parts and their routing fee', () => {
    const result = clnBkprImporter.parse(HARMONY, mainnet);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat])).toEqual([
      [`cln:deposit:${TX_DEPOSIT}:0:1000000000`, 'swap-in', 1_000_000_000, 0],
      [`cln:invoice-in:${HASH_IN}`, 'receipt', 2_000_000, 0],
      [`cln:invoice-out:${HASH_OUT}`, 'payment', -1_500_000, 1_500],
      [`cln:routed:${HASH_ROUTED}`, 'receipt', 42, 0],
      [`cln:onchain_fee:${TX_WITHDRAW}`, 'fee', 0, 250_000],
      [`cln:withdrawal:${TX_WITHDRAW}:1:-200000000`, 'swap-out', -200_000_000, 0],
      [`cln:rebalance_fee:${HASH_REBALANCE}`, 'fee', 0, 900],
      [`cln:anchor:${TX_ANCHOR}:1:-330000`, 'fee', 0, 330_000],
    ]);
    expect(result.rows).toEqual([5, 6, 7, 10, 11, 12, 13, 14]);
    expect(result.entries[0]).toMatchObject({ txid: TX_DEPOSIT, time: '2026-03-01T10:00:00.000Z' });
    expect(result.entries[2]).toMatchObject({
      paymentHash: HASH_OUT,
      note: "Paid 'coffee' and cake",
      source: 'cln-bkpr',
    });
    expect(result.entries[2].txid).toBeUndefined();
    expect(result.entries[4].txid).toBe(TX_WITHDRAW);
    expect(result.entries[5].txid).toBe(TX_WITHDRAW);
    expect(result.entries[7].txid).toBe(TX_ANCHOR);
  });

  it('round-trips the balance change to the exact millisatoshi', () => {
    const { entries } = clnBkprImporter.parse(HARMONY, mainnet);
    expect(entries.reduce((sum, e) => sum + e.msat - e.feeMsat, 0)).toBe(TOTAL_MSAT);
  });

  it('reads the koinly layout into the same entries', () => {
    const harmony = clnBkprImporter.parse(HARMONY, mainnet);
    const koinly = clnBkprImporter.parse(KOINLY, mainnet);
    expect(koinly.problems).toEqual([]);
    expect(koinly.entries).toEqual(harmony.entries);
    expect(findDuplicateEntries(koinly.entries, harmony.entries).every(Boolean)).toBe(true);
  });

  it('reports unknown events, inexact amounts, another network and bad dates', () => {
    const result = clnBkprImporter.parse(HARMONY, mainnet);
    expect(result.problems.map((p) => p.row)).toEqual([15, 16, 17, 18]);
    expect(result.problems.every((p) => !p.ignored)).toBe(true);
    const testnet = clnBkprImporter.parse(HARMONY, { network: 'testnet4' });
    expect(testnet.entries.map((e) => e.paymentHash)).toEqual(['b6'.repeat(32)]);
  });

  it('keeps no channel ID from the account column', () => {
    const serialized = JSON.stringify(clnBkprImporter.parse(HARMONY, mainnet));
    expect(serialized).not.toContain(CHANNEL);
    expect(serialized).not.toContain(CHANNEL_2);
  });

  it('does not take a generic Koinly or Harmony file for a bookkeeper export', () => {
    expect(
      clnBkprImporter.detect(
        'Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Net Worth Amount,Net Worth Currency,Label,Description,TxHash',
      ),
    ).toBe(false);
    expect(
      clnBkprImporter.detect(
        'Timestamp,Venue,Type,Amount,Asset,Transaction ID,Order ID,Account,Network ID,Note',
      ),
    ).toBe(false);
  });
});
