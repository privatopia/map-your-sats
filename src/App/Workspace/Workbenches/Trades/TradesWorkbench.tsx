import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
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
import { computeLedgerLots } from '../../../../Core/Workspace/Trades/ledgerLots';
import {
  createVenueAccount,
  removePaymentAccount,
  savePaymentAccount,
  saveTrade,
  setCostBasisMethod,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import {
  exportBip329Rates,
  exportDaliRp2,
  exportKassiberCsv,
  exportLedgerCsv,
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
import { AnchoredPopover } from '../../../Controls/AnchoredPopover';
import { BlackBoxKindIcon } from '../../../Controls/Display/blackBoxKind';
import { ProvenanceStatusBadge } from '../../../Controls/Display/ProvenanceStatusBadge';
import { PROVENANCE_CLASS_COLORS } from '../../../Controls/Display/provenanceStatus';
import type { WorkspaceController } from '../../useWorkspace';
import { useWorkspaceProvenance } from '../../useWorkspaceProvenance';
import { TradeCharts } from './TradeCharts';
import { TradeImportAction } from './TradeImportAction';
import { TradePrices } from './TradePrices';
import { workspacePriceSeries } from '../../../../Core/Workspace/Trades/prices/priceCache';
import { TradeEditor, type TradeEditing } from './TradeEditor';
import {
  KIND_NAMES,
  METHOD_NAMES,
  PAYMENT_TYPE_NAMES,
  btc,
  fiat,
  issueSummary,
  percent,
  todayDate,
  tradeDateText,
} from './tradesView';
import './trades-workbench.css';

export interface TradesWorkbenchViewProps {
  workspace: Workspace;
  /** Derive the ledger only while the view is shown. */
  shown: boolean;
  /** Accepts edits (not locking, not previewing a tour). */
  active: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onNotice: (message: string) => void;
  onOpenRecord: (ids: string[]) => void;
  /** Stores a market price series; not an undo step. Without it prices cannot be refreshed. */
  onPrices?: (update: (workspace: Workspace) => Workspace) => void;
  /** Market price per BTC on a date. Defaults to the workspace's cached EUR price series. */
  priceAt?: PriceAt;
  /** Mount point for the CSV import action in the header. */
  importSlot?: ReactNode;
  /** Shows every own account, with recorded balances, in Provenance. */
  onOpenBlackBoxes?: () => void;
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
        title="The type does not match the linked transaction"
      >
        !
      </span>
    );
  return row.link === 'transaction' ? (
    <Link2 size={13} className="trade-link-icon" aria-label="Linked to a transaction" />
  ) : (
    <Landmark size={13} className="trade-link-icon" aria-label="Booked on a venue account" />
  );
}

const ONE_YEAR_RULE =
  'Sold after the first anniversary of the purchase, counted by calendar: a sale on the anniversary itself is still within the year (German private sale rule).';

function Kpi({
  label,
  value,
  detail,
  title,
}: {
  label: string;
  value: string;
  detail?: string;
  title?: string;
}) {
  return (
    <div className="trade-kpi" title={title}>
      <dt>{label}</dt>
      <dd>
        <strong>{value || 'Not recorded'}</strong>
        {detail && <small>{detail}</small>}
      </dd>
    </div>
  );
}

export function TradesWorkbenchView({
  workspace,
  shown,
  active,
  onChange,
  onNotice,
  onOpenRecord,
  onPrices,
  priceAt: priceSource,
  importSlot,
  onOpenBlackBoxes,
}: TradesWorkbenchViewProps) {
  const hasWallets = workspace.wallets.definitions.length > 0;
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
  const kpis = useMemo(() => ledgerKpis(visible), [visible]);
  const charts = useMemo(() => ledgerCharts(visible, priceAt), [visible, priceAt]);
  const method = workspace.trades?.settings?.costBasis;
  const lots = useMemo(
    () =>
      method ? computeLedgerLots(workspace, ledger.rows, accounts, provenance, method) : undefined,
    [method, workspace, ledger, accounts, provenance],
  );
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
      onNotice('No trades to export.');
      return;
    }
    if (format === 'csv') download('buys-and-sells.csv', exportLedgerCsv(rows, names), 'text/csv');
    else if (format === 'kassiber')
      download('kassiber-import.csv', exportKassiberCsv(rows, names), 'text/csv');
    else if (format === 'dali') {
      const files = exportDaliRp2(rows, names);
      download('dali-rp2-in.csv', files.in, 'text/csv');
      download('dali-rp2-out.csv', files.out, 'text/csv');
      download('dali-rp2-intra.csv', files.intra, 'text/csv');
    } else {
      const exported = exportBip329Rates(rows, provenance);
      if (!exported.recordCount) {
        onNotice('No linked purchases or sales with a price to export.');
        return;
      }
      download('trade-rates.jsonl', exported.content, 'application/x-ndjson');
      onNotice(
        `Exported ${exported.recordCount.toLocaleString()} BIP-329 records in an unencrypted file.`,
      );
      return;
    }
    onNotice(`Exported ${rows.length.toLocaleString()} trades in an unencrypted file.`);
  };
  const editing: TradeEditing = { workspace, provenance, names, active, onChange, onOpenRecord };
  const years = useMemo(
    () =>
      [
        ...new Set(
          ledger.rows.flatMap((row) =>
            row.time === undefined ? [] : [new Date(row.time).getUTCFullYear()],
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
        .map((id) => ({ id, name: names.counterparty(id) || 'Unnamed counterparty' }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [ledger, names],
  );
  const holderOptions = [
    ...(workspace.trades?.venueAccounts ?? []).map((account) => ({
      id: `account:${account.id}`,
      name: names.account(account.id),
    })),
    ...workspace.wallets.definitions.map((wallet) => ({ id: wallet.id, name: wallet.name })),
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
      <span className="visually-hidden">{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => setFilters(apply(event.target.value))}
      >
        <option value="">{label}: all</option>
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
          {label}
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
      taxFree: sum.taxFree + entry.taxFreeSats,
    }),
    { gain: 0, unknown: 0, taxFree: 0 },
  );
  const rowsById = new Map(ledger.rows.map((row) => [row.id, row]));
  return (
    <div className="trades-body">
      <header className="trades-header">
        <h1>Buys &amp; sells</h1>
        <div className="trades-actions">
          {ledger.missing.length > 0 && (
            <button type="button" disabled={!active} onClick={jumpToMissing}>
              <span className="trade-marker is-missing" aria-hidden="true">
                ?
              </span>
              Next missing
              <span className="wallet-count">{ledger.missing.length.toLocaleString()}</span>
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={!active}
            aria-haspopup="dialog"
            aria-expanded={anchor?.kind === 'add'}
            onClick={(event) => setAnchor({ kind: 'add', element: event.currentTarget })}
          >
            <Plus size={14} aria-hidden="true" /> Add trade
          </button>
          {importSlot}
          <button
            type="button"
            disabled={!active}
            aria-haspopup="dialog"
            aria-expanded={anchor?.kind === 'payments'}
            onClick={(event) => setAnchor({ kind: 'payments', element: event.currentTarget })}
          >
            Payment accounts
          </button>
          <button
            type="button"
            disabled={!active}
            aria-haspopup="dialog"
            aria-expanded={anchor?.kind === 'export'}
            onClick={(event) => setAnchor({ kind: 'export', element: event.currentTarget })}
          >
            <Download size={14} aria-hidden="true" /> Export
          </button>
        </div>
      </header>
      {anchor?.kind === 'add' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title="Add trade"
          width={280}
          onClose={() => setAnchor(undefined)}
        >
          <ul className="trade-templates">
            {TEMPLATES.filter((template) => !template.needsAccount || accounts.length > 0).map(
              (template) => (
                <li key={template.label}>
                  <button type="button" onClick={() => addTrade(template)}>
                    {template.label}
                  </button>
                </li>
              ),
            )}
            <li>
              <button
                type="button"
                onClick={() => addTrade({ label: 'Blank', trade: () => ({ kind: 'buy' }) })}
              >
                Blank trade
              </button>
            </li>
          </ul>
        </AnchoredPopover>
      )}
      {anchor?.kind === 'export' && (
        <AnchoredPopover
          id={popoverId}
          anchor={anchor.element}
          title="Export trades"
          width={340}
          className="compact-controls"
          onClose={() => setAnchor(undefined)}
        >
          <div className="trade-export">
            <p className="small muted">
              {filtered
                ? `The ${visible.length.toLocaleString()} trades the filters show.`
                : `All ${visible.length.toLocaleString()} trades.`}
            </p>
            <p className="trade-export-warning">
              The files are not encrypted. Anyone who gets them can see what you bought, sold and
              paid.
            </p>
            <ul className="trade-templates">
              {EXPORTS.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => runExport(entry.id)}>
                    <Download size={13} aria-hidden="true" />
                    <span>
                      {entry.label}
                      <small className="muted">{entry.detail}</small>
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
          title="Payment accounts"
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
          title="Add venue account"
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
                onNotice(cause instanceof Error ? cause.message : 'Could not add the account.');
              }
            }}
          />
        </AnchoredPopover>
      )}
      {!hasWallets && (
        <p className="trades-notice small">
          Without wallets, trades cannot be linked to transactions yet. Add a wallet in Wallet to
          link them.
        </p>
      )}
      <dl className="trade-kpis" aria-label="Totals">
        <Kpi
          label="Bought"
          value={`${btc(kpis.boughtSats)} BTC`}
          detail={kpis.unknownAmountRows ? `${kpis.unknownAmountRows} without amount` : undefined}
        />
        <Kpi label="Sold" value={`${btc(kpis.soldSats)} BTC`} />
        <Kpi label="Net" value={`${btc(kpis.netSats)} BTC`} />
        <Kpi
          label="Spent"
          value={fiat(kpis.spent)}
          detail={kpis.received !== undefined ? `${fiat(kpis.received)} received` : undefined}
        />
        <Kpi
          label="Average buy price"
          value={fiat(kpis.averageBuyPrice, 'EUR', 0)}
          detail={
            kpis.averageBuyPriceWithFees !== undefined
              ? `${fiat(kpis.averageBuyPriceWithFees, 'EUR', 0)} with fees`
              : undefined
          }
        />
        <Kpi label="Average sell price" value={fiat(kpis.averageSellPrice, 'EUR', 0)} />
        <Kpi
          label="Premium paid on buys"
          value={fiat(kpis.premiumPaid)}
          detail={
            kpis.premiumEarned !== undefined
              ? `${fiat(kpis.premiumEarned)} earned on P2P sales`
              : undefined
          }
        />
        <Kpi
          label="Fees"
          value={fiat(kpis.feesFiat)}
          detail={kpis.feesSats ? `${btc(kpis.feesSats)} BTC` : undefined}
        />
        <div className="trade-kpi trade-kpi-split">
          <dt>Bought by class</dt>
          <dd>
            <ClassSplit split={kpis.boughtByClass} />
          </dd>
        </div>
      </dl>
      {kpis.otherCurrencyRows > 0 && (
        <p className="trades-notice small">
          {kpis.otherCurrencyRows.toLocaleString()} trades in other currencies are left out of the
          euro totals.
        </p>
      )}
      {onPrices && (
        <TradePrices
          workspace={workspace}
          series={series}
          rows={ledger.rows}
          active={active}
          onPrices={onPrices}
        />
      )}
      <TradeCharts charts={charts} />
      <section className="trades-section" aria-labelledby={`${popoverId}-accounts`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-accounts`}>Venue accounts</h2>
          {onOpenBlackBoxes && (
            <button
              type="button"
              className="text-button trades-section-link"
              disabled={!active}
              onClick={onOpenBlackBoxes}
            >
              All black boxes
            </button>
          )}
          <button
            type="button"
            disabled={!active}
            aria-haspopup="dialog"
            aria-expanded={anchor?.kind === 'account'}
            onClick={(event) => setAnchor({ kind: 'account', element: event.currentTarget })}
          >
            <Plus size={13} aria-hidden="true" /> Add account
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
                    <BlackBoxKindIcon kind={summary.kind} /> {summary.name}
                  </span>
                  <ProvenanceStatusBadge status={summary.status} />
                  <span className="trade-account-balance">
                    {summary.overdrawn && (
                      <span
                        className="trade-marker is-warning"
                        title="More left the account than buys and deposits explain"
                      >
                        !
                      </span>
                    )}
                    <strong>{btc(summary.balanceSats)} BTC</strong>
                    {summary.unknownAmounts > 0 && (
                      <small className="muted"> {summary.unknownAmounts} without amount</small>
                    )}
                  </span>
                  <span className="trade-account-flow small muted">
                    {btc(summary.boughtSats)} bought · {btc(summary.depositedSats)} deposited ·{' '}
                    {btc(summary.withdrawnSats)} withdrawn
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">
            Add your exchange accounts to book buys there and follow what you withdraw to your
            wallets.
          </p>
        )}
      </section>
      <section className="trades-section" aria-labelledby={`${popoverId}-ledger`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-ledger`}>Trades</h2>
          <span className="small muted">
            {filtered
              ? `${visible.length.toLocaleString()} of ${ledger.rows.length.toLocaleString()}`
              : ledger.rows.length.toLocaleString()}
          </span>
        </div>
        <div className="trade-filters compact-controls" role="group" aria-label="Filters">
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
            <span className="visually-hidden">From</span>
            <input
              type="date"
              aria-label="From"
              value={filters.from ?? ''}
              onChange={(event) =>
                setFilters({ ...filters, year: undefined, from: event.target.value || undefined })
              }
            />
          </label>
          <label className="trade-filter">
            <span className="visually-hidden">To</span>
            <input
              type="date"
              aria-label="To"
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
              { id: 'buy', name: 'Buys' },
              { id: 'sell', name: 'Sells' },
            ],
            (value) => ({
              ...filters,
              side: (value || undefined) as LedgerFilters['side'],
            }),
          )}
          {filterSelect(
            'Counterparty',
            filters.counterpartyIds?.[0] ?? '',
            counterpartyOptions,
            (value) => ({
              ...filters,
              counterpartyIds: single(value),
            }),
          )}
          {filterSelect(
            'Ramp',
            filters.rampKinds?.[0] ?? '',
            [
              ...RAMP_KINDS.map((kind) => ({ id: kind, name: RAMP_KIND_NAMES[kind] })),
              { id: 'none', name: 'No ramp kind' },
            ],
            (value) => ({ ...filters, rampKinds: single(value) as LedgerFilters['rampKinds'] }),
          )}
          {filterSelect(
            'Class',
            filters.kycGroups?.[0] ?? '',
            (Object.keys(KYC_GROUP_NAMES) as KycGroup[]).map((group) => ({
              id: group,
              name: KYC_GROUP_NAMES[group],
            })),
            (value) => ({ ...filters, kycGroups: single(value) as LedgerFilters['kycGroups'] }),
          )}
          {filterSelect(
            'Payment',
            filters.paymentAccountIds?.[0] ?? '',
            [
              ...(workspace.trades?.paymentAccounts ?? []).map((account) => ({
                id: account.id,
                name: account.name,
              })),
              { id: 'none', name: 'No payment account' },
            ],
            (value) => ({ ...filters, paymentAccountIds: single(value) }),
          )}
          {filterSelect(
            'Wallet or account',
            filters.holders?.[0] ?? '',
            holderOptions,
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
            Needs information
          </label>
          {filtered && (
            <button type="button" className="text-button" onClick={() => setFilters({})}>
              Clear filters
            </button>
          )}
        </div>
        {ledger.rows.length === 0 ? (
          <p className="trades-empty">
            No trades yet. Fiat values you record on purchases and sales appear here; add trades
            made outside your wallets with Add trade.
          </p>
        ) : (
          <div className="trade-table-scroll">
            <table className="trade-table">
              <thead>
                <tr>
                  {SORTABLE.map((column) => header(column.key, column.label, column.numeric))}
                  <th>Wallet or account</th>
                  {header('counterparty', 'Counterparty')}
                  {header('class', 'Class')}
                  <th>Payment</th>
                  <th>Reference</th>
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
                          aria-label={`Edit ${row.kind ? KIND_NAMES[row.kind].toLowerCase() : 'trade'}${row.occurredAt ? ` on ${row.occurredAt.slice(0, 10)}` : ''}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (selectedId === row.id) setSelectedId(undefined);
                            else open(row.id);
                          }}
                        >
                          <StatusMarker row={row} />
                        </button>
                      </td>
                      <td className="nowrap">
                        {tradeDateText(row) || <span className="muted">?</span>}
                      </td>
                      <td>{row.kind ? KIND_NAMES[row.kind] : <span className="muted">?</span>}</td>
                      <td className="numeric nowrap">
                        {row.sats === undefined ? (
                          <span className="muted">?</span>
                        ) : (
                          btc(
                            row.kind === 'sell' || row.kind === 'withdrawal' ? -row.sats : row.sats,
                          )
                        )}
                      </td>
                      <td className="numeric nowrap">{fiat(row.fiatAmount, row.fiatCurrency)}</td>
                      <td className="numeric nowrap">
                        {row.feeSats !== undefined
                          ? `${btc(row.feeSats)} BTC`
                          : fiat(row.feeFiat, row.fiatCurrency)}
                      </td>
                      <td className="numeric nowrap">{fiat(row.price, row.fiatCurrency, 0)}</td>
                      <td className="numeric nowrap">
                        {row.premiumPercent !== undefined && (
                          <span
                            title={
                              row.premiumSource === 'derived'
                                ? 'Derived from the market price'
                                : undefined
                            }
                          >
                            {percent(row.premiumPercent)}
                            {row.premiumSource === 'derived' && '*'}
                            {row.premiumFiat !== undefined && (
                              <small className="muted">
                                {' '}
                                {fiat(row.premiumFiat, row.fiatCurrency, 0)}
                              </small>
                            )}
                          </span>
                        )}
                      </td>
                      <td>
                        {row.accountId ? (
                          <span className="trade-holder">
                            <Landmark size={12} aria-hidden="true" />
                            {names.account(row.accountId)}
                          </span>
                        ) : row.walletIds.length ? (
                          <span className="trade-holder">
                            <WalletIcon size={12} aria-hidden="true" />
                            {names.holder(row)}
                          </span>
                        ) : (
                          ''
                        )}
                      </td>
                      <td className="trade-stacked">
                        <span>
                          {names.counterparty(row.counterpartyId)}
                          {row.partnerId && (
                            <small className="muted">
                              {' '}
                              with {names.counterparty(row.partnerId)}
                            </small>
                          )}
                        </span>
                        {(row.rampKind || row.platform) && (
                          <small className="muted">
                            {row.rampKind ? RAMP_KIND_NAMES[row.rampKind] : ''}
                            {row.rampKind && row.platform ? ' · ' : ''}
                            {row.platform}
                          </small>
                        )}
                      </td>
                      <td>{row.kycStatus && <ProvenanceStatusBadge status={row.kycStatus} />}</td>
                      <td className="trade-stacked">
                        <span>{names.paymentAccount(row.paymentAccountId)}</span>
                        {row.trade.method &&
                          METHOD_NAMES[row.trade.method] !==
                            names.paymentAccount(row.paymentAccountId) && (
                            <small className="muted">{METHOD_NAMES[row.trade.method]}</small>
                          )}
                      </td>
                      <td>
                        <span className="trade-ref-cell">
                          <span className="trade-ref" title={row.trade.externalRef}>
                            {row.trade.externalRef}
                          </span>
                          {!!row.trade.evidence?.length && (
                            <span
                              className="trade-evidence"
                              title={`${row.trade.evidence.length} evidence ${row.trade.evidence.length === 1 ? 'file' : 'files'}`}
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
          <p className="small muted">* Premium derived from the market price.</p>
        )}
      </section>
      <section className="trades-section" aria-labelledby={`${popoverId}-lots`}>
        <div className="trades-section-heading compact-controls">
          <h2 id={`${popoverId}-lots`}>Cost basis</h2>
          <label className="trade-filter">
            <span className="visually-hidden">Cost basis method</span>
            <select
              aria-label="Cost basis method"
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
              <option value="">Off</option>
              <option value="fifo">FIFO (first in, first out)</option>
              <option value="moving-average">Moving average (Austria)</option>
            </select>
          </label>
        </div>
        {!lots ? (
          <p className="small muted">
            Turn on a method to match sales against purchases and see gains and holding periods.
          </p>
        ) : (
          <>
            <dl className="trade-kpis compact">
              <Kpi
                label="Realised gain"
                value={fiat(realised.gain)}
                detail={
                  realised.unknown
                    ? `${realised.unknown} disposals with unknown cost or proceeds not included`
                    : undefined
                }
              />
              {method === 'fifo' && (
                <Kpi
                  label="Sold after one year"
                  value={`${btc(realised.taxFree)} BTC`}
                  title={ONE_YEAR_RULE}
                />
              )}
              <Kpi
                label="Disposals"
                value={disposals.length.toLocaleString()}
                detail={
                  lots.skipped.length
                    ? `${lots.skipped.length} trades left out until complete`
                    : undefined
                }
              />
            </dl>
            {disposals.length > 0 && (
              <div className="trade-table-scroll">
                <table className="trade-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Disposal</th>
                      <th className="numeric">BTC</th>
                      <th className="numeric">Proceeds</th>
                      <th className="numeric">Cost</th>
                      <th className="numeric">Gain</th>
                      {method === 'fifo' && <th className="numeric">Held days</th>}
                      {method === 'fifo' && <th title={ONE_YEAR_RULE}>After one year</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {[...disposals].reverse().map((entry) => {
                      const source = rowsById.get(entry.eventId);
                      const payment = lots.unrecorded.get(entry.eventId) === 'payment';
                      return (
                        <tr key={entry.eventId}>
                          <td className="nowrap">{entry.at.slice(0, 10)}</td>
                          <td>
                            {source ? (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => open(source.id)}
                              >
                                {KIND_NAMES[source.kind ?? 'sell']}
                                {source.counterpartyId
                                  ? `, ${names.counterparty(source.counterpartyId)}`
                                  : ''}
                              </button>
                            ) : payment ? (
                              'Payment from your wallets'
                            ) : (
                              'Disposal'
                            )}
                          </td>
                          <td className="numeric nowrap">{btc(entry.sats)}</td>
                          <td className="numeric nowrap">
                            {entry.proceeds === undefined ? (
                              <span className="muted">Unknown</span>
                            ) : (
                              fiat(entry.proceeds)
                            )}
                          </td>
                          <td className="numeric nowrap">
                            {entry.cost === undefined ? (
                              <span className="muted">Unknown</span>
                            ) : (
                              fiat(entry.cost)
                            )}
                          </td>
                          <td className="numeric nowrap">
                            {entry.gain === undefined ? (
                              <span className="muted">Unknown</span>
                            ) : (
                              fiat(entry.gain)
                            )}
                          </td>
                          {method === 'fifo' && (
                            <td className="numeric">
                              {entry.holdingDays ?? <span className="muted">Unknown</span>}
                            </td>
                          )}
                          {method === 'fifo' && (
                            <td>
                              {entry.taxFreeSats === entry.sats ? (
                                'Yes'
                              ) : entry.taxFreeSats > 0 ? (
                                `${btc(entry.taxFreeSats)} BTC`
                              ) : entry.unknownDateSats === entry.sats ? (
                                <span className="muted">Unknown</span>
                              ) : (
                                'No'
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
}

function ClassSplit({ split }: { split: Record<KycGroup, number> }) {
  const total = Object.values(split).reduce((sum, value) => sum + value, 0);
  if (!total) return <strong>Not recorded</strong>;
  const groups = (Object.keys(split) as KycGroup[]).filter((group) => split[group] > 0);
  return (
    <span className="trade-class-split">
      <span
        className="trade-class-bar"
        role="img"
        aria-label={groups
          .map((group) => `${KYC_GROUP_NAMES[group]} ${Math.round((split[group] / total) * 100)}%`)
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
          .map((group) => `${KYC_GROUP_NAMES[group]} ${Math.round((split[group] / total) * 100)}%`)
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
                {account.name}
                <small className="muted">
                  {' '}
                  {PAYMENT_TYPE_NAMES[account.type]}
                  {account.ibanLast4 ? ` ··${account.ibanLast4}` : ''}
                </small>
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => onChange((current) => removePaymentAccount(current, account.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">How you paid or were paid, such as Cash or a bank account.</p>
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
          aria-label="Payment account name"
          placeholder="Name, e.g. N26 current account"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <select
          aria-label="Payment account type"
          value={type}
          onChange={(event) => setType(event.target.value as PaymentAccountType)}
        >
          {PAYMENT_ACCOUNT_TYPES.map((entry) => (
            <option key={entry} value={entry}>
              {PAYMENT_TYPE_NAMES[entry]}
            </option>
          ))}
        </select>
        {type === 'bank' && (
          <input
            aria-label="Last four IBAN characters"
            placeholder="IBAN last 4"
            maxLength={4}
            value={last4}
            onChange={(event) => setLast4(event.target.value)}
          />
        )}
        <button type="submit">Add</button>
      </form>
      {error && (
        <p role="alert" className="small warning">
          {error}
        </p>
      )}
      <p className="small muted">
        Only the last four IBAN characters are kept, and exports never include them.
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
          <span>Own account</span>
          <select
            aria-label="Own account"
            value={existing}
            onChange={(event) => setExisting(event.target.value)}
          >
            <option value="">New account</option>
            {ownAccounts.map((party) => (
              <option key={party.id} value={party.id}>
                {names.counterparty(party.id) || 'Unnamed counterparty'}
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
              aria-label="Account name"
              placeholder="e.g. Kraken account"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="trade-field">
            <span>Venue class</span>
            <select
              aria-label="Venue class"
              value={kycClass}
              onChange={(event) => setKycClass(event.target.value as typeof kycClass)}
            >
              <option value="kyc">KYC</option>
              <option value="noKyc">noKYC</option>
              <option value="">Not classified</option>
            </select>
          </label>
        </>
      )}
      <button type="submit" className="primary" disabled={!existing && !name.trim()}>
        Add account
      </button>
    </form>
  );
}

/** Binds the workspace controller to the view Workspace mounts. */
export function TradesWorkbench({ workspace }: { workspace: WorkspaceController }) {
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
      aria-label="Buys and sells workspace"
    >
      <TradesWorkbenchView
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
        onNotice={setNotice}
        onOpenRecord={(ids) => actions.openRecord(ids, 'show')}
        onOpenBlackBoxes={() => workspace.provenance.actions.openSection('accounts')}
        importSlot={
          <TradeImportAction
            workspace={activeWorkspace}
            active={
              viewOwner === activeWorkspace.id &&
              workbench === 'trades' &&
              !lockingWorkspace &&
              !tour.step
            }
            onChange={(update) => edit(update, true)}
            onNotice={setNotice}
          />
        }
      />
    </section>
  );
}
