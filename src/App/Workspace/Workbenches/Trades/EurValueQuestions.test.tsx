// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setLocale } from '../../../i18n';
import type { EurValueQuestion } from '../../../../Core/Workspace/Trades/pooledFifo';
import { EurValueQuestions } from './EurValueQuestions';

afterEach(() => {
  cleanup();
  setLocale('en');
});

const question = (fields: Partial<EurValueQuestion>): EurValueQuestion => ({
  id: 'q',
  kind: 'buy',
  at: '2024-01-10',
  sats: 1000,
  price: 40_000,
  proposed: 0.4,
  imported: true,
  ...fields,
});

function help(questions: EurValueQuestion[]) {
  const { unmount } = render(
    <EurValueQuestions questions={questions} day={(at) => at} onAnswer={() => {}} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'About missing EUR values' }));
  const text = screen.getByRole('dialog').textContent;
  unmount();
  return text;
}

it('explains a missing EUR value by where the booking came from', () => {
  setLocale('en');
  expect(help([question({})])).toContain('The CSV has no EUR value for these bookings.');
  const manual = help([question({ imported: false })]);
  expect(manual).toContain('These bookings were entered without a EUR value.');
  expect(manual).not.toContain('CSV');
  expect(help([question({ recorded: { amount: 44, currency: 'USD' } })])).toContain(
    'An amount in another currency stays recorded',
  );
});

it('names a Liquid swap, not a CSV, as the origin of a confirmed swap sale and shows what it received', () => {
  setLocale('en');
  const sale = question({ id: 'swap-sale', kind: 'sell' });
  const receipts = new Map([['swap-sale', '5,400.00 EURx']]);
  render(
    <EurValueQuestions
      questions={[sale]}
      swapReceipts={receipts}
      day={(at) => at}
      onAnswer={() => {}}
    />,
  );
  expect(screen.getByText(/5,400\.00 EURx/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'About missing EUR values' }));
  const text = screen.getByRole('dialog').textContent ?? '';
  expect(text).toContain('Liquid swap');
  expect(text).not.toContain('CSV');
});

it('shows what a purchase confirmed from a Liquid swap paid, and calls the bookings bookings', () => {
  setLocale('en');
  const purchase = question({ id: 'swap-purchase', kind: 'buy' });
  render(
    <EurValueQuestions
      questions={[purchase]}
      swapReceipts={new Map([['swap-purchase', '5,400.00 EURx']])}
      day={(at) => at}
      onAnswer={() => {}}
    />,
  );
  expect(screen.getByText(/Liquid swap, paid 5,400\.00 EURx/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'About missing EUR values' }));
  const text = screen.getByRole('dialog').textContent ?? '';
  expect(text).toContain('A Liquid swap records no EUR value, so these bookings have none yet.');
});
