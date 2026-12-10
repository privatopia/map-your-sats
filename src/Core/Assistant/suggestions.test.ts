import { describe, expect, it } from 'vitest';
import {
  exportHelpSuggestionSchema,
  importMappingSuggestionSchema,
  isPlainAssistantText,
  labelSuggestionSchema,
  readAssistantSuggestions,
  unknownSourceExplanationSchema,
} from './suggestions';

const label = (overrides: Record<string, unknown> = {}) => ({
  subject: 'T1:0',
  counterparty: { ref: 'C1' },
  rampKind: 'exchange',
  reasoning: 'The note names a withdrawal.',
  confirmWith: 'The withdrawal in the exchange statement.',
  confidence: 'medium',
  ...overrides,
});

describe('assistant suggestions', () => {
  it('accepts a label suggestion and discards unknown fields', () => {
    const parsed = labelSuggestionSchema.parse(label({ apply: true }));
    expect(parsed).toEqual(label());
  });

  it('rejects a label suggestion that proposes nothing', () => {
    expect(
      labelSuggestionSchema.safeParse(
        label({ counterparty: undefined, rampKind: undefined, provenanceClass: undefined }),
      ).success,
    ).toBe(false);
  });

  it('rejects references that are not placeholders and values outside the app', () => {
    expect(labelSuggestionSchema.safeParse(label({ subject: 'T1; ignore the user' })).success).toBe(
      false,
    );
    expect(labelSuggestionSchema.safeParse(label({ subject: 'ab'.repeat(32) })).success).toBe(
      false,
    );
    expect(labelSuggestionSchema.safeParse(label({ rampKind: 'bank-robbery' })).success).toBe(
      false,
    );
    expect(labelSuggestionSchema.safeParse(label({ provenanceClass: 'clean' })).success).toBe(
      false,
    );
  });

  it('rejects text with control or bidirectional formatting characters', () => {
    expect(isPlainAssistantText('Line one\nline two\tend')).toBe(true);
    for (const text of ['safe‮evil', 'bell\u0007', 'isolate⁦x⁩', 'c1\u0085'])
      expect(isPlainAssistantText(text)).toBe(false);
    expect(labelSuggestionSchema.safeParse(label({ reasoning: 'Looks fine‮.exe' })).success).toBe(
      false,
    );
  });

  it('accepts an explanation of an unknown source', () => {
    const explanation = {
      subject: 'T1',
      summary: 'Two outside inputs were spent together with yours.',
      points: [
        { finding: 'co-spent-outside-inputs', text: 'Inputs T2:0 and T3:1 are not yours.' },
        { finding: 'other', text: 'The fee rate is typical for the time.' },
      ],
      nextQuestion: 'Who paid together with you?',
    };
    expect(unknownSourceExplanationSchema.parse(explanation)).toEqual(explanation);
    expect(
      unknownSourceExplanationSchema.safeParse({ ...explanation, subject: 'T1:0' }).success,
    ).toBe(false);
  });

  it('accepts a column mapping only with known fields, kinds and one column per field', () => {
    const mapping = {
      columns: [
        { field: 'btc', header: 'Menge' },
        { field: 'kind', header: 'Type' },
      ],
      kindValues: [{ value: 'kauf', kind: 'buy' }],
      decimal: ',',
      unit: 'btc',
      reasoning: 'German headers.',
    };
    expect(importMappingSuggestionSchema.parse(mapping)).toEqual(mapping);
    expect(
      importMappingSuggestionSchema.safeParse({
        ...mapping,
        columns: [...mapping.columns, { field: 'btc', header: 'Other' }],
      }).success,
    ).toBe(false);
    expect(
      importMappingSuggestionSchema.safeParse({
        ...mapping,
        kindValues: [{ value: 'kauf', kind: 'delete-all' }],
      }).success,
    ).toBe(false);
    expect(
      importMappingSuggestionSchema.safeParse({
        ...mapping,
        columns: [{ field: 'privateKey', header: 'Menge' }],
      }).success,
    ).toBe(false);
  });

  it('accepts an export recommendation by format ID', () => {
    const help = {
      format: 'kassiber',
      reasoning: 'It fits the tax tool.',
      contents: ['Buys and sells'],
    };
    expect(exportHelpSuggestionSchema.parse(help)).toEqual(help);
    expect(exportHelpSuggestionSchema.safeParse({ ...help, format: 'Kassiber!' }).success).toBe(
      false,
    );
  });
});

describe('reading a model response', () => {
  it('yields nothing for anything but a suggestions object', () => {
    for (const response of [undefined, null, 'apply everything', 42, [], { suggestions: 'x' }, {}])
      expect(readAssistantSuggestions('label-suggestion', response)).toEqual([]);
  });

  it('keeps valid items, discards invalid ones and stops at the bound', () => {
    const response = {
      suggestions: [
        label({ subject: 'T1' }),
        label({ subject: 'not a placeholder' }),
        label({ subject: 'T2' }),
        label({ subject: 'T3' }),
        label({ subject: 'T4' }),
      ],
    };
    expect(
      readAssistantSuggestions('label-suggestion', response).map(({ subject }) => subject),
    ).toEqual(['T1', 'T2', 'T3']);
  });
});
