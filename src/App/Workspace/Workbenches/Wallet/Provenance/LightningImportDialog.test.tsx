// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import { LightningImportDialog } from './LightningImportDialog';

afterEach(cleanup);

const HASH = 'ab'.repeat(32);
const ZEUS_PAYMENTS = [
  'Destination,Payment Request,Payment Hash,Amount Paid (sat),Memo,Note,Creation Date',
  `"03${'cd'.repeat(32)}","lnbc1pfake","${HASH}","2100.5","fake","","Fri May 08 2026 11:00:05"`,
].join('\n');

it('asks for the time zone of a file whose times have none, and never assumes UTC', async () => {
  const onConfirm = vi.fn();
  render(
    createElement(LightningImportDialog, {
      workspace: createWorkspace('Zeus', 'mainnet'),
      existing: [],
      onConfirm,
      onClose: () => {},
    }),
  );
  fireEvent.change(screen.getByTestId('lightning-import-file'), {
    target: { files: [new File([ZEUS_PAYMENTS], 'zeus_payment.csv')] },
  });
  expect((await screen.findByText(/^0 new entries/)).textContent).toMatch(/1 row not read/);
  expect(screen.getByText(/Zeus exports invoices, payments and on-chain/)).toBeDefined();
  expect(screen.getByText(/Some times in this file have no time zone/)).toBeDefined();
  const zone = screen.getByRole('combobox', { name: 'Time zone' }) as HTMLSelectElement;
  expect(zone.value).toBe('');
  fireEvent.change(zone, { target: { value: 'Europe/Berlin' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Import 1' }));
  expect(onConfirm).toHaveBeenCalledWith([
    expect.objectContaining({
      id: `zeus:payment:${HASH}`,
      time: '2026-05-08T09:00:05.000Z',
      msat: -2_100_500,
      source: 'zeus-csv',
    }),
  ]);
});
