import { useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import {
  fetchPriceHistory,
  PriceHistoryError,
} from '../../../../Core/Workspace/Trades/prices/priceApi';
import { withPriceSeries } from '../../../../Core/Workspace/Trades/prices/priceCache';
import {
  parsePriceFile,
  priceAt,
  type PriceResolution,
  type PriceSeries,
  type PriceSource,
} from '../../../../Core/Workspace/Trades/prices/priceSeries';
import type { LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { HOSTED_MODE, SELF_HOSTING_URL } from '../../../../buildMode';

const SOURCE_NAMES: Record<PriceSource, string> = {
  mempool: 'your mempool',
  'mempool-json': 'a mempool file',
  'kraken-ohlcvt': 'a Kraken price file',
  'date-price': 'a price file',
};

/** The deployment guide's price section in the source repository this build came from. */
const deploymentPricesUrl = () =>
  `${typeof __SOURCE_URL__ === 'string' ? __SOURCE_URL__ : ''}/blob/main/docs/deployment.md#optional-historical-prices-from-your-mempool-instance`;
const MAX_PRICE_FILE_BYTES = 20_000_000;

/** Resolutions of the prices the dated trades use, finest first. */
function resolutions(series: PriceSeries, rows: readonly LedgerRow[]): PriceResolution[] {
  const found = new Set<PriceResolution>();
  for (const row of rows)
    if (row.time !== undefined) {
      const lookup = priceAt(series, new Date(row.time));
      if (lookup) found.add(lookup.resolution);
    }
  return (['daily', 'weekly', 'sparse'] as const).filter((entry) => found.has(entry));
}

/** Where market prices come from, how fine they are and when they were refreshed, with
 * Refresh prices (through the backend's mempool proxy) and a price file import. */
export function TradePrices({
  workspace,
  series,
  rows,
  active,
  onPrices,
}: {
  workspace: Workspace;
  series: PriceSeries | undefined;
  rows: readonly LedgerRow[];
  active: boolean;
  /** Stores a price series; disposable public data, so not an undo step. */
  onPrices: (update: (workspace: Workspace) => Workspace) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ kind: 'not-configured' | 'error'; message: string }>();
  const store = (next: PriceSeries) => {
    withPriceSeries(workspace, next);
    onPrices((current) => withPriceSeries(current, next));
    setProblem(undefined);
  };
  const refresh = () => {
    setBusy(true);
    fetchPriceHistory(workspace.network, 'EUR')
      .then(store, (error: unknown) =>
        setProblem(
          error instanceof PriceHistoryError && error.code === 'not-configured'
            ? { kind: 'not-configured', message: '' }
            : {
                kind: 'error',
                message: error instanceof Error ? error.message : 'Could not load price history.',
              },
        ),
      )
      .finally(() => setBusy(false));
  };
  const importFailed = (reason: string) =>
    setProblem({ kind: 'error', message: `Could not import prices: ${reason}` });
  const importFile = (file: File) => {
    if (file.size > MAX_PRICE_FILE_BYTES) {
      importFailed('the file exceeds 20 MB.');
      return;
    }
    file
      .text()
      .then((text) => {
        const parsed = parsePriceFile(text, 'EUR');
        store({ currency: 'EUR', fetchedAt: new Date().toISOString(), ...parsed });
      })
      .catch((error: unknown) =>
        importFailed(error instanceof Error ? error.message : 'unreadable file'),
      );
  };
  const used = series ? resolutions(series, rows) : [];
  const resolution =
    used.length > 1 ? `${used[0]}, ${used.slice(1).join(' and ')} for older dates` : used[0];
  return (
    <div className="trade-prices compact-controls" role="group" aria-label="Market prices">
      <span className="trade-prices-status small">
        {series ? (
          <>
            Market prices from {SOURCE_NAMES[series.source]}
            {resolution ? `, ${resolution}` : ''}, refreshed{' '}
            <time dateTime={series.fetchedAt}>
              {series.fetchedAt.slice(0, 16).replace('T', ' ')} UTC
            </time>
            . Prices you enter as a premium win.
          </>
        ) : (
          'No market prices yet. Premiums and market prices appear once prices are loaded.'
        )}
      </span>
      <button
        type="button"
        disabled={!active || busy || HOSTED_MODE}
        title={HOSTED_MODE ? 'Browser-only mode cannot refresh prices.' : undefined}
        onClick={refresh}
      >
        <RefreshCw size={13} aria-hidden="true" className={busy ? 'is-spinning' : undefined} />
        {busy ? 'Refreshing prices' : 'Refresh prices'}
      </button>
      <label className={`text-button trade-prices-file${active ? '' : ' is-disabled'}`}>
        <Upload size={13} aria-hidden="true" /> Import prices
        <input
          type="file"
          className="visually-hidden"
          aria-label="Import a price file"
          accept=".csv,.json,.txt"
          disabled={!active}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) importFile(file);
          }}
        />
      </label>
      {HOSTED_MODE && !series && !problem && (
        <p className="trade-prices-hint small" role="status">
          Browser-only mode cannot refresh prices. Import a price file, or{' '}
          <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
            host Map Your Sats yourself
          </a>{' '}
          to load them from your mempool.
        </p>
      )}
      {problem?.kind === 'not-configured' && (
        <p className="trade-prices-hint small" role="status">
          Prices from your mempool are not set up for this network.{' '}
          <a href={deploymentPricesUrl()} target="_blank" rel="noreferrer">
            How to set them up
          </a>
          , or import a price file instead.
        </p>
      )}
      {problem?.kind === 'error' && (
        <p className="trade-prices-hint small warning" role="alert">
          {problem.message}
        </p>
      )}
    </div>
  );
}
