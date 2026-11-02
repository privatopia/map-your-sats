import { describe, expect, it } from 'vitest';
import { parseTimestamp } from './dates';

describe('parseTimestamp', () => {
  it.each([
    ['2024-01-15T14:30:00Z', '2024-01-15T14:30:00.000Z'],
    ['2022-07-02T08:53:13+02:00', '2022-07-02T06:53:13.000Z'],
    ['2024-01-15 14:30:00.1234', '2024-01-15T14:30:00.000Z'],
    ['2025-12-30 23:22:22 PST', '2025-12-31T07:22:22.000Z'],
    ['2024-01-15 14:30:00 UTC', '2024-01-15T14:30:00.000Z'],
    ['09.12.2025 09:46:34', '2025-12-09T09:46:34.000Z'],
    ['03-01-2025', '2025-01-03T00:00:00.000Z'],
    ['Jan 01 2026 10:33:55', '2026-01-01T10:33:55.000Z'],
    ['Dec. 19, 2017, 02:10 PM', '2017-12-19T14:10:00.000Z'],
    ['3 sty 2025, 08:23:04', '2025-01-03T08:23:04.000Z'],
    ['14 paź 2025, 09:01:02', '2025-10-14T09:01:02.000Z'],
    ['1700000000', '2023-11-14T22:13:20.000Z'],
  ])('reads %s', (raw, expected) => {
    expect(parseTimestamp(raw)).toBe(expected);
  });

  it('reads month-first dates only when asked and rejects impossible dates', () => {
    expect(parseTimestamp('01/03/2025', { monthFirst: true })).toBe('2025-01-03T00:00:00.000Z');
    expect(parseTimestamp('2025-02-30')).toBeUndefined();
    expect(parseTimestamp('soon')).toBeUndefined();
  });
});
