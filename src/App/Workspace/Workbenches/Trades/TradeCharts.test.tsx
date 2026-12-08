// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LedgerCharts } from '../../../../Core/Workspace/Trades/ledgerQuery';
import { TradeCharts } from './TradeCharts';
import { fiat, percent } from './tradesView';

afterEach(cleanup);

const DAY = 86_400_000;
const start = Date.parse('2024-01-10T10:00:00Z');

function premiumChart(values: number[]) {
  const premiums = values.map((value, index) => ({
    time: start + index * 30 * DAY,
    value,
    kind: 'buy' as const,
    id: 'trade-' + index,
  }));
  const charts: LedgerCharts = { holdings: [], trades: [], market: [], premiums };
  render(createElement(TradeCharts, { charts }));
  const svg = screen.getByRole('img', { name: /^Premium:/ });
  const zero = Number(svg.querySelector('.trade-chart-zero')!.getAttribute('y1'));
  const marks = [...svg.querySelectorAll('.trade-chart-mark')].map(
    (mark) => Number(mark.getAttribute('cy')) - zero,
  );
  return { svg, marks };
}

describe('the premium chart', () => {
  it('keeps rounding noise on the zero line', () => {
    const { svg, marks } = premiumChart([0, -1.1e-14, 0, 0]);
    for (const offset of marks) expect(Math.abs(offset)).toBeLessThan(0.01);
    expect(svg.textContent).not.toMatch(/[-−]0(?![.,]?\d*[1-9])/);
  });

  it('still shows a real premium of a few tenths of a percent', () => {
    const { marks } = premiumChart([0.3, -0.3]);
    expect(marks[0]).toBeLessThan(-20);
    expect(marks[1]).toBeGreaterThan(20);
  });
});

describe('the holdings chart', () => {
  it('labels a few sats with enough decimals to tell the ticks apart', () => {
    const holdings = [0.00000004, 0.00000012].map((value, index) => ({
      time: start + index * 30 * DAY,
      value,
    }));
    render(
      createElement(TradeCharts, { charts: { holdings, trades: [], market: [], premiums: [] } }),
    );
    const svg = screen.getByRole('img', { name: /^Net BTC bought:/ });
    const labels = [...svg.querySelectorAll('.trade-chart-label')]
      .map((label) => label.textContent ?? '')
      .filter((text) => !/^\d{4}-\d{2}$/.test(text));
    expect(labels.length).toBeGreaterThan(1);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.some((text) => /[1-9]/.test(text))).toBe(true);
  });
});

describe('premium and amount formatting', () => {
  it('never shows a negative zero', () => {
    expect(percent(-0.04, 'en')).toBe('0.0%');
    expect(percent(-1e-14, 'de')).toBe('0,0%');
    expect(percent(0.04, 'en')).toBe('0.0%');
    expect(percent(-0.3, 'en')).toBe('-0.3%');
    expect(percent(0.3, 'en')).toBe('+0.3%');
    expect(fiat(-0.004, 'EUR', 0, 'en')).toBe('€0');
    expect(fiat(-0.004, 'EUR', 2, 'en')).toBe('€0.00');
    expect(fiat(-0.4, 'EUR', 0, 'en')).toBe('€0');
    expect(fiat(-0.6, 'EUR', 0, 'en')).toBe('-€1');
  });
});
