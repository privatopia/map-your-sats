// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportTradesDialog } from './ImportTradesDialog';

afterEach(cleanup);

// Synthetic Bisq 1 exports (German layout); IDs and txids are made up.
const HISTORY = [
  'Handels-ID,Datum/Zeit,Markt,Preis,Abweichung,Betrag in BTC,Betrag,Währung,Transaktionsgebühr,Handelsgebühr BTC,Handelsgebühr BSQ,Käufer-Kaution,Verkäufer-Kaution,Angebotstyp,Status',
  'SYNTHAAA,15.12.2026 14:03:21,BTC/EUR,90000.0000,2.50%,0.01,900,EUR,0.00002,,1.50,0.0015,0.0015,BTC kaufen,Abgeschlossen',
  'SYNTHCCC,13.12.2026 20:00:00,BTC/EUR,91000.0000,N/A,0.02,1820,EUR,0.00002,0.0003,,0.003,0.003,BTC kaufen,Abgebrochen',
].join('\n');
const PAYOUT = 'a'.repeat(63) + '3';
const TRANSACTIONS = [
  'Datum/Zeit,Handels-ID,Details,Adresse,Transaktions-ID,Betrag in BTC,Notiz,Bestätigungen',
  `15.12.2026 16:40:02,SYNTHAAA-00000000-0000-4000-8000-000000000001-196,Multisig payout,Erhalten mit: bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4,${PAYOUT},0.0115,,12`,
].join('\n');

const file = (text: string, name: string) => new File([text], name, { type: 'text/csv' });

describe('ImportTradesDialog with a Bisq trade history', () => {
  it('asks for the time zone, joins transactions.csv and suggests Bisq as counterparty', async () => {
    const confirm = vi.fn();
    render(
      <ImportTradesDialog
        targets={[{ id: 'wallet-bisq', label: 'Bisq wallet', kind: 'wallet' }]}
        onConfirm={confirm}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [file(HISTORY, 'tradeHistory.csv')] },
    });
    const zone = (await screen.findByLabelText('Time zone of the export')) as HTMLSelectElement;
    expect(zone.value).toBe('');
    expect(screen.queryByText(/rows chosen|row chosen/)).toBeNull();
    fireEvent.change(zone, { target: { value: 'Europe/Berlin' } });
    await screen.findByText(/1 of 2 rows chosen/);
    fireEvent.change(screen.getByTestId('trade-import-companion'), {
      target: { files: [file(TRANSACTIONS, 'transactions.csv')] },
    });
    await screen.findByText('transactions.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    const [drafts, target, extras] = confirm.mock.calls[0];
    expect(target).toMatchObject({ id: 'wallet-bisq', kind: 'wallet' });
    expect(drafts).toEqual([
      expect.objectContaining({
        source: 'bisq',
        kind: 'buy',
        sats: 1_000_000,
        occurredAt: '2026-12-15T13:03:21.000Z',
        txid: PAYOUT,
      }),
    ]);
    expect(extras.links.counterparty).toEqual({
      '': { to: 'new', name: 'Bisq', rampKind: 'p2p-online' },
    });
  });

  it('turns away transactions.csv chosen as the first file', async () => {
    render(<ImportTradesDialog targets={[]} onConfirm={vi.fn()} onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: { files: [file(TRANSACTIONS, 'transactions.csv')] },
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This is transactions.csv of Bisq. Choose its trade history first, then add this file.',
    );
  });
});
