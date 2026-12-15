// @vitest-environment jsdom
import { setLocale } from '../../../../i18n';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { krakenTradesImporter } from '../../../../../Core/Workspace/Trades/import/kraken';
import { headerFingerprint } from '../../../../../Core/Workspace/Trades/import/templateRecords';
import { ImportTradesDialog } from './ImportTradesDialog';

afterEach(() => {
  cleanup();
  setLocale('en');
});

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
  it('lists skipped lines beyond the first preview page and leaves other assets out of the counts', async () => {
    render(<ImportTradesDialog targets={targets} onConfirm={vi.fn()} onClose={() => {}} />);
    const header = 'Datum;Typ;Währung;BTC vor Gebühr;Menge nach Bitcoin.de-Gebühr;Zu- / Abgang';
    upload(
      [
        header,
        ...Array<string>(500).fill('2024-03-20;Einzahlung;BTC;;;0.01'),
        '2024-03-20;Kauf;BTC;;;-0.01',
        '2024-03-20;Kauf;XRP;;;100',
        '2024-03-20;Verkauf;XRP;;;-50',
        '2024-03-20;Kauf;DOGE;;;10',
        '2020-01-01;Registrierung;;;;',
      ].join('\n'),
    );
    await screen.findByText('Why rows were skipped (1)');
    const summary = screen.getByText(/rows chosen/);
    expect(summary.textContent).toMatch(/^500 of 501 rows chosen/);
    expect(summary.textContent).toMatch(/1 error$/);
    expect(screen.getByText(/XRP \(2 rows\), DOGE \(1 row\)/).textContent).toMatch(/1 row$/);
    act(() => setLocale('de'));
    fireEvent.click(screen.getByText('Warum wurden Zeilen übersprungen? (1)'));
    expect(screen.getByText('BTC-Betrag und Vorzeichen prüfen · CSV-Zeile 502')).toBeTruthy();
    expect(screen.getByText(/XRP \(2 Zeilen\), DOGE \(1 Zeile\)/)).toBeTruthy();
  });

  it('reformats the open preview without translating imported values or losing the selection', async () => {
    render(<ImportTradesDialog targets={targets} onConfirm={vi.fn()} onClose={() => {}} />);
    upload(KRAKEN);
    const amount = await screen.findByText('400.00 EUR');
    const first = within(amount.closest('tr')!).getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(first);
    try {
      act(() => setLocale('de'));
      const row = screen.getByText('400,00 EUR').closest('tr')!;
      expect(within(row).getByRole('checkbox', { name: /Kauf vom 15.01.2024/ })).toBe(first);
      expect(first.checked).toBe(false);
      expect(within(row).getByText('TA1')).toBeTruthy();
      expect(within(row).getByText('0,64 EUR')).toBeTruthy();
    } finally {
      act(() => setLocale('en'));
    }
  });

  it('targets Bitvavo instead of the first venue, asks for settlement confirmation and masks the reported bank', async () => {
    const confirm = vi.fn();
    render(
      <ImportTradesDialog
        targets={[
          { id: 'first', label: 'Bitcoin.de', kind: 'venue' },
          { id: 'second', label: 'Bitvavo', kind: 'venue' },
        ]}
        onConfirm={confirm}
        onClose={() => {}}
      />,
    );
    upload(
      [
        'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address',
        'UTC,2025-02-01,12:00:00,deposit,EUR,20,,,,,,,Completed,D,DE00000000000000001234',
        'UTC,2025-02-01,12:00:00,rebate,BTC,.0001,,,,,,,,R,',
      ].join('\n'),
    );
    expect(((await screen.findByLabelText('Add to')) as HTMLSelectElement).value).toBe('second');
    expect(screen.getByText('Bank ···· 1234')).toBeTruthy();
    expect(screen.queryByText(/DE00000000000000001234/)).toBeNull();
    expect((screen.getByRole('checkbox', { name: /rebate/i }) as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toMatchObject([
      { kind: 'fiat-deposit', fiatAmount: 20, reportedBankLast4: '1234' },
    ]);
    expect(confirm.mock.calls[0][1].id).toBe('second');
  });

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
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('checkbox');
    expect(rows.map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
    // The ETH row is left out of the table and named in one line instead.
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText(/ETH \(1 row\)/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Add to'), { target: { value: 'wallet-cold' } });
    fireEvent.click(screen.getByRole('button', { name: /^Import 1$/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onConfirm).toHaveBeenCalledWith(
      [expect.objectContaining({ externalRef: 'TA2', sats: 500_000, fiatAmount: 200 })],
      targets[1],
      expect.objectContaining({ links: expect.any(Object) }),
    );
  });

  it('maps the columns of an unknown file', async () => {
    const onConfirm = vi.fn();
    render(<ImportTradesDialog targets={targets} onConfirm={onConfirm} onClose={() => {}} />);
    upload('When,Coins,Paid\n2024-02-01,0.002,"120,50"\n2024-02-02,0.001,61');
    expect(((await screen.findByLabelText('Format')) as HTMLSelectElement).value).toBe('mapped');
    fireEvent.change(screen.getByLabelText('Field for column When'), { target: { value: 'date' } });
    fireEvent.change(screen.getByLabelText('Field for column Coins'), { target: { value: 'btc' } });
    fireEvent.change(screen.getByLabelText('Field for column Paid'), { target: { value: 'fiat' } });
    fireEvent.click(screen.getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0][0]).toEqual([
      expect.objectContaining({ source: 'csv', kind: 'buy', sats: 200_000, fiatAmount: 120.5 }),
      expect.objectContaining({ sats: 100_000, fiatAmount: 61, fiatCurrency: 'EUR' }),
    ]);
    // Mapped files are saved as a template by default.
    expect(onConfirm.mock.calls[0][2].template).toMatchObject({
      headers: ['When', 'Coins', 'Paid'],
      format: { mapping: { date: 'When', btc: 'Coins', fiat: 'Paid' } },
    });
  });

  it('maps German type values, reads decimal commas and mBTC, and validates each row', async () => {
    const onConfirm = vi.fn();
    render(
      <ImportTradesDialog
        targets={targets}
        existing={[
          {
            source: 'csv',
            externalRef: 'd-1',
            kind: 'buy',
            occurredAt: '2024-03-01T10:00:00.000Z',
            sats: 150_000,
          },
        ]}
        onConfirm={onConfirm}
        onClose={() => {}}
      />,
    );
    upload(
      [
        'Datum;Vorgang;Menge mBTC;Betrag EUR;ID',
        '01.03.2024 10:00;Kauf;1,5;90,00;d-1',
        '02.03.2024 10:00;Verkauf;-0,5;"1.031,50";d-2',
        '03.03.2024 10:00;Kauf;2;;d-3',
        '04.03.2024 10:00;Sparplan;1;60,00;d-4',
        'gestern;Kauf;1;60,00;d-5',
        '05.03.2024 10:00;Zinsen;0,01;;d-6',
      ].join('\n'),
      'bank.csv',
    );
    await screen.findByLabelText('Format');
    const preview = () => within(screen.getAllByRole('table').at(-1)!);
    // "Sparplan" has no suggestion: it is an error until mapped.
    const sparplan = screen.getByRole('combobox', { name: 'Type for Sparplan' });
    expect((sparplan as HTMLSelectElement).value).toBe('');
    expect(preview().getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.change(sparplan, { target: { value: 'buy' } });
    const boxes = preview().getAllByRole('checkbox') as HTMLInputElement[];
    // d-1 is already imported and left out; the bad date and the ignored interest have no box.
    expect(boxes.map((box) => box.checked)).toEqual([false, true, true, true]);
    expect(preview().getAllByRole('row')).toHaveLength(7);
    expect(preview().getByText(/Date "gestern" not recognised/)).toBeTruthy();
    expect(preview().getByText(/No fiat amount/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Import 3$/ }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(
      onConfirm.mock.calls[0][0].map(
        (draft: { kind: string; sats: number; fiatAmount?: number }) => [
          draft.kind,
          draft.sats,
          draft.fiatAmount,
        ],
      ),
    ).toEqual([
      ['sell', 50_000, 1031.5],
      ['buy', 200_000, undefined],
      ['buy', 100_000, 60],
    ]);
    expect(onConfirm.mock.calls[0][2].template.format.mapping.kindValues).toMatchObject({
      sparplan: 'buy',
    });
  });

  it('applies a saved template for the same columns and can forget it', async () => {
    const onRemoveTemplate = vi.fn();
    const headers = ['When', 'Coins', 'Paid'];
    const template = {
      version: 1 as const,
      id: '70000000-0000-4000-8000-000000000001',
      name: 'My broker',
      fingerprint: headerFingerprint(headers),
      headers: headers.map((header) => header.toLowerCase()),
      format: {
        mapping: {
          date: 'When',
          btc: 'Coins',
          fiat: 'Paid',
          decimal: ',' as const,
          unit: 'sats' as const,
        },
      },
      targetId: 'wallet-cold',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const onConfirm = vi.fn();
    render(
      <ImportTradesDialog
        targets={targets}
        templates={[template]}
        onRenameTemplate={() => {}}
        onRemoveTemplate={onRemoveTemplate}
        onConfirm={onConfirm}
        onClose={() => {}}
      />,
    );
    upload('When,Coins,Paid\n2024-02-01,2000,"120,50"');
    expect((await screen.findByRole('status')).textContent).toContain('My broker');
    // The mapping is folded away and already applied.
    expect(screen.queryByLabelText('Field for column When')).toBeNull();
    expect((screen.getByLabelText('Add to') as HTMLSelectElement).value).toBe('wallet-cold');
    fireEvent.click(screen.getByRole('button', { name: /^Import 1$/ }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0][0]).toEqual([
      expect.objectContaining({ sats: 2000, fiatAmount: 120.5 }),
    ]);
    expect(onConfirm.mock.calls[0][2].template).toMatchObject({ id: template.id });

    fireEvent.click(screen.getByRole('button', { name: /Forget template/ }));
    expect(onRemoveTemplate).toHaveBeenCalledWith(template.id);
    expect(screen.getByLabelText('Field for column When')).toBeTruthy();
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

  it('replaces a purchase entered for a sale only when asked, and keeps the imported buy chosen (13)', async () => {
    const onConfirm = vi.fn();
    render(
      <ImportTradesDialog
        targets={targets}
        covering={[{ id: 'entered', sats: 1_000_000, coveredAt: '2024-06-01T10:00:00Z' }]}
        onConfirm={onConfirm}
        onClose={() => {}}
      />,
    );
    upload(KRAKEN);
    const row = (await screen.findByText('400.00 EUR')).closest('tr')!;
    expect((within(row).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    const replace = screen.getByRole('checkbox', { name: /Replace the purchase entered/ });
    fireEvent.click(replace);
    fireEvent.click(screen.getByRole('button', { name: /^Import 2$/ }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalled());
    expect(onConfirm.mock.calls[0][2]).toMatchObject({ replace: ['entered'] });
  });

  it('shows a parser error in the dialog instead of taking the app down, and starts over', async () => {
    const parse = vi.spyOn(krakenTradesImporter, 'parse').mockImplementation(() => {
      throw new Error('Bitcoin amount exceeds the supply.');
    });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const onClose = vi.fn();
      render(<ImportTradesDialog targets={targets} onConfirm={vi.fn()} onClose={onClose} />);
      upload(KRAKEN);
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('Could not read the file. Bitcoin amount exceeds the supply.');
      fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
      expect(screen.getByRole('button', { name: 'Choose CSV file' })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      upload(KRAKEN);
      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalled();
    } finally {
      parse.mockRestore();
      quiet.mockRestore();
    }
  });
});
