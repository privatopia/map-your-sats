// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../../i18n';
import type { WorkspaceController } from '../../../useWorkspace';
import { FilterChips, FilterFields } from '../Filters/GraphFilterControls';
import { GlobalAddressSearch } from '../GlobalAddressSearch';
import type { CompactRecords } from './explorerContract';
import { GraphTranslationProvider, TransactionGraphExplorer } from './vendor';
import { GraphLegend } from './vendor/components/viz/graph/GraphLegend';
import { GraphToolbar } from './vendor/components/viz/graph/GraphToolbar';
import { provenanceExplorerLegend } from './adapter/provenanceStyleProvider';

const noop = () => {};
const translate = (source: string) => t(source);

/** The visible text and accessible names under `root`, for finding English left behind. */
function copyOf(root: HTMLElement) {
  const names = [...root.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap((el) =>
    ['aria-label', 'title', 'placeholder'].map((name) => el.getAttribute(name) ?? ''),
  );
  return [root.textContent ?? '', ...names].join('\n');
}

const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const records: CompactRecords = {
  nodes: [
    {
      id: 'booking:1',
      kind: 'booking',
      reference: 'booking:1',
      label: 'Withdrawal',
      translateLabel: true,
      detail: 'CSV · 2024-03-01',
      question: 'Enter the date',
      sats: 100_000,
    },
    {
      id: 'address:1',
      kind: 'address',
      reference: 'addr:' + ADDRESS,
      label: ADDRESS,
      detail: 'Checked {date}',
      detailValues: { date: '2024-03-02' },
      balanceAt: '2024-03-02T10:00:00Z',
      question: 'Who owns this withdrawal address?',
      sats: 5_000,
    },
  ],
  links: [{ from: 'booking:1', to: 'address:1', label: 'Address on booking' }],
};

function Graph({ language }: { language: string }) {
  return (
    <GraphTranslationProvider translate={translate} language={language}>
      <GraphToolbar
        compact
        onLayoutChange={noop}
        onShowRecords={noop}
        nodeCount={0}
        maxNodes={200}
        hiddenCount={0}
        canUndo={false}
        fingerprintMode={false}
        edgeMode="provenance"
        hasProvenance
        onToggleFingerprint={noop}
        onCycleEdgeMode={noop}
        onUndo={noop}
        onReset={noop}
        onZoomIn={noop}
        onZoomOut={noop}
        onFitView={noop}
        isFullscreen={false}
        onToggleFullscreen={noop}
        annotateMode={false}
        onToggleAnnotateMode={noop}
        findConnectionOpen={false}
        selectMode={false}
        onToggleSelectMode={noop}
      />
      <GraphLegend
        fingerprintMode={false}
        changeOutputs={new Set()}
        provenanceLegend={provenanceExplorerLegend('light', true)}
        defaultOpen
      />
    </GraphTranslationProvider>
  );
}

const ENGLISH = [
  'Timeline',
  'Compact',
  'Fit',
  'Legend',
  'Coin origin: lines and borders',
  'Outside wallets',
  'Mixed',
  'Lines',
  'Badges',
  'Dashed: origin partly unknown',
  'Dotted: your unknown wallet',
  'Thicker: more bitcoin',
  'Payment received',
  'Payment sent',
  'KYC and noKYC combined',
  'Your unknown wallet',
];

describe('Transaction view in German', () => {
  beforeEach(() => setLocale('de'));
  afterEach(() => {
    cleanup();
    setLocale('en');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the graph toolbar and legend without English copy', () => {
    render(<Graph language="de" />);
    for (const text of ENGLISH) expect(screen.queryByText(text)).toBeNull();
    expect(screen.getByRole('button', { name: 'Kompakt' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Zeitachse' })).toBeTruthy();
    expect(screen.getByText('Einpassen')).toBeTruthy();
    expect(screen.getByText('Herkunft der Coins: Linien und Rahmen')).toBeTruthy();
    expect(screen.getByText('Gemischt')).toBeTruthy();
    expect(screen.getByText('Zahlung erhalten')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Markierungen' })).toBeTruthy();
  });

  it('follows a language switch', () => {
    const view = render(<Graph language="de" />);
    expect(screen.getByRole('button', { name: /Legende/ })).toBeTruthy();
    setLocale('en');
    view.rerender(<Graph language="en" />);
    expect(screen.getByRole('button', { name: /Legend/ })).toBeTruthy();
    expect(screen.getByText('Payment received')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Legend/ }));
    expect(screen.queryByText('Payment received')).toBeNull();
  });

  it('counts records and scanned transactions in German', () => {
    render(
      <GraphTranslationProvider translate={translate} language="de">
        <GraphToolbar
          compact
          onLayoutChange={noop}
          onShowRecords={noop}
          recordCount={3}
          contextTransactions={12}
          nodeCount={0}
          maxNodes={200}
          hiddenCount={0}
          canUndo={false}
          fingerprintMode={false}
          edgeMode="provenance"
          hasProvenance
          onToggleFingerprint={noop}
          onCycleEdgeMode={noop}
          onUndo={noop}
          onReset={noop}
          onZoomIn={noop}
          onZoomOut={noop}
          onFitView={noop}
          isFullscreen={false}
          onToggleFullscreen={noop}
          annotateMode={false}
          onToggleAnnotateMode={noop}
          findConnectionOpen={false}
          selectMode={false}
          onToggleSelectMode={noop}
        />
      </GraphTranslationProvider>,
    );
    expect(screen.getByText('12 geprüfte Transaktionen')).toBeTruthy();
    const records = screen.getByRole('button', { name: '3 Einträge' });
    expect(records.getAttribute('title')).toBe('Einträge aus diesem Arbeitsbereich zeigen');
    expect(copyOf(document.body)).not.toMatch(/scanned|records|Show records/);
  });

  it('shows Compact records and their filter in German', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    // jsdom does no layout: give the explorer's viewport a size so the canvas renders
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 700,
      width: 1000,
      height: 700,
      toJSON: () => ({}),
    });
    const fetcher = { getTransaction: vi.fn(), getTxOutspends: vi.fn(async () => []) };
    const { container } = render(
      <GraphTranslationProvider translate={translate} language="de">
        <TransactionGraphExplorer
          fetcher={fetcher}
          network="mainnet"
          rootTxids={[]}
          compactRecords={records}
          initialCompact
        />
      </GraphTranslationProvider>,
    );
    const filter = await screen.findByRole('combobox', { name: 'Einträge in Kompakt filtern' });
    expect(
      within(filter)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Alle Einträge',
      'Adressen mit offenen Fragen',
      'Adressen mit BTC bei der letzten Prüfung',
    ]);
    const board = await waitFor(() => {
      const group = container.querySelector<SVGGElement>('.cgx-records');
      expect(group?.querySelector('[data-record-kind="address"]')).toBeTruthy();
      return group!;
    });
    expect(board.getAttribute('aria-label')).toBe('Einträge im Arbeitsbereich');
    const address = board.querySelector('[data-record-kind="address"]')!;
    expect(address.getAttribute('aria-label')).toContain('Geprüft am 2024-03-02');
    expect(address.getAttribute('aria-label')).toContain('Wem gehört diese Auszahlungsadresse?');
    const copy = copyOf(board as unknown as HTMLElement);
    expect(copy).toContain('Auszahlung');
    for (const english of [
      'Withdrawal',
      'Checked',
      'Who owns',
      'Enter the date',
      'Address on booking',
      'On-chain',
      'Workspace records',
    ])
      expect(copy).not.toContain(english);
  });

  it('reports a finished balance check in German', () => {
    const workspace = {
      activeWorkspace: { chainData: { addressBalances: {}, addressUtxos: {} } },
      statementPaths: {},
      globalScan: {
        busy: false,
        ready: true,
        run: noop,
        cancel: noop,
        failed: [],
        message: {
          text: 'Updated {updated} of {total} address balances.',
          values: { updated: 2, total: 3 },
        },
      },
    } as unknown as WorkspaceController;
    render(<GlobalAddressSearch workspace={workspace} show={noop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adressguthaben' }));
    expect(screen.getByRole('status').textContent).toBe('2 von 3 Adressguthaben aktualisiert.');
  });

  it('renders the entity filter fields without English copy', () => {
    render(
      <FilterFields
        filters={{}}
        onChange={noop}
        wallets={[{ id: 'w1', name: 'Savings' }]}
        tags={[{ id: 't1', name: 'Exchange' }]}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Filter nach Objekttyp' })).toBeTruthy();
    const copy = copyOf(document.body);
    for (const english of [
      'Entity type',
      'All types',
      'Any label state',
      'Wallet membership',
      'Loaded spend evidence',
      'Funding data',
      'No limit',
      'Bookmarked only',
      'not proof of ownership',
    ])
      expect(copy).not.toContain(english);
  });

  it('names applied filters in German and removes the chosen one', () => {
    let filters: Parameters<typeof FilterChips>[0]['filters'] = {
      kind: 'transaction',
      label: 'labeled',
      focus: { id: 'tx:a', hops: 2 },
    };
    render(<FilterChips filters={filters} onChange={(next) => (filters = next)} />);
    const copy = copyOf(document.body);
    for (const english of ['Type:', 'Transactions', 'Has a label', 'from selection', 'Remove'])
      expect(copy).not.toContain(english);
    fireEvent.click(screen.getByRole('button', { name: /Typ/ }));
    expect(filters).toEqual({ label: 'labeled', focus: { id: 'tx:a', hops: 2 } });
  });

  it('has German copy for the Flow toolbar, Entities and Inspector', () => {
    for (const source of [
      'Pan',
      'Select',
      'Connections',
      'Address balances',
      'Saved for later',
      'Synthetic data only',
      'Watch-only · this browser',
      'Watch-only · your node',
      'No selection',
      'Scan',
      'A closer look',
      'Scan loaded data',
      'Look up a transaction or address to see its connections in Compact.',
    ])
      expect(t(source), source).not.toBe(source);
    expect(t('Watch-only · {type}', { type: 'P2WPKH' })).toBe('Lesemodus · P2WPKH');
    expect(t('Address balances ({count} funded)', { count: 2 })).toBe(
      'Adressguthaben (2 mit Guthaben)',
    );
  });
});
