// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { addTradeDrafts } from '../../../../Core/Workspace/Trades/addTradeDrafts';
import {
  createVenueAccount,
  saveTrade,
  savePaymentAccount,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import type { LedgerCharts } from '../../../../Core/Workspace/Trades/ledgerQuery';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { setLocale, type Locale } from '../../../i18n';
import { PRIVATE_MASK, setPrivacyMode } from '../../../privacyMode';
import { HoldingsView } from './HoldingsView';
import { ImportTradesDialog } from './import/ImportTradesDialog';
import { TradeCharts } from './TradeCharts';
import { TradesWorkbenchView } from './TradesWorkbench';
import { btc, fiat } from './tradesView';

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
  setLocale('en');
  vi.unstubAllGlobals();
});

/** Everything a screenshot or a copied DOM could reveal: text and every attribute value. */
function revealed(root: Element = document.body) {
  const parts = [root.textContent ?? ''];
  for (const element of root.querySelectorAll('*'))
    for (const attribute of element.attributes) parts.push(attribute.value);
  return parts.join('\n');
}

/** Shown with privacy mode off, gone once it is turned on while the view stays mounted. */
function expectHiddenByPrivacyMode(values: string[], root?: () => Element) {
  const before = revealed(root?.());
  for (const value of values) expect(before, value).toContain(value);
  act(() => setPrivacyMode(true));
  const after = revealed(root?.());
  for (const value of values) expect(after, value).not.toContain(value);
  expect(after).toContain(PRIVATE_MASK);
}

const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACCOUNT = id(801);
const PAYMENT = id(802);
const VENUE_NAME = 'Synthetic Venue Alpha';
const BANK_NAME = 'Synthetic Bank Beta';
const IBAN_END = 'Q4X9';
const REPORTED_BANK_END = 'Z7K3';
const ADDRESS = 'tb1qsyntheticprivacyfixtureaddressxyz';
const BUY = { sats: 12_345_678, eur: 4567.89, ref: 'REF-PRIV-BUY' };
const SALE = { sats: 3_141_592, eur: 2718.28, ref: 'REF-PRIV-SALE' };
const OVERSOLD = { sats: 20_000_000, eur: 5555.55 };
// Sold beyond what remained after the first sale.
const UNCOVERED = OVERSOLD.sats - (BUY.sats - SALE.sats);

function ledgerWorkspace(): Workspace {
  let workspace = createVenueAccount(createWorkspace('Privacy fixture', 'testnet4'), {
    id: ACCOUNT,
    name: VENUE_NAME,
    counterpartyId: id(900),
    colors: { kyc: '#444444', noKyc: '#888888' },
  });
  workspace = savePaymentAccount(workspace, {
    id: PAYMENT,
    name: BANK_NAME,
    type: 'bank',
    ibanLast4: IBAN_END,
  });
  const trades: Trade[] = [
    {
      id: id(1),
      kind: 'buy',
      source: 'csv',
      occurredAt: '2022-01-10',
      sats: BUY.sats,
      fiatAmount: BUY.eur,
      fiatCurrency: 'EUR',
      externalRef: BUY.ref,
      paymentAccountId: PAYMENT,
      accountId: ACCOUNT,
    },
    {
      id: id(2),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2022-03-01',
      sats: SALE.sats,
      fiatAmount: SALE.eur,
      fiatCurrency: 'EUR',
      externalRef: SALE.ref,
      accountId: ACCOUNT,
    },
    {
      id: id(3),
      kind: 'withdrawal',
      occurredAt: '2022-04-01',
      sats: 1_000_000,
      address: ADDRESS,
      accountId: ACCOUNT,
    },
    {
      id: id(4),
      kind: 'fiat-deposit',
      occurredAt: '2022-05-01',
      sats: 0,
      fiatAmount: 1000,
      fiatCurrency: 'EUR',
      reportedBankLast4: REPORTED_BANK_END,
      accountId: ACCOUNT,
    },
    {
      id: id(5),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2022-06-01',
      sats: OVERSOLD.sats,
      fiatAmount: OVERSOLD.eur,
      fiatCurrency: 'EUR',
      accountId: ACCOUNT,
    },
  ];
  for (const trade of trades) workspace = saveTrade(workspace, trade);
  return workspace;
}

