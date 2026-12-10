// Phoenix CSV cases from Kassiber's import test vectors (MIT, Copyright (c) 2026 Bitcoin Austria),
// read through the Phoenix importer and compared with the records Kassiber expects. Source,
// commit and case names: tests/fixtures/kassiber/phoenix/SOURCE.md.
//
// Kassiber keeps a payment in as the amount that arrived with its fees beside it, and a payment
// out as the amount that left the wallet with `amount_includes_fee`. The ledger keeps the
// principal in `msat` and the fees in `feeMsat`. The two agree when the balance change
// (`msat - feeMsat`) and the fees are equal; the principal of a payment in differs by design
// (Kassiber: net of fees, here: before fees), so it is not compared.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LightningEntryKind } from '../lightningRecords';
import { phoenixImporter } from './phoenix';

interface KassiberRecord {
  external_id: string;
  occurred_at: string;
  direction: 'inbound' | 'outbound';
  amount: number;
  fee: number;
  amount_includes_fee: 0 | 1;
  kind: string;
  payment_hash: string | null;
}

interface KassiberCase {
  kassiberCase: string;
  file: string;
  group: 'match' | 'date-only' | 'refused' | 'no-rows';
  kassiberRecords?: KassiberRecord[];
  kassiberError?: string;
}

const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../../../tests/fixtures/kassiber/phoenix/${name}`, import.meta.url),
    'utf8',
  );

const { cases } = JSON.parse(fixture('expected.json')) as { cases: KassiberCase[] };
const byGroup = (group: KassiberCase['group']) => cases.filter((c) => c.group === group);

/** Kassiber's Phoenix `type` tag and the ledger kind the same row becomes here. */
const KIND: Record<string, LightningEntryKind> = {
  lightning_received: 'receipt',
  legacy_pay_to_open: 'receipt',
  swap_in: 'swap-in',
  legacy_swap_in: 'swap-in',
  lightning_sent: 'payment',
  swap_out: 'swap-out',
  legacy_swap_out: 'swap-out',
  channel_close: 'channel-close',
  fee_bumping: 'fee',
  liquidity_purchase: 'fee',
};

/** What Kassiber's record does to the wallet balance, in millisatoshis. */
function balanceChange(record: KassiberRecord): number {
  if (record.direction === 'inbound') return record.amount;
  return -(record.amount_includes_fee ? record.amount : record.amount + record.fee);
}

function kassiberView(record: KassiberRecord) {
  return {
    id: 'phoenix:' + record.external_id,
    time: Date.parse(record.occurred_at),
    balanceChange: balanceChange(record),
    feeMsat: record.fee,
    kind: KIND[record.kind] ?? record.kind,
    paymentHash: record.payment_hash ?? undefined,
  };
}

function importerView(text: string) {
  const result = phoenixImporter.parse(text);
  return {
    entries: result.entries.map((entry) => ({
      id: entry.id,
      time: Date.parse(entry.time),
      balanceChange: entry.msat - entry.feeMsat,
      feeMsat: entry.feeMsat,
      kind: entry.kind,
      paymentHash: entry.paymentHash,
    })),
    problems: result.problems,
  };
}

function expectSameRecords(item: KassiberCase) {
  const { entries, problems } = importerView(fixture(item.file));
  expect(problems).toEqual([]);
  expect(entries).toEqual(item.kassiberRecords!.map(kassiberView));
}

/**
 * Differences beyond the date for the date-only cases. Every one of them also has a date
 * without a time ("2025-01-01"), which Kassiber reads as midnight UTC and this importer refuses;
 * Phoenix writes `Instant.toString()`, an ISO 8601 time in UTC, so a real export never has one.
 */
const ALSO_DIFFERENT: Record<string, string> = {
  'phoenix:hash-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx':
    'Kassiber drops a payment hash that is not hex and keeps the row; this importer refuses it',
  'phoenix:integer-amount_msat-':
    'Kassiber reads a blank amount_msat as zero; this importer requires the amount Phoenix always writes',
  'phoenix:integer-amount_msat--2':
    'Kassiber books a negative lightning_received as a payment out; Phoenix writes the received amount, never negative, and this importer refuses it',
  'phoenix:integer-amount_msat-١_٢':
    "Kassiber's reference parser reads Arabic-Indic digits as 12; Phoenix writes ASCII digits and this importer refuses others",
  'phoenix:integer-mining_fee_sat-١_٢':
    "Kassiber's reference parser reads Arabic-Indic digits as 12; Phoenix writes ASCII digits and this importer refuses others",
};

describe('Phoenix CSV against Kassiber test vectors', () => {
  it('has every selected case', () => {
    expect(cases).toHaveLength(19);
    expect(byGroup('match')).toHaveLength(1);
  });

  for (const item of byGroup('match'))
    it(`books ${item.kassiberCase} as Kassiber does`, () => {
      expectSameRecords(item);
      const { entries } = importerView(fixture(item.file));
      const total = entries.reduce((sum, entry) => sum + entry.balanceChange, 0);
      expect(total).toBe(item.kassiberRecords!.reduce((sum, r) => sum + balanceChange(r), 0));
    });

  // Difference: Kassiber accepts a date without a time and zone; this importer refuses the row.
  // Phoenix's writer always includes both, so the refusal follows the format.
  for (const item of byGroup('date-only'))
    it.fails(
      `books ${item.kassiberCase} as Kassiber does (date without time${
        ALSO_DIFFERENT[item.kassiberCase] ? '; ' + ALSO_DIFFERENT[item.kassiberCase] : ''
      })`,
      () => expectSameRecords(item),
    );

  for (const item of byGroup('refused'))
    it(`refuses ${item.kassiberCase} as Kassiber does`, () => {
      expect(item.kassiberError).toBeTruthy();
      const { entries, problems } = importerView(fixture(item.file));
      expect(entries).toEqual([]);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.every((problem) => !problem.ignored)).toBe(true);
    });

  for (const item of byGroup('no-rows'))
    it(`reads no rows from ${item.kassiberCase}`, () => {
      expect(item.kassiberRecords).toEqual([]);
      expect(phoenixImporter.detect(fixture(item.file))).toBe(false);
      expect(importerView(fixture(item.file)).entries).toEqual([]);
    });
});
