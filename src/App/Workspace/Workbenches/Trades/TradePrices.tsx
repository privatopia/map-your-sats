import { displayDay } from './tradesView';
import { useTranslation, useLocale } from '../../../i18n';
import { useEffect, useEffectEvent, useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import {
  fetchPriceHistory,
  PriceHistoryError,
} from '../../../../Core/Workspace/Trades/prices/priceApi';
import {
  withPriceSeries,
  workspacePriceSeries,
} from '../../../../Core/Workspace/Trades/prices/priceCache';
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

/** A price source by name, as the price status and the FIFO export name it. */
export const PRICE_SOURCE_NAMES: Record<PriceSource, string> = {
  mempool: 'your mempool',
  'mempool.space': 'mempool.space',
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
  return (['hourly', 'daily', 'weekly', 'sparse'] as const).filter((entry) => found.has(entry));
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
  const locale = useLocale();
  const t = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ kind: 'not-configured' | 'error'; message: string }>();
  const store = (next: PriceSeries) => {
    withPriceSeries(workspace, next);
    onPrices((current) => withPriceSeries(current, next));
    setProblem(undefined);
  };
  const [request, setRequest] = useState<{ previous?: string }>();
  const previous = series?.fetchedAt;
  const workspaceId = workspace.id;
  const network = workspace.network;
  const loaded = useEffectEvent((next: PriceSeries) => {
    onPrices((current) =>
      current.id === workspaceId &&
      current.network === network &&
      workspacePriceSeries(current, 'EUR')?.fetchedAt === previous
        ? withPriceSeries(current, next)
        : current,
    );
  });
  useEffect(() => {
    if (!active || HOSTED_MODE || (previous && request?.previous !== previous)) return;
    const controller = new AbortController();
    // Reflect the lifetime of the request started by opening this workspace or pressing Refresh.
    // oxlint-disable-next-line react/set-state-in-effect
    setBusy(true);
    setProblem(undefined);
    fetchPriceHistory(network, 'EUR', { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) loaded(next);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setProblem(
            error instanceof PriceHistoryError && error.code === 'not-configured'
              ? { kind: 'not-configured', message: '' }
              : {
                  kind: 'error',
                  message: error instanceof Error ? error.message : 'Could not load price history.',
                },
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      setBusy(false);
    };
  }, [active, workspaceId, network, previous, request]);
  const importFailed = (reason: string) =>
    setProblem({
      kind: 'error',
      message: t('Could not import prices: {reason}', { reason: t(reason) }),
    });
  const importFile = (file: File) => {
    if (file.size > MAX_PRICE_FILE_BYTES) {
      importFailed('the file exceeds 20 MB.');
      return;
    }
    file
      .text()
      .then((text) => {
        const parsed = parsePriceFile(text, 'EUR', { fileName: file.name });
        store({ currency: 'EUR', fetchedAt: new Date().toISOString(), ...parsed });
      })
      .catch((error: unknown) =>
        importFailed(error instanceof Error ? error.message : 'unreadable file'),
      );
  };
  const used = series ? resolutions(series, rows) : [];
  const resolution =
    used.length > 1
      ? t('{resolution}, {older} for older dates', {
          resolution: t(used[0]),
          older: used
            .slice(1)
            .map((r) => t(r))
            .join(t(' and ')),
        })
      : used[0] && t(used[0]);
  return (
    <div className="trade-prices compact-controls" role="group" aria-label={t('Market prices')}>
      <span className="trade-prices-status small">
        {series ? (
          <>
            {t('Market prices from') + ' '}
            {t(PRICE_SOURCE_NAMES[series.source])}
            {resolution ? `, ${resolution}` : ''}
            {' · ' + displayDay(new Date(series.points[0][0] * 1000).toISOString(), locale)}
            {' – ' +
              displayDay(
                new Date(series.points[series.points.length - 1][0] * 1000).toISOString(),
                locale,
              )}
            {t(', refreshed')}{' '}
            <time dateTime={series.fetchedAt}>
              {displayDay(series.fetchedAt, locale)} {series.fetchedAt.slice(11, 16)} UTC
            </time>
            {t('. Prices you enter as a premium win.')}
          </>
        ) : busy ? (
          t('Loading EUR market prices…')
        ) : (
          t('No EUR market prices loaded.')
        )}
      </span>
      <button
        type="button"
        disabled={!active || busy || HOSTED_MODE}
        title={HOSTED_MODE ? t('Browser-only mode cannot refresh prices.') : undefined}
        onClick={() => setRequest({ previous })}
      >
        <RefreshCw size={13} aria-hidden="true" className={busy ? 'is-spinning' : undefined} />
        {busy ? t('Refreshing prices') : t('Refresh prices')}
      </button>
      <label className={`text-button trade-prices-file${active ? '' : ' is-disabled'}`}>
        <Upload size={13} aria-hidden="true" />
        {' ' + t('Import prices')}
        <input
          type="file"
          className="visually-hidden"
          aria-label={t('Import a price file')}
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
          {t('Browser-only mode cannot refresh prices. Import a price file, or')}{' '}
          <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
            {t('host Map Your Sats yourself')}
          </a>{' '}
          {t('to load them from your mempool.')}
        </p>
      )}
      {problem?.kind === 'not-configured' && (
        <p className="trade-prices-hint small" role="status">
          {t('Prices from your mempool are not set up for this network.')}{' '}
          <a href={deploymentPricesUrl()} target="_blank" rel="noreferrer">
            {t('How to set them up')}
          </a>
          {t(', or import a price file instead.')}
        </p>
      )}
      {problem?.kind === 'error' && (
        <p className="trade-prices-hint small warning" role="alert">
          {t(problem.message)}
        </p>
      )}
    </div>
  );
}
