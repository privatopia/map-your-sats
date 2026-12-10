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

/** The sum of the channel rows' amounts: what the channel balances changed by. */
const TOTAL_MSAT = 167_642;

/** On-chain rows of a channel account: a closing fee and channel funds paid to an outside
 * address, next to the same kinds of rows for the node's wallet. */
const TX_CLOSE = 'a4'.repeat(32);
const HARMONY_CHAIN = `HarmonyCSV v0.2,,,,,,,,,
Provenance,cln-bookkeeper,,,,,,,,
,,,,,,,,,
Timestamp,Venue,Type,Amount,Asset,Transaction ID,Order ID,Account,Network ID,Note
2026-04-01T10:00:00Z,cln,fee:network,-0.00000180000,btc,${TX_CLOSE},,${CHANNEL},,
2026-04-01T10:00:00Z,cln,expense:withdrawal,-0.00300000000,btc,${TX_CLOSE}:0,,${CHANNEL},${TX_CLOSE}:0,
2026-04-01T11:00:00Z,cln,fee:network,-0.00000250000,btc,${TX_WITHDRAW},,wallet,,
2026-04-01T11:00:00Z,cln,transfer:deposit,0.00100000000,btc,${TX_DEPOSIT}:0,,wallet,${TX_DEPOSIT}:0,
2026-04-01T12:00:00Z,cln,income:deposit,0.00100000000,btc,${TX_DEPOSIT}:1,,${CHANNEL},${TX_DEPOSIT}:1,`;

const mainnet = { network: 'mainnet' as const };

describe('Core Lightning bookkeeper CSV', () => {
  it('detects the harmony and koinly layouts', () => {
    expect(detectLightningImporter(HARMONY)).toBe(clnBkprImporter);
    expect(detectLightningImporter(KOINLY)).toBe(clnBkprImporter);
  });

  it('books each channel event, merging payment parts and their routing fee', () => {
    const result = clnBkprImporter.parse(HARMONY, mainnet);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat])).toEqual([
      [`cln:invoice-in:${HASH_IN}`, 'receipt', 2_000_000, 0],
      [`cln:invoice-out:${HASH_OUT}`, 'payment', -1_500_000, 1_500],
      [`cln:routed:${HASH_ROUTED}`, 'receipt', 42, 0],
      [`cln:rebalance_fee:${HASH_REBALANCE}`, 'fee', 0, 900],
      [`cln:anchor:${TX_ANCHOR}:1:-330000`, 'fee', 0, 330_000],
    ]);
    expect(result.rows).toEqual([6, 7, 10, 13, 14]);
    expect(result.entries[0]).toMatchObject({ time: '2026-03-02T10:00:00.000Z' });
    expect(result.entries[1]).toMatchObject({
      paymentHash: HASH_OUT,
      note: "Paid 'coffee' and cake",
      source: 'cln-bkpr',
    });
    expect(result.entries[1].txid).toBeUndefined();
    expect(result.entries[4].txid).toBe(TX_ANCHOR);
  });

  it("skips the node's on-chain wallet and books channel funds paid out on chain", () => {
    const wallet = clnBkprImporter.parse(HARMONY, mainnet);
    expect(wallet.problems.filter((p) => p.ignored).map((p) => p.row)).toEqual([5, 11, 12]);
    const result = clnBkprImporter.parse(HARMONY_CHAIN, mainnet);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat, e.txid])).toEqual([
      [`cln:onchain_fee:${TX_CLOSE}`, 'fee', 0, 180_000, TX_CLOSE],
      [`cln:withdrawal:${TX_CLOSE}:0:-300000000`, 'channel-close', -300_000_000, 0, TX_CLOSE],
    ]);
    expect(result.problems).toEqual([
      { row: 7, reason: expect.any(String), ignored: true },
      { row: 8, reason: expect.any(String), ignored: true },
      { row: 9, reason: expect.any(String) },
    ]);
    expect(JSON.stringify(result)).not.toContain(TX_DEPOSIT);
  });

  it('round-trips the balance change to the exact millisatoshi', () => {
    const { entries } = clnBkprImporter.parse(HARMONY, mainnet);
    expect(entries.reduce((sum, e) => sum + e.msat - e.feeMsat, 0)).toBe(TOTAL_MSAT);
  });

  it('reads the koinly layout into the same entries and reports rows it cannot place', () => {
    const harmony = clnBkprImporter.parse(HARMONY, mainnet);
    const koinly = clnBkprImporter.parse(KOINLY, mainnet);
    // Without an account column, deposits, withdrawals and on-chain fees may be the wallet's.
    expect(koinly.problems).toEqual([
      { row: 2, reason: expect.stringContaining('harmony') },
      { row: 7, reason: expect.stringContaining('harmony') },
      { row: 8, reason: expect.stringContaining('harmony') },
    ]);
    expect(koinly.entries).toEqual(harmony.entries);
    expect(findDuplicateEntries(koinly.entries, harmony.entries).every(Boolean)).toBe(true);
  });

  it('reports unknown events, inexact amounts, another network and bad dates', () => {
    const result = clnBkprImporter.parse(HARMONY, mainnet);
    expect(result.problems.filter((p) => !p.ignored).map((p) => p.row)).toEqual([15, 16, 17, 18]);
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
