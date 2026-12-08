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
