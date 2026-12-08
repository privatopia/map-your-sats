// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { buildTradeLedger } from '../../../../Core/Workspace/Trades/ledger';
import { saveTrade, createVenueAccount } from '../../../../Core/Workspace/Trades/tradeEdits';
import { tradeNames } from '../../../../Core/Workspace/Trades/tradeExports';
import { setLocale } from '../../../i18n';
import { TradeEditor } from './TradeEditor';

afterEach(() => {
  cleanup();
  setLocale('en');
});

it('lets the user inspect the counterbooking and confirm or remove the direct transfer', () => {
  const id = (n: number) => '50000000-0000-4000-8000-' + String(n).padStart(12, '0');
  let initial = createWorkspace('Direct transfer', 'testnet4');
  for (const [i, name] of ['Venue A', 'Venue B'].entries()) {
    initial = createVenueAccount(initial, {
      id: id(i + 1),
      counterpartyId: id(i + 11),
      name,
      colors: { kyc: '#888888', noKyc: '#444444' },
    });
    initial = saveTrade(initial, {
      id: id(i + 21),
      accountId: id(i + 1),
      kind: i === 0 ? 'withdrawal' : 'deposit',
      sats: i === 0 ? 100000 : 90000,
      source: i === 0 ? 'bitvavo' : 'bitcoin-de',
      ...(i === 0 && { feeCurrency: 'BTC', feeAmount: 10000 }),
      occurredAt: '2024-01-02',
      externalRef: 'booking-' + i,
    });
  }
  function Editor() {
    const [workspace, setWorkspace] = useState(initial);
    const row = buildTradeLedger(workspace, undefined).rows.find((r) => r.id === id(21))!;
    return (
      <TradeEditor
        row={row}
        onClose={() => {}}
        editing={{
          workspace,
          active: true,
          provenance: undefined,
          names: tradeNames(workspace),
          onChange: setWorkspace,
          onOpenRecord: () => {},
        }}
      />
    );
  }
  setLocale('de');
  render(<Editor />);
  const select = screen.getByRole('combobox', { name: 'Direkter Transfer zwischen Börsenkonten' });
  const option = screen.getByRole('option', { name: /Venue B.*2024-01-02.*BTC.*booking-1/ });
  expect(option.textContent?.replace(/\s/g, '')).toMatch(/0,0009.*0,0001/);
  const confirm = screen.getByRole('button', { name: 'Direkten Transfer bestätigen' });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(select, { target: { value: id(22) } });
  fireEvent.click(confirm);
  expect(
    screen.queryByRole('combobox', { name: 'Direkter Transfer zwischen Börsenkonten' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Transferverknüpfung lösen' }));
  expect(
    screen.getByRole('combobox', { name: 'Direkter Transfer zwischen Börsenkonten' }),
  ).toBeTruthy();
});
