// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportTradesDialog } from './ImportTradesDialog';

afterEach(cleanup);

const KRAKEN = `"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"
"TA1","OA1","XXBTZEUR","2024-01-15 14:30:00","buy","limit","40000","400.00","0.64","0.01","0","",""
"TA2","OA2","XXBTZEUR","2024-01-16 14:30:00","buy","limit","40000","200.00","0.32","0.005","0","",""
"TA3","OA3","XETHZEUR","2024-01-17 14:30:00","buy","limit","2000","20","0.1","0.01","0","",""`;

const targets = [
  { id: 'venue-kraken', label: 'Kraken', kind: 'venue' as const },
  { id: 'wallet-cold', label: 'Cold storage', kind: 'wallet' as const },
];

function upload(text: string, name = 'export.csv') {
  const input = screen.getByTestId('trade-import-file');
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'text/csv' })] } });
}

describe('ImportTradesDialog', () => {
  it('detects the venue, leaves duplicates out and hands the chosen drafts to the target', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(
      <ImportTradesDialog
        targets={targets}
        existing={[
          {
            source: 'kraken-trades',
            externalRef: 'TA1',
            kind: 'buy',
            occurredAt: '2024-01-15T14:30:00.000Z',
            sats: 1_000_000,
          },
        ]}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    upload(KRAKEN);
    const format = await screen.findByLabelText('Format');
    expect((format as HTMLSelectElement).value).toBe('kraken-trades');
    const rows = within(screen.getByRole('table')).getAllByRole('checkbox');
    expect(rows.map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
    expect(screen.getByText(/1 row skipped/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Add to'), { target: { value: 'wallet-cold' } });
    fireEvent.click(screen.getByRole('button', { name: /^Import 1$/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onConfirm).toHaveBeenCalledWith(
      [expect.objectContaining({ externalRef: 'TA2', sats: 500_000, fiatAmount: 200 })],
      targets[1],
    );
  });

  it('maps the columns of an unknown file', async () => {
    const onConfirm = vi.fn();
    render(<ImportTradesDialog targets={targets} onConfirm={onConfirm} onClose={() => {}} />);
    upload('When,Coins,Paid\n2024-02-01,0.002,"120,50"\n2024-02-02,0.001,61');
    expect(((await screen.findByLabelText('Format')) as HTMLSelectElement).value).toBe('mapped');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: 'When' } });
    fireEvent.change(screen.getByLabelText('Bitcoin amount (BTC)'), { target: { value: 'Coins' } });
    fireEvent.change(screen.getByLabelText('Fiat amount'), { target: { value: 'Paid' } });
    fireEvent.click(screen.getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0][0]).toEqual([
      expect.objectContaining({ source: 'csv', kind: 'buy', sats: 200_000, fiatAmount: 120.5 }),
      expect.objectContaining({ sats: 100_000, fiatAmount: 61, fiatCurrency: 'EUR' }),
    ]);
  });

  it('refuses a file over the size limit before reading it and keeps the dialog open on failure', async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn(async () => {
      throw new Error('ledger is locked');
    });
    render(<ImportTradesDialog targets={targets} onConfirm={onConfirm} onClose={onClose} />);
    const big = new File(['x'], 'big.csv');
    Object.defineProperty(big, 'size', { value: 6_000_000 });
    const text = vi.spyOn(big, 'text');
    fireEvent.change(screen.getByTestId('trade-import-file'), { target: { files: [big] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/5 MB/);
    expect(text).not.toHaveBeenCalled();

    upload(KRAKEN);
    fireEvent.click(await screen.findByRole('button', { name: /^Import 2$/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('ledger is locked');
    expect(onClose).not.toHaveBeenCalled();
  });
});
