// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fiatPaymentsOf } from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { setLocale } from '../../../../i18n';
import { OutsidePayments } from './OutsidePayments';
import { INFLOW, outsidePaymentsWorkspace } from './OutsidePayments.test-helpers';

afterEach(() => {
  cleanup();
  setLocale('en');
});

function renderSection(workspace: Workspace) {
  const updates: ((workspace: Workspace) => Workspace)[] = [];
  const notices: string[] = [];
  const opened: string[][] = [];
  render(
    <OutsidePayments
      editing={{
        workspace,
        result: computeProvenance(workspace),
        active: true,
        busy: false,
        onChange: (update) => updates.push(update),
        onNotice: (message) => notices.push(message),
        onOpenRecord: (ids) => opened.push(ids),
      }}
    />,
  );
  return { updates, notices, opened };
}

describe('Outside payments in Provenance', () => {
  it('lists the candidate with its reasons and confirms it as one edit', () => {
    const workspace = outsidePaymentsWorkspace();
    const { updates, notices } = renderSection(workspace);
    const card = screen.getByTestId('outside-payment-candidate');
    expect(within(card).getByText(/inside the RoboSats band/)).toBeTruthy();
    expect(within(card).getByText(/Arrived 2 h after the payment/)).toBeTruthy();
    expect(within(card).getByText('Only arrival that fits this payment')).toBeTruthy();
    expect(
      screen.getByText(/this payment is a record only and does not count for tax/),
    ).toBeTruthy();
    expect(updates).toHaveLength(0);
    fireEvent.click(within(card).getByRole('button', { name: /This is it/ }));
    expect(updates).toHaveLength(1);
    expect(notices).toEqual(['Matched. The purchase is recorded on this transaction.']);
    const next = updates[0](workspace);
    expect(fiatPaymentsOf(next)[0].status).toBe('matched');
    expect(next.trades!.entries).toEqual([
      expect.objectContaining({ txid: INFLOW, source: 'bank-match', kind: 'buy' }),
    ]);
  });

  it('rejects a candidate as one edit', () => {
    const workspace = outsidePaymentsWorkspace();
    const { updates } = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Not this one/ }));
    expect(updates).toHaveLength(1);
    expect(fiatPaymentsOf(updates[0](workspace))[0].rejectedCandidates).toEqual([`btc:${INFLOW}`]);
  });

  it('shows a matched payment with Undo match as one edit', () => {
    const workspace = outsidePaymentsWorkspace();
    const first = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /This is it/ }));
    const matched = first.updates[0](workspace);
    cleanup();
    const { updates, notices } = renderSection(matched);
    expect(screen.getByText(/It counts for tax as a purchase at this amount/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Undo match/ }));
    expect(updates).toHaveLength(1);
    expect(notices).toEqual([
      'Match undone. The trade was removed and RoboSats seller is no longer the sender.',
    ]);
    const undone = updates[0](matched);
    expect(undone.trades!.entries).toEqual([]);
    expect(fiatPaymentsOf(undone)[0].status).toBe('open');
  });

  it('says so when no price history is loaded and never scores', () => {
    const workspace = outsidePaymentsWorkspace();
    workspace.view = { ...workspace.view, prices: undefined };
    renderSection(workspace);
    expect(screen.getByText(/This workspace has no EUR price history/)).toBeTruthy();
    expect(screen.queryByTestId('outside-payment-candidate')).toBeNull();
    expect(screen.getByText('No price')).toBeTruthy();
  });

  it('adds a payment typed in the form', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates } = renderSection(workspace);
    expect(screen.getByText(/No outside payments yet/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('outside-payments-add'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2024-03-15' } });
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '1.250,50' } });
    fireEvent.change(within(dialog).getByLabelText('Platform'), { target: { value: 'Peach' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add payment' }));
    expect(updates).toHaveLength(1);
    expect(fiatPaymentsOf(updates[0](workspace))).toEqual([
      expect.objectContaining({
        date: '2024-03-15',
        amount: 1250.5,
        currency: 'EUR',
        direction: 'paid',
        platform: 'Peach',
        source: 'manual',
        status: 'open',
      }),
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps an invalid form open with the reason', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates } = renderSection(workspace);
    fireEvent.click(screen.getByTestId('outside-payments-add'));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: 'abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add payment' }));
    expect(updates).toHaveLength(0);
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Enter a positive amount with at most two decimals.',
    );
  });

  it('saves only the ticked pasted rows, without the statement text unless kept', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates, notices } = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Paste rows/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Rows from online banking/ }), {
      target: {
        value:
          '2024-03-15\t-500.00\tEUR\tRoboSats seller DE89370400440532013000\n2024-03-16\t-42.00\tEUR\tGroceries',
      },
    });
    expect(within(dialog).getByText(/2 rows/)).toBeTruthy();
    // The IBAN never reaches the preview.
    expect(dialog.querySelector('table')!.textContent).not.toContain('DE89370400440532013000');
    expect(dialog.querySelector('table')!.textContent).toContain('RoboSats seller [IBAN]');
    const save = within(dialog).getByRole('button', { name: /ticked/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Paid €500.00 on 2024-03-15/ }));
    fireEvent.click(save);
    expect(updates).toHaveLength(1);
    expect(notices).toEqual(['1 payment saved.']);
    const saved = fiatPaymentsOf(updates[0](workspace));
    expect(saved).toEqual([
      expect.objectContaining({
        date: '2024-03-15',
        amount: 500,
        direction: 'paid',
        source: 'paste',
        status: 'open',
      }),
    ]);
    expect(saved[0].note).toBeUndefined();
  });

  it('saves two alike ticked rows of one paste as two payments', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates, notices } = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Paste rows/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Rows from online banking/ }), {
      target: { value: '2024-03-15\t-100.00\tEUR\n2024-03-15\t-100.00\tEUR' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tick all' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /2 ticked/ }));
    expect(notices).toEqual(['2 payments saved.']);
    expect(fiatPaymentsOf(updates[0](workspace))).toHaveLength(2);
  });

  it('keeps the statement text as note when asked', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates } = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Paste rows/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Rows from online banking/ }), {
      target: { value: '2024-03-15\t-500.00\tEUR\tTrade with Alice' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Paid €500.00 on 2024-03-15/ }));
    fireEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Keep the statement text as note' }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: /ticked/ }));
    expect(fiatPaymentsOf(updates[0](workspace))[0].note).toBe('Trade with Alice');
  });

  it('reads a bank file and marks rows already saved', async () => {
    const workspace = outsidePaymentsWorkspace([
      { date: '2024-03-15', amount: 500, source: 'mapped', status: 'open' },
    ]);
    renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Import bank file/ }));
    const dialog = screen.getByRole('dialog');
    const csv =
      'Buchungsdatum;Betrag;Verwendungszweck;IBAN\n15.03.2024;-500,00;RoboSats;DE89370400440532013000\n16.03.2024;-42,00;Groceries;DE89370400440532013000\n';
    const file = new File([csv], 'statement.csv', { type: 'text/csv' });
    fireEvent.change(within(dialog).getByTestId('outside-payments-file'), {
      target: { files: [file] },
    });
    expect(await within(dialog).findByText(/Format not recognised/)).toBeTruthy();
    expect(within(dialog).getByText(/1 already saved/)).toBeTruthy();
    expect(dialog.textContent).not.toContain('DE89370400440532013000');
  });

  it('shows German copy', () => {
    setLocale('de');
    renderSection(outsidePaymentsWorkspace());
    expect(screen.getByRole('button', { name: /Das ist sie/ })).toBeTruthy();
    expect(screen.getByText(/innerhalb der Spanne von RoboSats/)).toBeTruthy();
    expect(screen.getByText('Externe Zahlungen (1)')).toBeTruthy();
  });

  it('has German for every text of the section', async () => {
    const maps = await Promise.all([
      import('../../../../germanTranslations'),
      import('../../../../taxTranslations'),
      import('../../../../workspaceTranslations'),
      import('../../../../liquidTranslations'),
      import('../../../../lightningTranslations'),
      import('../../../../lightningImporterTranslations'),
      import('../../../../publicChainTranslations'),
      import('../../../../importedNotesTranslations'),
      import('../../../../bisqTranslations'),
      import('../../../../outsidePaymentsTranslations'),
    ]);
    const known = new Set(maps.flatMap((map) => Object.values(map).flatMap((m) => Object.keys(m))));
    const texts = new Set<string>();
    for (const name of [
      'OutsidePayments.tsx',
      'OutsidePaymentsForm.tsx',
      'OutsidePaymentsImport.tsx',
      'OutsidePaymentsText.ts',
    ]) {
      const source = readFileSync(
        `src/App/Workspace/Workbenches/Wallet/Provenance/${name}`,
        'utf8',
      );
      for (const call of source.matchAll(/\bt\(\s*([^()]*?)(?:,\s*\{|\))/gs))
        for (const literal of call[1]
          .replace(/[!=]==\s*'[^']*'/g, '')
          .matchAll(/'((?:[^'\\]|\\.)+)'|"([^"]+)"/g))
          texts.add((literal[1] ?? literal[2]).replace(/\\'/g, "'"));
    }
    // Reader messages and the engine's labels the section shows.
    for (const message of [
      'Date not recognised',
      'Not a camt.053 bank statement.',
      'Reversal of an earlier booking',
      'Within a day of the payment',
      'Round fiat amount',
      'L-BTC: no P2P platform pays out on Liquid',
      'Paid into a script output, like an escrow deposit',
      'Unknown platform',
    ])
      texts.add(message);
    expect(texts.size).toBeGreaterThan(80);
    expect([...texts].filter((text) => !known.has(text) && /[a-z]{2}/.test(text))).toEqual([]);
  });
});
