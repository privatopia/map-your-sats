import { liquidSwaps } from '../../../../Core/Workspace/Trades/liquidSwapTrades';
import { LiquidSwapSales, swapTradeReceipts } from './LiquidSwapSales';
import { TaxEventSuggestions } from './TaxEventSuggestions';
import { lightningPaymentsOutsideFifo } from '../../../../Core/Workspace/Trades/lightningPaymentTrades';
import { withCurrentTaxSources } from '../../../../Core/Workspace/Trades/currentTaxSources';
import { countTradeForTax } from '../../../../Core/Workspace/Trades/taxSources';
import { useTranslation, useLocale } from '../../../i18n';
import { isBtcCredit, isFiatMovement } from '../../../../Core/Workspace/Trades/tradeKinds';
import {
  Fragment,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  Landmark,
  Link2,
  Plus,
  Wallet as WalletIcon,
  Paperclip,
} from 'lucide-react';
import { download } from '../../../../Core/Browser/download';
import {
  RAMP_KIND_NAMES,
  RAMP_KINDS,
} from '../../../../Core/Workspace/Counterparties/rampProfiles';
import {
  buildTradeLedger,
  nextMissing,
  seriesPriceAt,
  type KycGroup,
  type LedgerRow,
  type PriceAt,
} from '../../../../Core/Workspace/Trades/ledger';
import {
  filterLedger,
  ledgerCharts,
  ledgerKpis,
  sortLedger,
  type LedgerFilters,
  type LedgerSortKey,
} from '../../../../Core/Workspace/Trades/ledgerQuery';
import { soldOverOneYearSats } from '../../../../Core/Workspace/Trades/germanFifo';
import { computeLedgerLots, fifoInputRows } from '../../../../Core/Workspace/Trades/ledgerLots';
import { ledgerFifoSteps } from '../../../../Core/Workspace/Trades/fifoSteps';
import {
  countsForTax,
  eurValueQuestions,
  uncoveredSales,
} from '../../../../Core/Workspace/Trades/pooledFifo';
import {
  acknowledgeUncoveredSale,
  answerEurValues,
  createVenueAccount,
  enterCoveringPurchase,
  removePaymentAccount,
  savePaymentAccount,
  saveTrade,
  setCostBasisMethod,
  setSentToSomeoneElse,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import {
  exportBip329Rates,
  exportDaliRp2,
  exportKassiberCsv,
  exportLedgerCsv,
  fiatFee,
  tradeNames,
} from '../../../../Core/Workspace/Trades/tradeExports';
import {
  PAYMENT_ACCOUNT_TYPES,
  type CostBasisMethod,
  type PaymentAccountType,
  type Trade,
} from '../../../../Core/Workspace/Trades/tradeRecords';
import { venueAccountSummaries } from '../../../../Core/Workspace/Trades/venueAccounts';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { InfoButton } from '../../../Controls/Display/InfoButton';
import { AnchoredPopover } from '../../../Controls/AnchoredPopover';
import { BlackBoxKindIcon } from '../../../Controls/Display/blackBoxKind';
import { ProvenanceStatusBadge } from '../../../Controls/Display/ProvenanceStatusBadge';
import { PROVENANCE_CLASS_COLORS } from '../../../Controls/Display/provenanceStatus';
import type { WorkspaceController } from '../../useWorkspace';
import { useWorkspaceProvenance } from '../../useWorkspaceProvenance';
import { GermanFifoYearsOverview } from './GermanFifoYearsOverview';
import { FifoStepsDialog } from './FifoStepsDialog';
import type { TradesSection } from '../../../../Core/Workspace/view';
import { germanDate } from '../../../../Core/Workspace/Trades/lots';
import { SaleProfitChart } from './SaleProfitChart';
import { TradeCharts } from './TradeCharts';
import { TradeImportAction } from './TradeImportAction';
import { LightningPaymentHint } from './LightningPaymentHint';
import { PRICE_SOURCE_NAMES, TradePrices } from './TradePrices';
import { workspacePriceSeries } from '../../../../Core/Workspace/Trades/prices/priceCache';
import { TradeEditor, type TradeEditing } from './TradeEditor';
import {
  KIND_NAMES,
  METHOD_NAMES,
  PAYMENT_TYPE_NAMES,
  displayDay,
  issueSummary,
  percent,
  todayDate,
  tradeDateText,
} from './tradesView';
import { useTradesFormat } from './useTradesFormat';
import './trades-workbench.css';
import {
  bitcoinWalletViews,
  hasBitcoinWallets,
} from '../../../../Core/Workspace/Wallets/walletViews';

export interface TradesWorkbenchViewProps {
  workspace: Workspace;
  bookingRequest?: { workspaceId: string; id: string };
  /** Derive the ledger only while the view is shown. */
  shown: boolean;
  /** Accepts edits (not locking, not previewing a tour). */
  active: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
  onOpenRecord: (ids: string[]) => void;
  /** Stores a market price series; not an undo step. Without it prices cannot be refreshed. */
  onPrices?: (update: (workspace: Workspace) => Workspace) => void;
  /** Stores presentation such as collapsed sections; not an undo step. Without it the
   * sections remember their state only while the view is mounted. */
  onView?: (update: (workspace: Workspace) => Workspace) => void;
  /** Market price per BTC on a date. Defaults to the workspace's cached EUR price series. */
  priceAt?: PriceAt;
  /** Shows every own account, with recorded balances, in Provenance. */
  onOpenBlackBoxes?: () => void;
  /** Shows the outside payments (bank transfers for P2P trades) in Provenance. */
  onOpenOutsidePayments?: () => void;
}

interface Template {
  label: string;
  trade: (context: { cash?: string; account?: string }) => Omit<Trade, 'id'>;
  needsAccount?: boolean;
}

const TEMPLATES: Template[] = [
  {
    label: 'Cash meetup buy',
    trade: ({ cash }) => ({
      kind: 'buy',
      method: 'cash',
      occurredAt: todayDate(),
      paymentAccountId: cash,
    }),
  },
  {
    label: 'P2P online buy',
    trade: () => ({ kind: 'buy', method: 'sepa', occurredAt: todayDate() }),
  },
  {
    label: 'Buy on a venue account',
    needsAccount: true,
    trade: ({ account }) => ({
      kind: 'buy',
      method: 'sepa',
      occurredAt: todayDate(),
      accountId: account,
    }),
  },
  {
    label: 'Cash sale',
    trade: ({ cash }) => ({
      kind: 'sell',
      method: 'cash',
      occurredAt: todayDate(),
      paymentAccountId: cash,
    }),
  },
  {
    label: 'Withdrawal from a venue account',
    needsAccount: true,
    trade: ({ account }) => ({ kind: 'withdrawal', occurredAt: todayDate(), accountId: account }),
  },
];

const KYC_GROUP_NAMES: Record<KycGroup, string> = {
  kyc: 'KYC',
  nokyc: 'noKYC',
  mixed: 'Mixed',
  unknown: 'Unknown',
};

type ExportFormat = 'csv' | 'kassiber' | 'dali' | 'bip329';
const EXPORTS: { id: ExportFormat; label: string; detail: string }[] = [
  { id: 'csv', label: 'Ledger (CSV)', detail: 'Every column, payment accounts by name only.' },
  { id: 'kassiber', label: 'Kassiber (CSV)', detail: 'Generic import columns.' },
  { id: 'dali', label: 'dali-rp2 manual (3 CSV files)', detail: 'In, out and intra files.' },
  {
    id: 'bip329',
    label: 'BIP-329 rates (JSONL)',
    detail: 'Rate and fair value of linked transactions.',
  },
];

const SORTABLE: { key: LedgerSortKey; label: string; numeric?: boolean }[] = [
  { key: 'status', label: 'Status' },
  { key: 'date', label: 'Date' },
  { key: 'kind', label: 'Type' },
  { key: 'sats', label: 'BTC', numeric: true },
  { key: 'fiat', label: 'Fiat', numeric: true },
  { key: 'fee', label: 'Fee', numeric: true },
  { key: 'price', label: 'Price', numeric: true },
  { key: 'premium', label: 'Premium', numeric: true },
];

function StatusMarker({ row }: { row: LedgerRow }) {
  const t = useTranslation();
  if (row.issues.length)
    return (
      <span className="trade-marker is-missing" title={issueSummary(row)}>
        ?
      </span>
    );
  if (row.warnings.length)
    return (
      <span
        className="trade-marker is-warning"
        title={t('The type does not match the linked transaction')}
      >
        !
      </span>
    );
  return row.link === 'transaction' ? (
    <Link2 size={13} className="trade-link-icon" aria-label={t('Linked to a transaction')} />
  ) : (
    <Landmark size={13} className="trade-link-icon" aria-label={t('Booked on a venue account')} />
  );
}

const ONE_YEAR_RULE =
  'Sold after the first anniversary of the purchase, counted by calendar: a sale on the anniversary itself is still within the year (German private sale rule).';

function Kpi({
  label,
  value,
  detail,
  title,
  children,
}: {
  label: string;
  value: string;
  detail?: string;
  title: string;
  children?: ReactNode;
}) {
  const t = useTranslation();
  return (
    <div className="trade-kpi">
      <dt>
        {label}
        <InfoButton label={t('About {label}', { label })} title={label}>
          <p>{t(title)}</p>
          {children}
        </InfoButton>
      </dt>
      <dd>
        <strong>{value || t('Not recorded')}</strong>
        {detail && <small>{detail}</small>}
      </dd>
    </div>
  );
}

export function TradesWorkbenchView({
  bookingRequest,
  workspace,
  shown,
  active,
  onChange,
  onNotice,
  onOpenRecord,
  onPrices,
  onView,
  priceAt: priceSource,
  onOpenBlackBoxes,
  onOpenOutsidePayments,
}: TradesWorkbenchViewProps) {
  const locale = useLocale();
  const t = useTranslation();
  // Amounts, names and references below are masked while privacy mode is on.
  const { btc, fiat, privateText } = useTradesFormat();
  const hasWallets = hasBitcoinWallets(workspace.wallets) || !!workspace.wallets.liquid?.length;
  const series = workspacePriceSeries(workspace, 'EUR');
  const seriesPrice = useMemo(() => seriesPriceAt(series), [series]);
  const priceAt = priceSource ?? seriesPrice;
  const provenance = useWorkspaceProvenance(workspace, shown && hasWallets);
  const ledger = useMemo(
    () => buildTradeLedger(workspace, provenance, priceAt),
    [workspace, provenance, priceAt],
  );
  const names = useMemo(() => tradeNames(workspace), [workspace]);
  const accounts = useMemo(
    () => venueAccountSummaries(workspace, ledger.rows, provenance),
    [workspace, ledger, provenance],
  );
  const [taxEditingId, setTaxEditingId] = useState<string>();
  const taxEditorRef = useRef<HTMLDivElement>(null);
  const taxTrigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (taxEditingId) {
      taxEditorRef.current?.scrollIntoView?.({ block: 'nearest' });
      taxEditorRef.current
        ?.querySelector<HTMLElement>('select:not(:disabled), input:not(:disabled)')
        ?.focus();
    }
  }, [taxEditingId]);
  const [taxYear, setTaxYear] = useState<number>();
  // FIFO step by step: open with an optional sale to show first. Computed only while open.
  const [fifoStepsAt, setFifoStepsAt] = useState<{ saleId?: string }>();
  // The button that opened it, for focus when an entry opened from the steps closes.
  const fifoStepsLauncher = useRef<HTMLButtonElement | null>(null);
  const fifoStepsOpen = !!fifoStepsAt;
  const fifoTrace = useMemo(
    () => (fifoStepsOpen ? ledgerFifoSteps(workspace, ledger.rows, priceAt) : undefined),
    [fifoStepsOpen, workspace, ledger.rows, priceAt],
  );
  // Bookings whose cost 0 the user accepted, for the steps CSV.
  const fifoAcknowledged = useMemo(
    () =>
      new Set(
        fifoTrace
          ? uncoveredSales(fifoTrace.result.notes, ledger.rows).flatMap((sale) =>
              sale.acknowledged ? [sale.id] : [],
            )
          : [],
      ),
    [fifoTrace, ledger.rows],
  );
  // Without a place to store presentation the sections keep their state locally.
  const [localCollapsed, setLocalCollapsed] = useState<readonly TradesSection[]>([]);
  const collapsed = onView ? (workspace.view.trades?.collapsed ?? []) : localCollapsed;
  const setSectionOpen = (section: TradesSection, expanded: boolean) => {
    const next = (list: readonly TradesSection[]) =>
      expanded ? list.filter((entry) => entry !== section) : [...new Set([...list, section])];
    if (!onView) return setLocalCollapsed(next);
    onView((current) => {
      const before = current.view.trades?.collapsed ?? [];
      if (before.includes(section) !== expanded) return current;
      const { trades: _trades, ...view } = current.view;
      const after = next(before);
      return { ...current, view: after.length ? { ...view, trades: { collapsed: after } } : view };
    });
  };
  const expandSection = (section: TradesSection) => {
    if (collapsed.includes(section)) setSectionOpen(section, true);
  };
  const [filters, setFilters] = useState<LedgerFilters>({});
  const [sort, setSort] = useState<{ key: LedgerSortKey; descending: boolean }>({
    key: 'date',
    descending: true,
  });
  const [selectedId, setSelectedId] = useState<string>();
  const [anchor, setAnchor] = useState<{
    kind: 'add' | 'export' | 'payments' | 'account';
    element: HTMLElement;
  }>();
  const popoverId = useId();
  if (anchor && !active) setAnchor(undefined);
  const focusEditor = useRef<string | undefined>(undefined);
  const visible = useMemo(() => filterLedger(ledger.rows, filters), [ledger, filters]);
  const sorted = useMemo(
    () =>
      sortLedger(visible, sort.key, sort.descending, {
        counterparty: (id) => names.counterparty(id),
      }),
    [visible, sort, names],
  );
  // The rows in the order German FIFO receives them, so fees resolve as FIFO resolves them.
  const fifoRows = useMemo(() => fifoInputRows(workspace, ledger.rows), [workspace, ledger.rows]);
  // Fee bookings hidden by a filter still count with their buy or sale.
  const kpis = useMemo(() => ledgerKpis(visible, fifoRows), [visible, fifoRows]);
  const charts = useMemo(() => ledgerCharts(visible, priceAt), [visible, priceAt]);
  const method = workspace.trades?.settings?.costBasis;
  // The tax view always uses German FIFO over the trades that count for tax: imported ones and
  // purchases entered to cover a sale.
  const fifo = useMemo(
    () =>
      shown || method === 'fifo'
        ? computeLedgerLots(workspace, ledger.rows, accounts, provenance, 'fifo', priceAt)
        : undefined,
    [shown, method, workspace, ledger.rows, accounts, provenance, priceAt],
  );
  // The overview (profit chart, cost basis, realised gain) keeps every recorded trade, those
  // entered by hand too; without such a trade it is the same calculation.
  const handEntered = useMemo(() => ledger.rows.some((row) => !countsForTax(row)), [ledger.rows]);
  const overviewFifo = useMemo(
    () =>
      fifo && handEntered
        ? computeLedgerLots(workspace, ledger.rows, accounts, provenance, 'fifo', priceAt, {
            scope: 'all',
          })
        : fifo,
    [fifo, handEntered, workspace, ledger.rows, accounts, provenance, priceAt],
  );
  const otherLots = useMemo(
    () =>
      method && method !== 'fifo'
        ? computeLedgerLots(workspace, ledger.rows, accounts, provenance, method, priceAt)
        : undefined,
    [method, workspace, ledger.rows, accounts, provenance, priceAt],
  );
  const lots = method === 'fifo' ? overviewFifo : otherLots;
  // Liquid swaps the user confirmed as trades, with what the other side was, for the EUR questions.
  // Lightning payments German FIFO leaves out, per tax year, for the method block (decision T4).
  const lightningOutside = useMemo(
    () =>
      shown && workspace.lightning?.ledgers.length
        ? lightningPaymentsOutsideFifo(workspace, priceAt)
        : undefined,
    [shown, workspace, priceAt],
  );
  const swapReceipts = useMemo(
    () =>
      workspace.chainData.liquid ? swapTradeReceipts(liquidSwaps(workspace), locale) : undefined,
    [workspace, locale],
  );
  const eurQuestions = useMemo(
    () => (fifo ? eurValueQuestions(fifoRows, priceAt) : []),
    [fifo, fifoRows, priceAt],
  );
  const [importRequest, setImportRequest] = useState(0);
  useEffect(() => {
    if (!focusEditor.current || focusEditor.current !== selectedId) return;
    focusEditor.current = undefined;
    const editor = document.getElementById(`trade-editor-${selectedId}`);
    editor?.scrollIntoView?.({ block: 'nearest' });
    editor?.querySelector<HTMLElement>('select:not(:disabled), input:not(:disabled)')?.focus();
  }, [selectedId]);
  const open = (id: string, focus = true) => {
    if (focus) focusEditor.current = id;
    setSelectedId(id);
  };
  const jumpToMissing = () => {
    const next = nextMissing(ledger, selectedId);
    if (!next) return;
    if (!visible.some((row) => row.id === next.id)) setFilters({});
    open(next.id);
  };
  const addTrade = (template: Template) => {
    const id = crypto.randomUUID();
    const trade = {
      id,
      ...template.trade({
        cash: workspace.trades?.paymentAccounts?.find((account) => account.type === 'cash')?.id,
        account: workspace.trades?.venueAccounts?.[0]?.id,
      }),
    };
    onChange((current) => saveTrade(current, trade));
    setAnchor(undefined);
    setFilters({});
    open(id);
  };
  const runExport = (format: ExportFormat) => {
    setAnchor(undefined);
    const rows = sorted.length ? [...sorted].sort((a, b) => (a.time ?? 0) - (b.time ?? 0)) : [];
    if (!rows.length) {
      onNotice(t('No trades to export.'));
      return;
    }
    if (format === 'csv') download('buys-and-sells.csv', exportLedgerCsv(rows, names), 'text/csv');
    else if (format === 'kassiber')
      download('kassiber-import.csv', exportKassiberCsv(rows, names, fifoRows), 'text/csv');
    else if (format === 'dali') {
      const files = exportDaliRp2(rows, names, ledger.rows);
      download('dali-rp2-in.csv', files.in, 'text/csv');
      download('dali-rp2-out.csv', files.out, 'text/csv');
      download('dali-rp2-intra.csv', files.intra, 'text/csv');
    } else {
      const exported = exportBip329Rates(rows, provenance);
      if (!exported.recordCount) {
        onNotice(t('No linked purchases or sales with a price to export.'));
        return;
      }
      download('trade-rates.jsonl', exported.content, 'application/x-ndjson');
      onNotice(
        t(
          exported.recordCount === 1
            ? 'Exported {count} BIP-329 record in an unencrypted file.'
            : 'Exported {count} BIP-329 records in an unencrypted file.',
          { count: exported.recordCount },
        ),
      );
      return;
    }
    onNotice(
      t(
        rows.length === 1
          ? 'Exported {count} trade in an unencrypted file.'
          : 'Exported {count} trades in an unencrypted file.',
        { count: rows.length },
      ),
    );
  };
  const editing: TradeEditing = { workspace, provenance, names, active, onChange, onOpenRecord };
  const years = useMemo(
    () =>
      [
        ...new Set(
          // The year filter matches the German calendar year, the tax year.
          ledger.rows.flatMap((row) =>
            row.time === undefined || !row.occurredAt
              ? []
              : [Number(germanDate(row.occurredAt).slice(0, 4))],
          ),
        ),
      ].sort((a, b) => b - a),
    [ledger],
  );
  const counterpartyOptions = useMemo(
    () =>
      [
        ...new Set(
          ledger.rows.flatMap(
            (row) => [row.counterpartyId, row.partnerId].filter(Boolean) as string[],
          ),
        ),
      ]
        .map((id) => ({ id, name: names.counterparty(id) || t('Unnamed counterparty') }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [ledger, names, t],
  );
  const holderOptions = [
    ...(workspace.trades?.venueAccounts ?? []).map((account) => ({
      id: `account:${account.id}`,
      name: names.account(account.id),
    })),
    ...bitcoinWalletViews(workspace.wallets).map((wallet) => ({
      id: wallet.id,
      name: wallet.name,
    })),
  ];
  const single = <T,>(value: T | undefined) =>
    value === undefined || value === '' ? undefined : [value];
  const filterSelect = (
    label: string,
    value: string,
    options: { id: string; name: string }[],
    apply: (value: string) => LedgerFilters,
  ) => (
    <label className="trade-filter">
      <span className="visually-hidden">{t(label)}</span>
      <select
        aria-label={t(label)}
        value={value}
        onChange={(event) => setFilters(apply(event.target.value))}
      >
        <option value="">
          {t(label)}
          {t(': all')}
        </option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );
  const filtered = Object.values(filters).some((value) => value !== undefined && value !== false);
  const header = (key: LedgerSortKey, label: string, numeric = false) => {
    const current = sort.key === key;
    return (
      <th
        key={key}
        className={numeric ? 'numeric' : undefined}
        aria-sort={current ? (sort.descending ? 'descending' : 'ascending') : 'none'}
      >
        <button
          type="button"
          className="trade-sort"
          onClick={() => setSort({ key, descending: current ? !sort.descending : key === 'date' })}
        >
          {t(label)}
          {current &&
            (sort.descending ? (
              <ArrowDown size={11} aria-hidden="true" />
            ) : (
              <ArrowUp size={11} aria-hidden="true" />
            ))}
        </button>
      </th>
    );
  };
  const disposals = lots?.disposals ?? [];
  const realised = disposals.reduce(
    (sum, entry) => ({
      gain: sum.gain + (entry.gain ?? 0),
      unknown: sum.unknown + (entry.gain === undefined ? 1 : 0),
    }),
    { gain: 0, unknown: 0 },
  );
  // Sales only: BTC fees and BTC sent to someone else are other disposals.
  const soldOverOneYear = soldOverOneYearSats(disposals);
  const openBooking = (id: string) => {
    if (!visible.some((row) => row.id === id)) setFilters({});
    expandSection('overview');
    open(id);
  };
  const showRequestedBooking = useEffectEvent(openBooking);
  useEffect(() => {
    // The board can request an editor while this workbench is already mounted.
    // oxlint-disable-next-line react/set-state-in-effect
    if (bookingRequest?.workspaceId === workspace.id) showRequestedBooking(bookingRequest.id);
  }, [bookingRequest, workspace.id]);
  const workspaceHeader = (
    <header className="trades-header">
      <h1>{t('Buys & sells')}</h1>
      <div className="trades-actions">
        <TradeImportAction
          workspace={workspace}
          active={active}
          onChange={onChange}
          onNotice={onNotice}
          openRequest={importRequest}
          onImported={() => {
            setAnchor(undefined);
            setFilters({});
            setSelectedId(undefined);
          }}
        />

        <button
          type="button"
          disabled={!active}
          aria-haspopup="dialog"
          aria-expanded={anchor?.kind === 'add'}
          onClick={(event) => setAnchor({ kind: 'add', element: event.currentTarget })}
        >
          <Plus size={14} aria-hidden="true" />
          {' ' + t('Add trade')}
        </button>
        <button
          type="button"
          disabled={!active}
          aria-haspopup="dialog"
          aria-expanded={anchor?.kind === 'payments'}
          onClick={(event) => setAnchor({ kind: 'payments', element: event.currentTarget })}
        >
          {t('Payment accounts')}
        </button>
        <button
          type="button"
          disabled={!active}
          aria-haspopup="dialog"
          aria-expanded={anchor?.kind === 'export'}
          onClick={(event) => setAnchor({ kind: 'export', element: event.currentTarget })}
        >
          <Download size={14} aria-hidden="true" />
          {' ' + t('Export')}
        </button>
      </div>
    </header>
  );
  const rowsById = new Map(ledger.rows.map((row) => [row.id, row]));
  const taxRow = taxEditingId && rowsById.get(taxEditingId);
  const renderReference = (id: string, date?: string) => {
    const row =
      rowsById.get(id) ?? (id.endsWith(':fee') ? rowsById.get(id.slice(0, -4)) : undefined);
    if (row) {
      const reference = row.trade.externalRef || row.id;
      const entry = [
        row.kind && t(KIND_NAMES[row.kind]),
        privateText(names.holder(row)),
        privateText(reference),
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <button
          type="button"
          className="text-button"
          title={date ? t('Edit {entry}', { entry }) : undefined}
          onClick={(event) => {
            taxTrigger.current = event.currentTarget;
            setTaxEditingId(row.id);
          }}
        >
          {date ?? t('Edit {entry}', { entry })}
        </button>
      );
    }
    const transactionId = id.replace(/^tx:/, '').replace(/:fee$/, '');
    if (workspace.chainData.transactions[transactionId])
      return (
        <button
          type="button"
          className="text-button"
          onClick={() => onOpenRecord(['tx:' + transactionId])}
        >
          {date ?? t('Open transaction')}
        </button>
      );
    if (date) return date;
    const entityId = /^[a-f0-9]{64}$/i.test(id) ? 'tx:' + id : id;
    const label = names.account(id) || workspace.annotations.entities[entityId]?.label;
    if (id.startsWith('check:')) return t('Balance check on {date}', { date: id.slice(6) });
    return (
      <>
        {label && <>{privateText(label)} · </>}
        <code>{privateText(id)}</code>
      </>
    );
  };
  const markWithdrawal = (tradeId: string, sent: boolean) =>
    onChange((current) =>
      current.trades?.entries.some((entry) => entry.id === tradeId && entry.kind === 'withdrawal')
        ? setSentToSomeoneElse(current, tradeId, sent)
        : current,
    );
  const taxContent = fifo && (
    <div>
      {taxRow && (
        <div ref={taxEditorRef}>
          <TradeEditor
            key={taxRow.id}
            row={taxRow}
            editing={editing}
            onClose={() => {
              setTaxEditingId(undefined);
              if (taxTrigger.current?.isConnected) taxTrigger.current.focus();
              else document.querySelector<HTMLElement>('.fifo-notes > summary')?.focus();
            }}
          />
        </div>
      )}
      {fifoTrace && (
        <FifoStepsDialog
          trace={fifoTrace}
          focusStepId={fifoStepsAt?.saleId}
          acknowledged={fifoAcknowledged}
          place={(step) => {
            const row = rowsById.get(step.tradeId);
            return row ? names.holder(row) : '';
          }}
          openTrade={(id) => {
            taxTrigger.current = fifoStepsLauncher.current;
            setFifoStepsAt(undefined);
            setTaxEditingId(id);
          }}
          onClose={() => setFifoStepsAt(undefined)}
        />
      )}
      <GermanFifoYearsOverview
        key={workspace.id}
        rows={fifoRows}
        lots={fifo}
        showSteps={(saleId, launcher) => {
          fifoStepsLauncher.current = launcher;
          setFifoStepsAt({ saleId });
        }}
        location={names.location}
        priceSource={series && !priceSource ? PRICE_SOURCE_NAMES[series.source] : undefined}
        selectedYear={taxYear}
        selectYear={setTaxYear}
        renderReference={renderReference}
        questions={eurQuestions}
        swapReceipts={swapReceipts}
        lightningPayments={lightningOutside}
        actions={{
          disabled: !active,
          countForTax: (row) => {
            try {
              const preview = withCurrentTaxSources(countTradeForTax(workspace, row.id, row.kind));
              if (!preview.trades?.entries.find((trade) => trade.id === row.id)?.source) {
                onNotice(
                  t(
                    'This trade does not match the transaction. Check the direction, amount and ownership.',
                  ),
                );
                return;
              }
            } catch (cause) {
              onNotice(t(cause instanceof Error ? cause.message : 'Could not count the trade.'));
              return;
            }
            onChange((current) => countTradeForTax(current, row.id, row.kind));
            onNotice(t('The trade now counts for tax.'));
          },
          answerEurValues: (answers) => onChange((current) => answerEurValues(current, answers)),
          importCsv: () => setImportRequest((count) => count + 1),
          acknowledge: (sale) =>
            onChange((current) => acknowledgeUncoveredSale(current, sale.id, sale.sats)),
          enterPurchase: (sale, occurredAt, eur) => {
            const purchase = {
              id: crypto.randomUUID(),
              saleId: sale.id,
              saleAt: sale.at,
              occurredAt,
              sats: sale.sats,
              eur,
              note: t('Entered to cover the sale on {date}', {
                date: displayDay(germanDate(sale.at), locale),
              }),
            };
            // Validate first so an invalid entry reports at the form.
            enterCoveringPurchase(workspace, purchase);
            onChange((current) => enterCoveringPurchase(current, purchase));
          },
        }}
      />
    </div>
  );
  const ledgerContent = (
    <div className="trade-overview-ledger">
      {anchor?.kind === 'add' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title={t('Add trade')}
          width={280}
          onClose={() => setAnchor(undefined)}
        >
          <ul className="trade-templates">
            {TEMPLATES.filter((template) => !template.needsAccount || accounts.length > 0).map(
              (template) => (
                <li key={t(template.label)}>
                  <button type="button" onClick={() => addTrade(template)}>
                    {t(template.label)}
                  </button>
                </li>
              ),
            )}
            <li>
              <button
                type="button"
                onClick={() => addTrade({ label: 'Blank', trade: () => ({ kind: 'buy' }) })}
              >
                {t('Blank trade')}
              </button>
            </li>
          </ul>
        </AnchoredPopover>
      )}
      {anchor?.kind === 'export' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title={t('Export trades')}
          width={340}
          className="compact-controls"
          onClose={() => setAnchor(undefined)}
        >
          <div className="trade-export">
            <p className="small muted">
              {filtered
                ? t(
                    visible.length === 1
                      ? 'The one trade the filters show.'
                      : 'The {count} trades the filters show.',
                    { count: visible.length },
                  )
                : t(visible.length === 1 ? 'One trade.' : 'All {count} trades.', {
                    count: visible.length,
                  })}
            </p>
            <p className="trade-export-warning">
              {t(
                'The files are not encrypted. Anyone who gets them can see what you bought, sold and paid.',
              )}
            </p>
            <ul className="trade-templates">
              {EXPORTS.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => runExport(entry.id)}>
                    <Download size={13} aria-hidden="true" />
                    <span>
                      {t(entry.label)}
                      <small className="muted">{t(entry.detail)}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </AnchoredPopover>
      )}
      {anchor?.kind === 'payments' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title={t('Payment accounts')}
          width={360}
          className="compact-controls"
          onClose={() => setAnchor(undefined)}
        >
          <PaymentAccounts workspace={workspace} onChange={onChange} />
        </AnchoredPopover>
      )}
      {anchor?.kind === 'account' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title={t('Add venue account')}
          width={320}
          className="compact-controls"
          onClose={() => setAnchor(undefined)}
        >
          <AddVenueAccount
            workspace={workspace}
            onAdd={(update) => {
              try {
                update(workspace);
                onChange(update);
                setAnchor(undefined);
              } catch (cause) {
                onNotice(cause instanceof Error ? cause.message : t('Could not add the account.'));
              }
            }}
          />
        </AnchoredPopover>
      )}
      {!hasWallets && (
        <p className="trades-notice small">
          {t(
            'Without wallets, trades cannot be linked to transactions yet. Add a wallet in Wallet to link them.',
          )}
        </p>
      )}
      {ledger.liquidSwaps && (
        <LiquidSwapSales
          swaps={ledger.liquidSwaps}
          workspace={workspace}
          active={active}
          priceAt={priceAt}
          onChange={onChange}
          onNotice={onNotice}
        />
      )}
      {(ledger.lightningPayments || ledger.assetSwaps) && (
        <TaxEventSuggestions
          lightning={ledger.lightningPayments}
          assetSwaps={ledger.assetSwaps}
          workspace={workspace}
          provenance={provenance}
          active={active}
          priceAt={priceAt}
          onChange={onChange}
          onNotice={onNotice}
        />
      )}
      <dl className="trade-kpis" aria-label={t('Totals')}>
        <Kpi
          label={t('Bought')}
          title="BTC amounts from recorded purchases. Bank deposits and BTC transfers are tracked separately."
          value={`${btc(kpis.boughtSats, locale)} BTC`}
          detail={
            kpis.unknownAmountRows
              ? t('{count} without amount', { count: kpis.unknownAmountRows })
              : undefined
          }
        />
        <Kpi
          label={t('Sold')}
          title="Sum of BTC quantities recorded as sales. A withdrawal to a wallet is a separate movement."
          value={`${btc(kpis.soldSats, locale)} BTC`}
        />
        <Kpi
          label={t('Net bought (trades)')}
          title="BTC bought minus BTC sold in this ledger. Wallet transfers, credits and fees can make the actual balance differ. The tax calculation uses its own FIFO pool, which also counts BTC credits and BTC fees."
          value={`${btc(kpis.netSats, locale)} BTC`}
        />
        <Kpi
          label={t('Gross spent')}
          title="Recorded EUR amounts for purchases, and below the EUR proceeds of sales, both before separately recorded fees. The fees card shows those fees."
          value={fiat(kpis.spent, undefined, undefined, locale)}
          detail={
            kpis.received !== undefined
              ? t('{amount} gross received', {
                  amount: fiat(kpis.received, undefined, undefined, locale),
                })
              : undefined
          }
        />
        <Kpi
          label={t('Average buy price')}
          title={
            'The total EUR purchase amount divided by the BTC bought in those purchases. Larger purchases carry more weight. The separate value with fees includes recorded fiat fees.'
          }
          value={fiat(kpis.averageBuyPrice, 'EUR', 0, locale)}
          detail={
            kpis.averageBuyPriceWithFees !== undefined
              ? t('{amount} with recorded fiat fees', {
                  amount: fiat(kpis.averageBuyPriceWithFees, 'EUR', 0, locale),
                })
              : undefined
          }
        />
        <Kpi
          label={t('Average sell price')}
          title={
            'EUR proceeds divided by the BTC sold in those sales. The second figure deducts separately recorded EUR fees. BTC fees are shown in the fees card.'
          }
          value={fiat(kpis.averageSellPrice, 'EUR', 0, locale)}
          detail={
            kpis.averageSellPriceAfterFees !== undefined
              ? t('{amount} after EUR fees', {
                  amount: fiat(kpis.averageSellPriceAfterFees, 'EUR', 0, locale),
                })
              : undefined
          }
        />
        <Kpi
          label={t('Fees & execution prices')}
          title="The card shows recorded EUR fees on EUR trades and BTC fees across the visible bookings. Fees already included in the settlement can appear only in the execution price."
          value={
            fiat(kpis.feesFiat, 'EUR', 2, locale) ||
            (kpis.feesSats ? btc(kpis.feesSats, locale) + ' BTC' : '')
          }
          detail={
            kpis.feesFiat !== undefined && kpis.feesSats
              ? btc(kpis.feesSats, locale) + ' BTC'
              : undefined
          }
        >
          <strong>{t('Compared with the reference price')}</strong>
          {(['buy', 'sell'] as const).map((side) => {
            const delta = side === 'buy' ? kpis.premiumPaid : kpis.sellPriceDifference;
            const count = kpis.comparisons[side];
            return (
              <p key={side}>
                <b>{t(side === 'buy' ? 'Purchases' : 'Sales')}</b>
                {' · '}
                {delta === undefined
                  ? t('No price comparison available')
                  : t(
                      delta === 0
                        ? 'At the reference price'
                        : side === 'buy'
                          ? delta > 0
                            ? '{amount} paid above reference'
                            : '{amount} paid below reference'
                          : delta > 0
                            ? '{amount} received above reference'
                            : '{amount} received below reference',
                      { amount: fiat(Math.abs(delta), 'EUR', 2, locale) },
                    )}
                {' · '}
                {t('{count} of {total} EUR trades compared', {
                  count: count.known,
                  total: count.total,
                })}
              </p>
            );
          })}
          <p>
            {t(
              'The comparison uses the recorded or calculated price difference. It can include costs already reflected in the trade price. Adding it to fees could count the same cost twice.',
            )}
          </p>
        </Kpi>
        <div className="trade-kpi trade-kpi-split">
          <dt>
            {t('Bought by class')}
            <InfoButton
              label={t('About {label}', { label: t('Bought by class') })}
              title={t('Bought by class')}
            >
              <p>
                {t(
                  'Share of purchased BTC by the privacy classification recorded for each purchase.',
                )}
              </p>
            </InfoButton>
          </dt>
          <dd>
            <ClassSplit split={kpis.boughtByClass} />
          </dd>
        </div>
      </dl>
      {kpis.marketValuedRows > 0 && (
        <p className="trades-notice small" data-testid="trades-market-valued">
          {t(
            kpis.marketValuedRows === 1
              ? 'One Liquid swap without a recorded EUR amount counts at the market price of its time in these totals, as in the profit or loss.'
              : '{count} Liquid swaps without a recorded EUR amount count at the market price of their time in these totals, as in the profit or loss.',
            { count: kpis.marketValuedRows.toLocaleString(locale) },
          )}
        </p>
      )}
      {kpis.otherCurrencyRows > 0 && (
        <p className="trades-notice small">
          {kpis.otherCurrencyRows.toLocaleString(locale)}
          {' ' + t('trades in other currencies are left out of the euro totals.')}
        </p>
      )}
      <LightningPaymentHint
        workspace={workspace}
        active={active}
        onOpenBlackBoxes={onOpenBlackBoxes}
        onImportCsv={() => setImportRequest((count) => count + 1)}
      />
      {onOpenOutsidePayments && (
        <p className="trades-notice small">
          {t('Bought or sold bitcoin by bank transfer outside an exchange?')}{' '}
          <button
            type="button"
            className="text-button"
            disabled={!active}
            onClick={onOpenOutsidePayments}
          >
            {t('Open Outside payments')}
          </button>
        </p>
      )}
      {onPrices && (
        <TradePrices
          key={workspace.id}
          workspace={workspace}
          series={series}
          rows={ledger.rows}
          active={active && shown}
          onPrices={onPrices}
        />
      )}
      {shown && (
        <SaleProfitChart
          allRows={ledger.rows}
          rows={visible}
          fifo={overviewFifo}
          openBooking={openBooking}
        />
      )}
      <TradeCharts charts={charts} />
      <section className="trades-section" aria-labelledby={`${popoverId}-accounts`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-accounts`}>{t('Venue accounts')}</h2>
          {onOpenBlackBoxes && (
            <button
              type="button"
              className="text-button trades-section-link"
              disabled={!active}
              onClick={onOpenBlackBoxes}
            >
              {t('Open in Black boxes')}
            </button>
          )}
          <button
            type="button"
            disabled={!active}
            aria-haspopup="dialog"
            aria-expanded={anchor?.kind === 'account'}
            onClick={(event) => setAnchor({ kind: 'account', element: event.currentTarget })}
          >
            <Plus size={13} aria-hidden="true" />
            {' ' + t('Add account')}
          </button>
        </div>
        {accounts.length ? (
          <ul className="trade-accounts">
            {accounts.map((summary) => (
              <li key={summary.account.id}>
                <button
                  type="button"
                  className="trade-account"
                  aria-pressed={filters.holders?.[0] === `account:${summary.account.id}`}
                  onClick={() =>
                    setFilters((current) => ({
                      ...current,
                      holders:
                        current.holders?.[0] === `account:${summary.account.id}`
                          ? undefined
                          : [`account:${summary.account.id}`],
                    }))
                  }
                >
                  <span className="trade-account-name">
                    <BlackBoxKindIcon kind={summary.kind} /> {privateText(summary.name)}
                  </span>
                  <ProvenanceStatusBadge status={summary.status} />
                  <span className="trade-account-balance">
                    {summary.overdrawn && (
                      <span
                        className="trade-marker is-warning"
                        title={t('More left the account than buys and deposits explain')}
                      >
                        !
                      </span>
                    )}
                    <strong>{btc(summary.balanceSats, locale)} BTC</strong>
                    {summary.unknownAmounts > 0 && (
                      <small className="muted">
                        {' '}
                        {summary.unknownAmounts}
                        {' ' + t('without amount')}
                      </small>
                    )}
                  </span>
                  {/* Each part stays on one line; a narrow card breaks between them. */}
                  <span className="trade-account-flow small muted">
                    <span>{btc(summary.boughtSats, locale) + ' ' + t('bought ·')}</span>{' '}
                    {summary.creditedSats > 0 && (
                      <>
                        <span>
                          {t('{count} credited', { count: btc(summary.creditedSats, locale) }) +
                            ' ·'}
                        </span>{' '}
                      </>
                    )}
                    <span>{btc(summary.depositedSats, locale) + ' ' + t('deposited ·')}</span>{' '}
                    <span>{btc(summary.withdrawnSats, locale) + ' ' + t('withdrawn')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            {t(
              'Add your exchange accounts to book buys there and follow what you withdraw to your wallets.',
            )}
          </p>
        )}
      </section>
      <section className="trades-section" aria-labelledby={`${popoverId}-ledger`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-ledger`}>{t('Trades')}</h2>
          <span className="small muted">
            {filtered
              ? t('{shown} of {total}', { shown: visible.length, total: ledger.rows.length })
              : ledger.rows.length.toLocaleString(locale)}
          </span>
        </div>
        <div className="trade-filters compact-controls" role="group" aria-label={t('Filters')}>
          {filterSelect(
            'Year',
            String(filters.year ?? ''),
            years.map((year) => ({ id: String(year), name: String(year) })),
            (value) => ({
              ...filters,
              year: value ? Number(value) : undefined,
              from: undefined,
              to: undefined,
            }),
          )}
          <label className="trade-filter">
            <span className="visually-hidden">{t('From')}</span>
            <input
              type="date"
              aria-label={t('From')}
              value={filters.from ?? ''}
              onChange={(event) =>
                setFilters({ ...filters, year: undefined, from: event.target.value || undefined })
              }
            />
          </label>
          <label className="trade-filter">
            <span className="visually-hidden">{t('To')}</span>
            <input
              type="date"
              aria-label={t('To')}
              value={filters.to ?? ''}
              onChange={(event) =>
                setFilters({ ...filters, year: undefined, to: event.target.value || undefined })
              }
            />
          </label>
          {filterSelect(
            'Type',
            filters.side ?? '',
            [
              { id: 'buy', name: t('Buys') },
              { id: 'sell', name: t('Sells') },
              { id: 'btc-transfers', name: t('BTC deposits and withdrawals') },
              { id: 'bank-transfers', name: t('Fiat deposits and withdrawals') },
            ],
            (value) => ({
              ...filters,
              side: (value || undefined) as LedgerFilters['side'],
            }),
          )}
          {filterSelect(
            'Counterparty',
            filters.counterpartyIds?.[0] ?? '',
            counterpartyOptions.map((option) => ({ ...option, name: privateText(option.name) })),
            (value) => ({
              ...filters,
              counterpartyIds: single(value),
            }),
          )}
          {filterSelect(
            'Ramp',
            filters.rampKinds?.[0] ?? '',
            [
              ...RAMP_KINDS.map((kind) => ({ id: kind, name: t(RAMP_KIND_NAMES[kind]) })),
              { id: 'none', name: t('No ramp kind') },
            ],
            (value) => ({ ...filters, rampKinds: single(value) as LedgerFilters['rampKinds'] }),
          )}
          {filterSelect(
            'Class',
            filters.kycGroups?.[0] ?? '',
            (Object.keys(KYC_GROUP_NAMES) as KycGroup[]).map((group) => ({
              id: group,
              name: t(KYC_GROUP_NAMES[group]),
            })),
            (value) => ({ ...filters, kycGroups: single(value) as LedgerFilters['kycGroups'] }),
          )}
          {filterSelect(
            'Payment',
            filters.paymentAccountIds?.[0] ?? '',
            [
              ...(workspace.trades?.paymentAccounts ?? []).map((account) => ({
                id: account.id,
                name: privateText(account.name),
              })),
              { id: 'none', name: t('No payment account') },
            ],
            (value) => ({ ...filters, paymentAccountIds: single(value) }),
          )}
          {filterSelect(
            'Wallet or account',
            filters.holders?.[0] ?? '',
            holderOptions.map((option) => ({ ...option, name: privateText(option.name) })),
            (value) => ({
              ...filters,
              holders: single(value),
            }),
          )}
          <label className="trade-filter trade-filter-check">
            <input
              type="checkbox"
              checked={!!filters.needsInformation}
              onChange={(event) =>
                setFilters({ ...filters, needsInformation: event.target.checked || undefined })
              }
            />
            {t('Needs information')}
          </label>
          {ledger.missing.length > 0 && (
            <button type="button" className="text-button" onClick={jumpToMissing}>
              {t('Next missing')}
            </button>
          )}
          {filtered && (
            <button type="button" className="text-button" onClick={() => setFilters({})}>
              {t('Clear filters')}
            </button>
          )}
        </div>
        {ledger.rows.length === 0 ? (
          <p className="trades-empty">
            {t(
              'No trades yet. Fiat values you record on purchases and sales appear here; add trades made outside your wallets with Add trade.',
            )}
          </p>
        ) : (
          <div className="trade-table-scroll trade-ledger-scroll">
            <table className="trade-table">
              <thead>
                <tr>
                  {SORTABLE.map((column) => header(column.key, column.label, column.numeric))}
                  <th>{t('Wallet or account')}</th>
                  {header('counterparty', 'Counterparty')}
                  {header('class', 'Class')}
                  <th>{t('Payment')}</th>
                  <th>{t('Reference')}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => (
                  <Fragment key={row.id}>
                    <tr
                      className={`${selectedId === row.id ? 'is-selected' : ''}${row.issues.length ? ' needs-information' : ''}`}
                      onClick={() => open(row.id, false)}
                    >
                      <td>
                        <button
                          type="button"
                          className="trade-row-button"
                          aria-expanded={selectedId === row.id}
                          aria-label={t(row.occurredAt ? 'Edit {kind} on {date}' : 'Edit {kind}', {
                            kind: row.kind
                              ? t(KIND_NAMES[row.kind]).toLocaleLowerCase()
                              : t('Trade').toLowerCase(),
                            date: row.occurredAt ? displayDay(row.occurredAt, locale) : '',
                          })}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (selectedId === row.id) setSelectedId(undefined);
                            else open(row.id);
                          }}
                        >
                          <StatusMarker row={row} />
                        </button>
                      </td>
                      <td className="trade-date">
                        {tradeDateText(row, locale) || <span className="muted">?</span>}
                      </td>
                      <td>
                        {row.kind ? t(KIND_NAMES[row.kind]) : <span className="muted">?</span>}
                      </td>
                      <td className="numeric nowrap">
                        {isFiatMovement(row.kind) ? null : row.sats === undefined ? (
                          <span className="muted">?</span>
                        ) : (
                          btc(
                            row.kind === 'sell' || row.kind === 'withdrawal' ? -row.sats : row.sats,
                            locale,
                          )
                        )}
                      </td>
                      <td className="numeric nowrap">
                        {fiat(
                          row.fiatAmount ??
                            (isBtcCredit(row.kind) ? row.trade.creditBasisEur : undefined),
                          row.fiatAmount === undefined ? 'EUR' : row.fiatCurrency,
                          undefined,
                          locale,
                        )}
                        {row.fiatCurrency !== 'EUR' && row.trade.eurValue !== undefined && (
                          <small className="muted">
                            {' ' + fiat(row.trade.eurValue, 'EUR', undefined, locale)}
                          </small>
                        )}
                        {row.trade.fiatAmountSource === 'market-price' && (
                          <small className="trade-market-price muted">
                            {' ' + t('market price')}
                          </small>
                        )}
                      </td>
                      <td className="numeric trade-fee">
                        {row.feeSats !== undefined ? (
                          // The unit may go below the amount, so a BTC fee does not widen the ledger
                          <>
                            <span className="nowrap">{btc(row.feeSats, locale)}</span> BTC
                          </>
                        ) : (
                          fiat(
                            fiatFee(row)?.amount,
                            fiatFee(row)?.currency ?? row.fiatCurrency,
                            undefined,
                            locale,
                          )
                        )}
                      </td>
                      <td className="numeric nowrap">
                        {fiat(row.price, row.fiatCurrency, 0, locale)}
                      </td>
                      <td className="numeric nowrap">
                        {row.premiumPercent !== undefined && (
                          <span
                            title={
                              row.premiumSource === 'derived'
                                ? t('Derived from the market price')
                                : undefined
                            }
                          >
                            {percent(row.premiumPercent, locale)}
                            {row.premiumSource === 'derived' && '*'}
                            {row.premiumFiat !== undefined && (
                              <small className="muted">
                                {' '}
                                {fiat(row.premiumFiat, row.fiatCurrency, 0, locale)}
                              </small>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="trade-wrap">
                        {row.kind === 'withdrawal' || row.kind === 'deposit' ? (
                          <div>
                            <div>
                              {row.kind === 'deposit' ? t('Destination') : t('From')}{' '}
                              {privateText(names.account(row.accountId)) || t('Unassigned venue')}
                            </div>
                            <div>
                              {row.kind === 'deposit' ? t('From') : t('Destination')}{' '}
                              {privateText(
                                (row.transferPeerId &&
                                  names.account(rowsById.get(row.transferPeerId)?.accountId)) ||
                                  row.walletIds
                                    .map((id) => names.location('wallet:' + id))
                                    .join(', '),
                              ) ||
                                (row.kind === 'deposit'
                                  ? t('Not recorded')
                                  : row.withdrawalOwner === 'rejected'
                                    ? t('Someone else')
                                    : row.withdrawalOwner === 'confirmed'
                                      ? t('Your wallet')
                                      : t('Still yours'))}
                            </div>
                            {row.kind === 'withdrawal' && !row.transferPeerId && (
                              <label
                                className="trade-withdrawal-owner"
                                onClick={(event) => event.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  disabled={!active}
                                  checked={row.withdrawalOwner === 'rejected'}
                                  onChange={(event) => markWithdrawal(row.id, event.target.checked)}
                                />
                                {t('Sent to someone else')}
                              </label>
                            )}
                            {row.trade.address && (
                              <small>
                                {t('Reported address') + ' '}
                                <code>{privateText(row.trade.address)}</code>
                              </small>
                            )}
                          </div>
                        ) : row.kind === 'fiat-deposit' || row.kind === 'fiat-withdrawal' ? (
                          <div>
                            <div>
                              {row.kind === 'fiat-deposit' ? t('To') : t('From')}{' '}
                              {privateText(names.account(row.accountId)) || t('Unassigned venue')}
                            </div>
                            <div>
                              {row.kind === 'fiat-deposit' ? t('From') : t('To')}{' '}
                              {privateText(names.paymentAccount(row.paymentAccountId)) ||
                                (row.trade.reportedBankLast4
                                  ? 'Bank ···· ' + privateText(row.trade.reportedBankLast4)
                                  : t('Unassigned payment account'))}
                            </div>
                          </div>
                        ) : row.accountId ? (
                          <span className="trade-holder">
                            <Landmark size={12} aria-hidden="true" />
                            {privateText(names.account(row.accountId))}
                          </span>
                        ) : row.walletIds.length ? (
                          <span className="trade-holder">
                            <WalletIcon size={12} aria-hidden="true" />
                            {privateText(names.holder(row))}
                          </span>
                        ) : (
                          ''
                        )}
                      </td>
                      <td className="trade-stacked">
                        <span>
                          {privateText(names.counterparty(row.counterpartyId))}
                          {row.partnerId && (
                            <small className="muted">
                              {' '}
                              {t('with') + ' '}
                              {privateText(names.counterparty(row.partnerId))}
                            </small>
                          )}
                        </span>
                        {(row.rampKind || row.platform) && (
                          <small className="muted">
                            {row.rampKind ? t(RAMP_KIND_NAMES[row.rampKind]) : ''}
                            {row.rampKind && row.platform ? ' · ' : ''}
                            {privateText(row.platform)}
                          </small>
                        )}
                      </td>
                      <td>{row.kycStatus && <ProvenanceStatusBadge status={row.kycStatus} />}</td>
                      <td className="trade-stacked">
                        <span>{privateText(names.paymentAccount(row.paymentAccountId))}</span>
                        {row.trade.method &&
                          METHOD_NAMES[row.trade.method] !==
                            names.paymentAccount(row.paymentAccountId) && (
                            <small className="muted">{t(METHOD_NAMES[row.trade.method])}</small>
                          )}
                      </td>
                      <td>
                        <span className="trade-ref-cell">
                          <span className="trade-ref" title={privateText(row.trade.externalRef)}>
                            {privateText(row.trade.externalRef)}
                          </span>
                          {!!row.trade.evidence?.length && (
                            <span
                              className="trade-evidence"
                              title={t(
                                row.trade.evidence.length === 1
                                  ? '{count} evidence file'
                                  : '{count} evidence files',
                                { count: row.trade.evidence.length },
                              )}
                            >
                              <Paperclip size={11} aria-hidden="true" />
                              {row.trade.evidence.length}
                            </span>
                          )}
                        </span>
                      </td>
                    </tr>
                    {selectedId === row.id && (
                      <tr className="trade-editor-row-host">
                        <td colSpan={SORTABLE.length + 5} id={`trade-editor-${row.id}`}>
                          <TradeEditor
                            row={row}
                            editing={editing}
                            onClose={() => setSelectedId(undefined)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ledger.rows.some((row) => row.premiumSource === 'derived') && (
          <p className="small muted">{t('* Premium derived from the market price.')}</p>
        )}
      </section>
      <section className="trades-section" aria-labelledby={`${popoverId}-lots`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-lots`}>{t('Cost basis')}</h2>
          <label className="trade-filter">
            <span className="visually-hidden">{t('Cost basis method')}</span>
            <select
              aria-label={t('Cost basis method')}
              value={method ?? ''}
              disabled={!active}
              onChange={(event) =>
                onChange((current) =>
                  setCostBasisMethod(
                    current,
                    (event.target.value || undefined) as CostBasisMethod | undefined,
                  ),
                )
              }
            >
              <option value="">{t('Off')}</option>
              <option value="fifo">{t('FIFO (first in, first out)')}</option>
              <option value="moving-average">{t('Moving average (Austria)')}</option>
            </select>
          </label>
        </div>
        {!lots ? (
          <p className="small muted">
            {t(
              'Turn on a method to match sales against purchases and see gains and holding periods.',
            )}
          </p>
        ) : (
          <>
            <dl className="trade-kpis compact">
              <Kpi
                label={t('Realised gain')}
                title={
                  'Proceeds minus the cost of the BTC disposed of. Disposals with missing proceeds or cost are excluded from this sum. The tax view separates holding periods and flags incomplete records.'
                }
                value={fiat(realised.gain, undefined, undefined, locale)}
                detail={
                  realised.unknown
                    ? t('{count} disposals with unknown cost or proceeds not included', {
                        count: realised.unknown,
                      })
                    : undefined
                }
              />
              {method === 'fifo' && (
                <Kpi
                  label={t('Sold after one year')}
                  value={`${btc(soldOverOneYear, locale)} BTC`}
                  title={ONE_YEAR_RULE}
                />
              )}
              <Kpi
                label={t('Disposals')}
                title={
                  'A disposal is a recorded sale, payment or BTC fee that consumes BTC from a holding. The count says how often BTC left the holding. Open the tax view to check the matched lots, holding periods and gains.'
                }
                value={disposals.length.toLocaleString(locale)}
                detail={
                  lots.skipped.length
                    ? t(
                        lots.skipped.length === 1
                          ? '{count} trade left out until complete'
                          : '{count} trades left out until complete',
                        { count: lots.skipped.length },
                      )
                    : undefined
                }
              />
            </dl>
            {lots.skipped.length > 0 && (
              <details className="trade-skipped-help">
                <summary>{t('Which entries were excluded?')}</summary>
                <p>
                  {t(
                    'Excluded entries are missing a date or BTC amount. They are still in your ledger. Complete the missing fields to include them.',
                  )}
                </p>
                <ul>
                  {lots.skipped.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          if (!visible.some((entry) => entry.id === row.id)) setFilters({});
                          open(row.id);
                        }}
                      >
                        {row.occurredAt?.slice(0, 10) ?? t('Unknown')} ·{' '}
                        {row.kind ? t(KIND_NAMES[row.kind]) : t('Trade')} ·{' '}
                        {privateText(row.trade.externalRef || row.id)}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {disposals.length > 0 && (
              <div className="trade-table-scroll">
                <table className="trade-table">
                  <thead>
                    <tr>
                      <th>{t('Date')}</th>
                      <th>{t('Disposal')}</th>
                      <th className="numeric">BTC</th>
                      <th className="numeric">{t('Proceeds')}</th>
                      <th className="numeric">{t('Cost')}</th>
                      <th className="numeric">{t('Gain')}</th>
                      {method === 'fifo' && <th className="numeric">{t('Held days')}</th>}
                      {method === 'fifo' && <th title={t(ONE_YEAR_RULE)}>{t('After one year')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {[...disposals].reverse().map((entry) => {
                      const source = rowsById.get(entry.eventId);
                      const payment = lots.unrecorded.get(entry.eventId) === 'payment';
                      return (
                        <tr key={entry.eventId}>
                          <td className="nowrap">
                            {method === 'fifo' ? germanDate(entry.at) : entry.at.slice(0, 10)}
                          </td>
                          <td>
                            {source ? (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => open(source.id)}
                              >
                                {t(KIND_NAMES[source.kind ?? 'sell'])}
                                {source.counterpartyId
                                  ? `, ${privateText(names.counterparty(source.counterpartyId))}`
                                  : ''}
                              </button>
                            ) : payment ? (
                              t('Payment from your wallets')
                            ) : (
                              t('Disposal')
                            )}
                          </td>
                          <td className="numeric nowrap">{btc(entry.sats, locale)}</td>
                          <td className="numeric nowrap">
                            {entry.proceeds === undefined ? (
                              <span className="muted">{t('Unknown')}</span>
                            ) : (
                              fiat(entry.proceeds, undefined, undefined, locale)
                            )}
                          </td>
                          <td className="numeric nowrap">
                            {entry.cost === undefined ? (
                              <span className="muted">{t('Unknown')}</span>
                            ) : (
                              fiat(entry.cost, undefined, undefined, locale)
                            )}
                            {entry.slices.some((slice) => slice.assumedZeroCost) && (
                              <small className="muted"> {t('cost 0 assumed')}</small>
                            )}
                          </td>
                          <td className="numeric nowrap">
                            {entry.gain === undefined ? (
                              <span className="muted">{t('Unknown')}</span>
                            ) : (
                              fiat(entry.gain, undefined, undefined, locale)
                            )}
                          </td>
                          {method === 'fifo' && (
                            <td className="numeric">
                              {entry.holdingDays ?? <span className="muted">{t('Unknown')}</span>}
                            </td>
                          )}
                          {method === 'fifo' && (
                            <td>
                              {entry.taxFreeSats === entry.sats ? (
                                t('Yes')
                              ) : entry.taxFreeSats > 0 ? (
                                `${btc(entry.taxFreeSats, locale)} BTC`
                              ) : entry.unknownDateSats === entry.sats ? (
                                <span className="muted">{t('Unknown')}</span>
                              ) : (
                                t('No')
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
  return (
    <div className="trades-body trades-overview">
      {workspaceHeader}
      <nav className="trade-section-links" aria-label={t('Buys & sells')}>
        {(['overview', 'tax'] as const).map((section) => (
          <a
            key={section}
            href={'#' + popoverId + '-' + section}
            onClick={() => expandSection(section)}
          >
            {section === 'overview' ? t('Trades overview') : t('Tax')}
          </a>
        ))}
      </nav>
      {(
        [
          ['overview', ledgerContent],
          ['tax', taxContent],
        ] as const
      ).map(([section, content]) => {
        const expanded = !collapsed.includes(section);
        const Icon = expanded ? ChevronDown : ChevronRight;
        return (
          <section
            key={section}
            className="trades-sheet"
            aria-labelledby={popoverId + '-' + section}
          >
            <h2 id={popoverId + '-' + section}>
              <button
                type="button"
                className="trades-sheet-toggle"
                aria-expanded={expanded}
                aria-controls={popoverId + '-' + section + '-content'}
                onClick={() => setSectionOpen(section, !expanded)}
              >
                <Icon size={16} aria-hidden="true" />
                {section === 'overview' ? t('Trades overview') : t('Tax')}
              </button>
            </h2>
            <div id={popoverId + '-' + section + '-content'} hidden={!expanded}>
              {content}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ClassSplit({ split }: { split: Record<KycGroup, number> }) {
  const t = useTranslation();
  const total = Object.values(split).reduce((sum, value) => sum + value, 0);
  if (!total) return <strong>{t('Not recorded')}</strong>;
  const groups = (Object.keys(split) as KycGroup[]).filter((group) => split[group] > 0);
  return (
    <span className="trade-class-split">
      <span
        className="trade-class-bar"
        role="img"
        aria-label={groups
          .map(
            (group) => `${t(KYC_GROUP_NAMES[group])} ${Math.round((split[group] / total) * 100)}%`,
          )
          .join(', ')}
      >
        {groups.map((group) => (
          <span
            key={group}
            className={`trade-class-segment is-${group}`}
            style={{ flexGrow: split[group] }}
          />
        ))}
      </span>
      <small>
        {groups
          .map(
            (group) => `${t(KYC_GROUP_NAMES[group])} ${Math.round((split[group] / total) * 100)}%`,
          )
          .join(' · ')}
      </small>
    </span>
  );
}

function PaymentAccounts({
  workspace,
  onChange,
}: {
  workspace: Workspace;
  onChange: TradesWorkbenchViewProps['onChange'];
}) {
  const t = useTranslation();
  const { privateText } = useTradesFormat();
  const [name, setName] = useState('');
  const [type, setType] = useState<PaymentAccountType>('bank');
  const [last4, setLast4] = useState('');
  const [error, setError] = useState('');
  const list = workspace.trades?.paymentAccounts ?? [];
  return (
    <div className="trade-payments">
      {list.length ? (
        <ul>
          {list.map((account) => (
            <li key={account.id}>
              <span>
                {privateText(account.name)}
                <small className="muted">
                  {' '}
                  {t(PAYMENT_TYPE_NAMES[account.type])}
                  {account.ibanLast4 ? ` ··${privateText(account.ibanLast4)}` : ''}
                </small>
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => onChange((current) => removePaymentAccount(current, account.id))}
              >
                {t('Remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">
          {t('How you paid or were paid, such as Cash or a bank account.')}
        </p>
      )}
      <form
        className="trade-payment-form"
        onSubmit={(event) => {
          event.preventDefault();
          const digits = last4.replace(/\s/g, '').toUpperCase();
          if (!name.trim()) return setError('Name the account.');
          if (digits && !/^[0-9A-Z]{4,}$/.test(digits))
            return setError('Enter the last four IBAN characters.');
          const account = {
            id: crypto.randomUUID(),
            name: name.trim(),
            type,
            ...(digits ? { ibanLast4: digits.slice(-4) } : {}),
          };
          onChange((current) => savePaymentAccount(current, account));
          setName('');
          setLast4('');
          setError('');
        }}
      >
        <input
          aria-label={t('Payment account name')}
          placeholder={t('Name, e.g. N26 current account')}
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <select
          aria-label={t('Payment account type')}
          value={type}
          onChange={(event) => setType(event.target.value as PaymentAccountType)}
        >
          {PAYMENT_ACCOUNT_TYPES.map((entry) => (
            <option key={entry} value={entry}>
              {t(PAYMENT_TYPE_NAMES[entry])}
            </option>
          ))}
        </select>
        {type === 'bank' && (
          <input
            aria-label={t('Last four IBAN characters')}
            placeholder={t('IBAN last 4')}
            maxLength={4}
            value={last4}
            onChange={(event) => setLast4(event.target.value)}
          />
        )}
        <button type="submit">{t('Add')}</button>
      </form>
      {error && (
        <p role="alert" className="small warning">
          {t(error)}
        </p>
      )}
      <p className="small muted">
        {t('Only the last four IBAN characters are kept, and exports never include them.')}
      </p>
    </div>
  );
}

function AddVenueAccount({
  workspace,
  onAdd,
}: {
  workspace: Workspace;
  onAdd: (update: (workspace: Workspace) => Workspace) => void;
}) {
  const t = useTranslation();
  const { privateText } = useTradesFormat();
  const used = new Set(
    (workspace.trades?.venueAccounts ?? []).map((account) => account.counterpartyId),
  );
  const ownAccounts = (workspace.counterparties?.definitions ?? []).filter(
    (party) => party.rampKind === 'own-account' && !used.has(party.id),
  );
  const names = tradeNames(workspace);
  const [existing, setExisting] = useState('');
  const [name, setName] = useState('');
  const [kycClass, setKycClass] = useState<'kyc' | 'noKyc' | ''>('kyc');
  return (
    <form
      className="trade-account-form"
      onSubmit={(event) => {
        event.preventDefault();
        const id = crypto.randomUUID();
        const counterpartyId = existing || crypto.randomUUID();
        onAdd((current) =>
          createVenueAccount(current, {
            id,
            counterpartyId,
            name: existing ? undefined : name,
            kycClass: existing ? undefined : kycClass || undefined,
            colors: PROVENANCE_CLASS_COLORS,
          }),
        );
      }}
    >
      {ownAccounts.length > 0 && (
        <label className="trade-field">
          <span>{t('Own account')}</span>
          <select
            aria-label={t('Own account')}
            value={existing}
            onChange={(event) => setExisting(event.target.value)}
          >
            <option value="">{t('New account')}</option>
            {ownAccounts.map((party) => (
              <option key={party.id} value={party.id}>
                {privateText(names.counterparty(party.id)) || t('Unnamed counterparty')}
              </option>
            ))}
          </select>
        </label>
      )}
      {!existing && (
        <>
          <label className="trade-field">
            <span>Name</span>
            <input
              aria-label={t('Account name')}
              placeholder={t('e.g. Kraken account')}
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="trade-field">
            <span>{t('Venue class')}</span>
            <select
              aria-label={t('Venue class')}
              value={kycClass}
              onChange={(event) => setKycClass(event.target.value as typeof kycClass)}
            >
              <option value="kyc">KYC</option>
              <option value="noKyc">noKYC</option>
              <option value="">{t('Not classified')}</option>
            </select>
          </label>
        </>
      )}
      <button type="submit" className="primary" disabled={!existing && !name.trim()}>
        {t('Add account')}
      </button>
    </form>
  );
}

/** Binds the workspace controller to the view Workspace mounts. */
export function TradesWorkbench({ workspace }: { workspace: WorkspaceController }) {
  const t = useTranslation();
  const {
    activeWorkspace,
    shownWorkbench,
    workbench,
    lockingWorkspace,
    tour,
    edit,
    setNotice,
    viewOwner,
  } = workspace;
  const { sectionRef, actions } = workspace.trades;
  if (!activeWorkspace) return null;
  return (
    <section
      className="workbench-page trades-workbench"
      hidden={shownWorkbench !== 'trades'}
      ref={sectionRef}
      id="trades-workspace"
      tabIndex={-1}
      aria-label={t('Buys and sells workspace')}
    >
      <TradesWorkbenchView
        bookingRequest={workspace.trades.bookingRequest}
        key={activeWorkspace.id}
        workspace={activeWorkspace}
        shown={shownWorkbench === 'trades'}
        active={
          viewOwner === activeWorkspace.id &&
          workbench === 'trades' &&
          !lockingWorkspace &&
          !tour.step
        }
        onChange={(update, group) => edit(update, true, group)}
        onPrices={(update) => edit(update, false)}
        onView={(update) => edit(update, false)}
        onNotice={setNotice}
        onOpenRecord={(ids) => actions.openRecord(ids, 'show')}
        onOpenBlackBoxes={() => workspace.provenance.actions.openSection('accounts')}
        onOpenOutsidePayments={() => workspace.provenance.actions.openSection('payments')}
      />
    </section>
  );
}
