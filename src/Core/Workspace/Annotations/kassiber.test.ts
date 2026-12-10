// BIP-329 label files from Kassiber (MIT, Copyright (c) 2026 Bitcoin Austria), read through the
// label import and compared with what Kassiber expects. Source, commits and case names:
// tests/fixtures/kassiber/bip329/SOURCE.md.
//
// Only the reading of the JSON Lines format is compared. Kassiber matches records against its
// own transactions by `ref`; that matching has no counterpart here and is left out.
//
// Kassiber refuses the whole file when one record is invalid; this import reports the record
// and keeps the others. A Kassiber refusal is therefore compared as "no label applied".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { defaultLabelImportOptions, inspectLabels, planLabelImport } from './labels';

const fixture = (name: string) =>
  readFileSync(
    new URL(`../../../../tests/fixtures/kassiber/bip329/${name}`, import.meta.url),
    'utf8',
  );

interface RuleCase {
  name: string;
  text: string;
  accepted: boolean;
  label?: string | null;
  error?: string;
}
interface Expected {
  'labels.jsonl': {
    accepted: { type: string; ref: string; label: string; origin?: string; spendable?: boolean }[];
  };
  'duplicate-merge.jsonl': {
    distinctRecords: number;
    tx: { label: string; origin: string };
    output: { label: string; spendable: boolean };
  };
  'malformed-line': { text: string; errorLine: number; imported: number };
  rules: { cases: RuleCase[] };
}
const expected = JSON.parse(fixture('expected.json')) as Expected;

/** The BIP-329 example transaction id that replaces Kassiber's placeholder references. */
const TXID = 'f91d0a8a78462bc59398f2c5d7a84fcff491c26ba54c4833478b202796c8aafd';

describe('Kassiber BIP-329 cases', () => {
  // Kassiber's example file uses `abc123`, not a transaction id, as the `ref` of a `tx` and an
  // `output` record; Kassiber accepts any non-empty `ref` so that it can match exchange
  // references. BIP-329 defines the `tx` ref as a transaction id in hexadecimal and the `output`
  // ref as a transaction id and index, so reporting both records as malformed is correct here.
  it.fails('accepts both records of the example file', () => {
    const inspection = inspectLabels(fixture('labels.jsonl'), 'mainnet');
    expect(inspection.records.map((record) => [record.type, record.label])).toEqual(
      expected['labels.jsonl'].accepted.map((record) => [record.type, record.label]),
    );
  });

  describe('duplicate records', () => {
    const workspace = createWorkspace('kassiber', 'mainnet');
    const plan = () =>
      planLabelImport(workspace, inspectLabels(fixture('duplicate-merge.jsonl'), 'mainnet'), {
        ...defaultLabelImportOptions('mainnet'),
        conflicts: 'last',
      });

    it('keeps an output label when a later record for it has a null label', () => {
      const { next } = plan();
      const { output, distinctRecords } = expected['duplicate-merge.jsonl'];
      expect(Object.keys(next.annotations.entities)).toHaveLength(distinctRecords);
      expect(next.annotations.entities[`out:${TXID}:0`].label).toBe(output.label);
    });

    // Kassiber reads `"origin": null` as no origin and applies the later label. Here a present
    // origin must be a string, so the second `tx` record is malformed and the first label stays.
    // BIP-329 defines no null value: `origin` is optional and, if present, an abbreviated
    // descriptor. Either reading is defensible; Kassiber's keeps more of the file.
    it.fails('applies the later of two labels for one transaction', () => {
      const { next } = plan();
      expect(next.annotations.entities[`tx:${TXID}`].label).toBe(
        expected['duplicate-merge.jsonl'].tx.label,
      );
    });
  });

  describe('a line that is not JSON', () => {
    const { text, errorLine, imported } = expected['malformed-line'];

    it('names the same physical line', () => {
      const inspection = inspectLabels(text, 'mainnet');
      expect(inspection.issues.map((issue) => [issue.line, issue.reason])).toEqual([
        [errorLine, 'malformed'],
      ]);
    });

    // Kassiber refuses the whole file. BIP-329 chose JSON Lines because it "limits the potential
    // for formatting errors to invalidate an entire import", so keeping the valid line is the
    // intended reading of the format.
    it.fails('imports nothing from the file', () => {
      expect(inspectLabels(text, 'mainnet').records).toHaveLength(imported);
    });
  });

  describe('record rules', () => {
    /**
     * Cases where the two differ, and why. `input`: BIP-329 lets an importer ignore records it
     * does not store, and this one stores no input labels. `spendable`: the field is not stored
     * here and is ignored; Kassiber refuses the file when it appears on a non-output record or is
     * not a boolean. BIP-329 says it "should only appear where type is output", a
     * recommendation, so neither side contradicts the format.
     */
    const DIFFERS = new Set(['input record', 'spendable on a tx record', 'non-boolean spendable']);

    for (const rule of expected.rules.cases) {
      const test = DIFFERS.has(rule.name) ? it.fails : it;
      test(`applies the label Kassiber applies: ${rule.name}`, () => {
        const inspection = inspectLabels(rule.text, 'mainnet');
        const applied = inspection.records[0]?.label ?? null;
        expect(applied).toBe(rule.accepted ? (rule.label ?? null) : null);
      });
    }
  });
});
