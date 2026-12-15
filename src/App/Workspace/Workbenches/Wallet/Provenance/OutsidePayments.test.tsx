// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatBitcoinAmount } from '../../../../../Core/Formatting';
import { fiatPaymentsOf } from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import { importTradeDrafts } from '../../../../../Core/Workspace/Trades/addTradeDrafts';
import { withCurrentTaxSources } from '../../../../../Core/Workspace/Trades/currentTaxSources';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { setLocale } from '../../../../i18n';
import { OutsidePayments } from './OutsidePayments';
import { ARRIVED_AT, INFLOW, outsidePaymentsWorkspace, txid } from './OutsidePayments.test-helpers';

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
  it('keeps a conflicting Lightning match visible and explains why it left FIFO', () => {
    const tradeId = crypto.randomUUID();
    const workspace = outsidePaymentsWorkspace([{ status: 'matched', tradeId }]);
    const counterpartyId = crypto.randomUUID();
    const paymentHash = 'd'.repeat(64);
    const time = '2025-01-02T12:00:00Z';
    workspace.counterparties!.definitions.push({
      id: counterpartyId,
      rampKind: 'own-account',
      boxKind: 'lightning',
    });
    workspace.lightning = {
      ledgers: [
        {
          counterpartyId,
          entries: [{ id: 'one', kind: 'receipt', msat: 5000000, feeMsat: 0, time, paymentHash }],
        },
      ],
    };
    workspace.trades!.entries = [
      {
        id: tradeId,
        kind: 'buy',
        source: 'bank-match',
        fiatAmount: 500,
        fiatCurrency: 'EUR',
        sats: 5000,
        occurredAt: time,
        lightningEntry: { counterpartyId, entryId: 'one' },
      },
    ];
    const matched = withCurrentTaxSources(workspace);
    expect(matched.trades!.entries[0].source).toBe('bank-match');
    matched.trades!.entries.push({
      id: crypto.randomUUID(),
      source: 'river',
      kind: 'withdrawal',
      sats: 5000,
      occurredAt: time,
      paymentHash,
    });
    const conflict = withCurrentTaxSources(matched);
    expect(conflict.trades!.entries[0].source).toBeUndefined();
    renderSection(conflict);
    expect(
      screen.getByText(/transfer between your accounts.*does not count for tax/i),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Undo match/ })).toBeTruthy();
  });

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
    const next = withCurrentTaxSources(updates[0](workspace));
    expect(fiatPaymentsOf(next)[0].status).toBe('matched');
    expect(next.trades!.entries).toEqual([
      expect.objectContaining({ txid: INFLOW, source: 'bank-match', kind: 'buy' }),
    ]);
  });

  it('counts the imported purchase only when Bisq later reports the matched transaction', () => {
    const initial = outsidePaymentsWorkspace();
    const { updates } = renderSection(initial);
    fireEvent.click(screen.getByRole('button', { name: /This is it/ }));
    const matched = withCurrentTaxSources(updates[0](initial));
    expect(matched.trades!.entries[0].source).toBe('bank-match');
    const imported = importTradeDrafts(
      matched,
      {
        target: {},
        drafts: [
          {
            source: 'bisq',
            externalRef: 'synthetic-order',
            txid: INFLOW,
            kind: 'buy',
            sats: 980000,
            occurredAt: '2023-11-15T12:00:00Z',
          },
        ],
      },
      { colors: { kyc: '#444444', noKyc: '#777777' } },
    ).workspace;
    expect(withCurrentTaxSources(imported).trades!.entries.map((t) => t.source)).toEqual([
      undefined,
      'bisq',
    ]);
  });

  it('records a Bisq 1 purchase at the typed trade amount, never at the estimated deposit split', () => {
    const workspace = outsidePaymentsWorkspace([{ platform: 'Bisq 1' }]);
    // The payout carries the trade amount and the buyer's deposit: 1,116,000 sats.
    const inflow = workspace.chainData.transactions[INFLOW];
    workspace.chainData.transactions[INFLOW] = {
      ...inflow,
      vin: [{ ...inflow.vin[0], prevout: { ...inflow.vin[0].prevout!, value: 0.0112 } }],
      vout: [{ ...inflow.vout[0], value: 0.01116 }],
    };
    const { updates } = renderSection(workspace);
    const card = screen.getByTestId('outside-payment-candidate');
    const confirm = within(card).getByRole('button', { name: /This is it/ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const amount = within(card).getByLabelText('Trade amount in BTC, as Bisq shows it');
    // Above the payout, a decimal slip, too little deposit, then a valid deposit but 17.65 % premium.
    for (const value of ['0.02', '0.00097087', '0.01', '0.0085']) {
      fireEvent.change(amount, { target: { value } });
      expect(amount.getAttribute('aria-invalid')).toBe('true');
      expect(confirm.disabled).toBe(true);
      fireEvent.click(confirm);
      expect(updates).toHaveLength(0);
    }
    fireEvent.change(amount, { target: { value: '0.0096' } });
    expect(confirm.disabled).toBe(false);
    expect(within(card).getByText('+4.17 %')).toBeTruthy();
    expect(card.textContent).toContain(formatBitcoinAmount(156_000));
    expect(card.textContent).toContain(formatBitcoinAmount(-40_000));
    fireEvent.click(confirm);
    expect(updates).toHaveLength(1);
    const recorded = updates[0](workspace);
    const [trade] = withCurrentTaxSources(recorded).trades!.entries;
    const { matchedSats: _gross, ...legacyTrade } = recorded.trades!.entries[0];
    const legacy = { ...recorded, trades: { ...recorded.trades!, entries: [legacyTrade] } };
    const reopened = withCurrentTaxSources(legacy);
    expect(reopened.trades!.entries[0]).toMatchObject({
      source: 'bank-match',
      sats: 960000,
      taxEvidence: { observedSats: 1116000 },
    });
    expect(withCurrentTaxSources(reopened)).toBe(reopened);
    const missing = withCurrentTaxSources({
      ...legacy,
      wallets: { ...legacy.wallets, definitions: [] },
    });
    expect(missing.trades!.entries[0].source).toBeUndefined();
    const restored = withCurrentTaxSources({ ...missing, wallets: legacy.wallets });
    expect(restored.trades).toEqual(reopened.trades);
    const changed = structuredClone(restored);
    changed.chainData.transactions[INFLOW].vout[0].value = 0.012;
    expect(withCurrentTaxSources(changed).trades!.entries[0].source).toBeUndefined();
    expect(trade.source).toBe('bank-match');
    expect(trade).toMatchObject({ txid: INFLOW, kind: 'buy', sats: 960_000 });
    // EUR 500 at EUR 50,000 is 1,000,000 sats: 960,000 sats is a premium of 4.17 %.
    expect(trade.premiumPercent).toBeCloseTo(4.17, 2);
  });

  it('restores legacy Bisq matches at the rounded deposit boundary', () => {
    const tradeId = crypto.randomUUID();
    const workspace = outsidePaymentsWorkspace([
      { platform: 'Bisq 1', status: 'matched', tradeId },
    ]);
    const payout = workspace.chainData.transactions[INFLOW];
    payout.vin[0].prevout!.value = 0.0112;
    payout.vout[0].value = 0.01116002;
    // The matcher rounds the net once. Reversing the calculation loses a sat here.
    workspace.trades!.entries = [
      {
        id: tradeId,
        txid: INFLOW,
        source: 'bank-match',
        kind: 'buy',
        fiatAmount: 500,
        fiatCurrency: 'EUR',
        sats: 970437,
      },
    ];
    expect(withCurrentTaxSources(workspace).trades!.entries[0].source).toBe('bank-match');
    workspace.trades!.entries[0].sats = 970438;
    expect(withCurrentTaxSources(workspace).trades!.entries[0].source).toBeUndefined();
  });

  it.each([250, undefined])(
    'accounts for both Bisq taker fees at the deposit floor with vsize %s',
    (vsize) => {
      const workspace = outsidePaymentsWorkspace([
        { platform: 'Bisq 1', direction: 'received', amount: 25 },
      ]);
      const funding = workspace.chainData.transactions[INFLOW];
      // Our 980,000 sats less 899,000 change fund the sale (50,000), deposit (30,000)
      // and two 500-sat fees. Escrow holds the payout fee and the buyer's 30,000 sats too.
      workspace.chainData.transactions[txid(2)] = {
        txid: txid(2),
        vsize,
        vin: [
          { txid: INFLOW, vout: 0 },
          { txid: txid(3), vout: 0, prevout: { ...funding.vin[0].prevout!, value: 0.0003 } },
        ],
        vout: [
          { n: 0, value: 0.001105, scriptPubKey: { hex: `0020${'aa'.repeat(32)}` } },
          { ...funding.vout[0], n: 1, value: 0.00899 },
        ],
        status: { kind: 'confirmed', blockHeight: 818_001, blocktime: ARRIVED_AT / 1000 + 600 },
      };
      const { updates } = renderSection(workspace);
      const card = screen.getByTestId('outside-payment-candidate');
      const amount = within(card).getByLabelText(/Trade amount in BTC/);
      const confirm = within(card).getByRole('button', { name: /This is it/ }) as HTMLButtonElement;
      // One sat more than both fees cannot be attributed to mining.
      fireEvent.change(amount, { target: { value: '0.00049999' } });
      expect(confirm.disabled).toBe(true);
      fireEvent.change(amount, { target: { value: '0.0005' } });
      expect(card.textContent).toContain(formatBitcoinAmount(30_000));
      expect(confirm.disabled).toBe(false);
      fireEvent.click(confirm);
      expect(updates[0](workspace).trades!.entries[0]).toMatchObject({
        kind: 'sell',
        sats: 50_000,
        premiumPercent: 0,
        txid: txid(2),
      });
    },
  );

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

  it('does not send a non-EUR payment to a price import that only stores EUR', () => {
    renderSection(outsidePaymentsWorkspace([{ currency: 'USD' }]));
    expect(screen.getByText(/Only EUR price history can be loaded so far/)).toBeTruthy();
    expect(screen.queryByText(/Load or import a price file/)).toBeNull();
    expect(screen.queryByTestId('outside-payment-candidate')).toBeNull();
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

  it('shows every row of a long paste page by page and ticks only the rows shown', () => {
    const workspace = outsidePaymentsWorkspace([]);
    const { updates } = renderSection(workspace);
    fireEvent.click(screen.getByRole('button', { name: /Paste rows/ }));
    const dialog = screen.getByRole('dialog');
    const lines = Array.from({ length: 501 }, (_, index) => `2024-03-15\t-${index + 1}.00\tEUR`);
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Rows from online banking/ }), {
      target: { value: lines.join('\n') },
    });
    expect(within(dialog).getByText('Rows 1 to 500 of 501')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tick the 500 rows shown' }));
    expect(within(dialog).getByText('501 rows · 500 ticked')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next rows' }));
    expect(within(dialog).getByText('Rows 501 to 501 of 501')).toBeTruthy();
    const last = within(dialog).getByRole('checkbox', { name: /Paid €501.00 on 2024-03-15/ });
    expect((last as HTMLInputElement).checked).toBe(false);
    fireEvent.click(last);
    fireEvent.click(within(dialog).getByRole('button', { name: /Save 501 ticked/ }));
    expect(fiatPaymentsOf(updates[0](workspace))).toHaveLength(501);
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