describe('privacy mode in Buys & sells', () => {
  for (const locale of ['en', 'de'] as Locale[])
    it(`hides amounts, prices, names and references in the ledger, tax years and FIFO steps (${locale})`, () => {
      setLocale(locale);
      render(
        <TradesWorkbenchView
          workspace={ledgerWorkspace()}
          shown
          active
          onChange={() => {}}
          onNotice={() => {}}
          onOpenRecord={() => {}}
        />,
      );
      fireEvent.click(
        screen.getByRole('button', {
          name: locale === 'en' ? 'Show FIFO step by step' : /Schritt für Schritt/,
        }),
      );
      expect(screen.getByRole('dialog')).toBeTruthy();
      expectHiddenByPrivacyMode([
        btc(BUY.sats, locale),
        btc(SALE.sats, locale),
        btc(OVERSOLD.sats, locale),
        btc(UNCOVERED, locale),
        fiat(BUY.eur, 'EUR', 2, locale),
        fiat(SALE.eur, 'EUR', 2, locale),
        fiat(OVERSOLD.eur, 'EUR', 2, locale),
        // The purchase price per BTC, in the ledger and in the FIFO steps.
        fiat((BUY.eur * 1e8) / BUY.sats, 'EUR', 0, locale),
        fiat((BUY.eur * 1e8) / BUY.sats, 'EUR', 2, locale),
        VENUE_NAME,
        BANK_NAME,
        REPORTED_BANK_END,
        ADDRESS,
        BUY.ref,
        SALE.ref,
      ]);
      // Structure stays readable: types and dates.
      expect(screen.getAllByText(locale === 'en' ? 'Buy' : 'Kauf').length).toBeGreaterThan(0);
      expect(revealed()).toContain(locale === 'en' ? '2022-01-10' : '10.01.2022');
    });

  it('hides the amounts, places and references of the tax year sales', () => {
    render(
      <TradesWorkbenchView
        workspace={ledgerWorkspace()}
        shown
        active
        onChange={() => {}}
        onNotice={() => {}}
        onOpenRecord={() => {}}
      />,
    );
    const sales = () => screen.getByRole('region', { name: 'Sales in the tax year' });
    expectHiddenByPrivacyMode(
      [btc(SALE.sats, 'en'), fiat(SALE.eur, 'EUR', 2, 'en'), VENUE_NAME, SALE.ref],
      sales,
    );
  });

  it('hides amounts and prices in the charts, including the hovered point', () => {
    const time = Date.parse('2024-01-10T10:00:00Z');
    const price = 43_210.98;
    const charts: LedgerCharts = {
      holdings: [{ time, value: BUY.sats / 1e8 }],
      trades: [{ time, value: price, kind: 'buy', id: 'trade-1' }],
      market: [],
      premiums: [{ time, value: 2.5, kind: 'buy', id: 'trade-1' }],
    };
    const { container } = render(<TradeCharts charts={charts} />);
    const priceChart = screen.getByRole('img', { name: /^Price per BTC:/ });
    fireEvent.pointerEnter(priceChart.querySelector('.trade-chart-hit')!.parentElement!);
    expect(
      priceChart.closest('figure')!.querySelector('.trade-chart-hover')?.textContent,
    ).toContain(fiat(price, 'EUR', 0, 'en'));
    // The price axis is labelled in thousands of euros.
    expect(revealed(container)).toMatch(/€\d+k/);
    expectHiddenByPrivacyMode(['0.12345678', fiat(price, 'EUR', 0, 'en')], () => container);
    expect(revealed(container)).not.toMatch(/€\d/);
    // Premiums reveal no amount and stay readable.
    const premiumChart = screen.getByRole('img', { name: /^Premium:/ });
    expect(premiumChart.textContent).toMatch(/\d%/);
    fireEvent.pointerEnter(premiumChart.querySelector('.trade-chart-hit')!.parentElement!);
    expect(
      premiumChart.closest('figure')!.querySelector('.trade-chart-hover')?.textContent,
    ).toContain('+2.5%');
  });

  it('hides payment account names and IBAN endings', () => {
    render(
      <TradesWorkbenchView
        workspace={ledgerWorkspace()}
        shown
        active
        onChange={() => {}}
        onNotice={() => {}}
        onOpenRecord={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Payment accounts' }));
    expect(screen.getByRole('dialog', { name: 'Payment accounts' })).toBeTruthy();
    expectHiddenByPrivacyMode([BANK_NAME, IBAN_END]);
  });

  it('hides balances and location names in Holdings', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    let workspace = createVenueAccount(createWorkspace('Privacy holdings', 'testnet4'), {
      id: ACCOUNT,
      name: VENUE_NAME,
      counterpartyId: id(900),
      colors: { kyc: '#111111', noKyc: '#222222' },
    });
    workspace = addTradeDrafts(
      workspace,
      [
        {
          kind: 'buy',
          sats: BUY.sats,
          fiatAmount: BUY.eur,
          fiatCurrency: 'EUR',
          occurredAt: '2024-01-17',
          source: 'fixture',
        },
      ],
      { accountId: ACCOUNT },
    ).workspace;
    render(<HoldingsView workspace={workspace} onLocationSelected={() => {}} />);
    expectHiddenByPrivacyMode([btc(BUY.sats, 'en'), VENUE_NAME]);
  });

  it('hides amounts, fees, references, the file name and destinations in the import preview', async () => {
    const kraken = `"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"
"TPRIV1","OPRIV1","XXBTZEUR","2024-01-15 14:30:00","buy","limit","40000","493.83","0.79","0.01234567","0","",""`;
    render(
      <ImportTradesDialog
        targets={[{ id: 'venue', label: VENUE_NAME, kind: 'venue' }]}
        onConfirm={vi.fn()}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: {
        files: [new File([kraken], 'synthetic-private-export.csv', { type: 'text/csv' })],
      },
    });
    await screen.findByText('493.83 EUR');
    expectHiddenByPrivacyMode([
      '493.83',
      '0.79 EUR',
      btc(1_234_567, 'en'),
      'TPRIV1',
      'synthetic-private-export.csv',
      VENUE_NAME,
    ]);
  });

  it('hides raw cells quoted in skip reasons and the type column name of a mapped file', async () => {
    render(
      <ImportTradesDialog
        targets={[{ id: 'venue', label: VENUE_NAME, kind: 'venue' }]}
        onConfirm={vi.fn()}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByTestId('trade-import-file'), {
      target: {
        files: [
          new File(
            [
              [
                'Datum;Vorgang;Menge mBTC;Betrag EUR;ID',
                '01.03.2024 10:00;Kauf;1,5;90,00;d-1',
                '04.03.2024 10:00;Sparplan;1;60,00;d-4',
                'PRIVDATE42;Kauf;1;60,00;d-5',
                '05.03.2024 10:00;"batch ""Client 42""";1;60,00;d-6',
              ].join('\n'),
            ],
            'bank.csv',
            { type: 'text/csv' },
          ),
        ],
      },
    });
    await screen.findAllByText(/Date "PRIVDATE42" not recognised/);
    const unmapped = () =>
      screen.getAllByText(/Type ".*" is not mapped/).map((element) => element.textContent);
    expect(unmapped().join()).toContain('"Sparplan"');
    expectHiddenByPrivacyMode(['PRIVDATE42', 'Value in Vorgang']);
    // The reason stays readable; only the quoted cell is masked.
    expect(
      screen.getAllByText(`Date "${PRIVATE_MASK}" not recognised`, { exact: false }),
    ).not.toHaveLength(0);
    expect(unmapped().join()).not.toContain('Sparplan');
    // A quoted cell that contains quotes is masked whole, from its first to its last quote.
    expect(unmapped().join()).not.toContain('Client 42');
    expect(unmapped().join()).not.toContain('batch');
  });
});
