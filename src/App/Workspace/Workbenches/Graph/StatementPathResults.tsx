import { useEffect, useState } from 'react';
import { btc } from '../Trades/tradesView';
import { useTranslation } from '../../../i18n';
import { usePrivate } from '../../../privacyMode';
import type { StatementSearch } from '../../useStatementPaths';
import type {
  StatementPath,
  StatementPathReport,
} from '../../../../Core/Workspace/Trades/statementPaths';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';

const reasons: Record<StatementPathReport['issues'][number]['reason'], string> = {
  'missing-address': 'No BTC address in this booking',
  address: 'No valid BTC address for this network',
  amount: 'BTC amount missing',
  date: 'Booking date missing',
  ambiguous: 'Multiple possible bookings or outputs',
  unmatched: 'No matching confirmed output for this address, amount and booking date',
  'history-unavailable': 'Could not load the address history',
  timeout: 'The node lookup timed out',
  'rate-limited': 'The service asked for fewer requests. Retry later.',
  unavailable: 'Could not load the historical transaction',
  unconfirmed: 'Matching output is unconfirmed',
  placement: 'Confirmation status unknown',
  blocktime: 'Block time missing for a matching output',
  history: 'Address history exceeds the lookup limit',
};
export type StatementPathControls = StatementSearch & {
  open: (path: StatementPath) => void;
  offlineReason?: string;
  recheck?: () => void;
};

const lookupFailures = new Set<StatementPathReport['issues'][number]['reason']>([
  'unavailable',
  'history-unavailable',
  'timeout',
  'rate-limited',
  'placement',
  'blocktime',
]);
function resultStatus(search: StatementPathControls): string {
  switch (search.status) {
    case 'address':
      return 'Checking addresses ({done}/{total})';
    case 'path':
      return 'Tracing deposits ({done}/{total})';
    case 'failed':
      return 'Node lookup failed. Check the connection and try again.';
    case 'cancelled':
      return 'Search stopped.';
    case 'done': {
      const report = search.report;
      if (report?.paths.length) return 'Paths found: {count}';
      const failedLookup = report?.issues.some(({ reason }) => lookupFailures.has(reason));
      if (!report?.traced)
        return failedLookup
          ? 'Node lookup incomplete. Path search did not start.'
          : 'Path search did not start. No eligible withdrawal and deposit outputs to trace.';
      if (report.partial || failedLookup) return 'Path search incomplete.';
      return 'No path found within six transaction hops in the checked data.';
    }
    default:
      return 'Preparing search…';
  }
}

export function StatementPathResults({
  search,
  accountName,
}: {
  search: StatementPathControls;
  accountName: (b: Trade) => string;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const [limit, setLimit] = useState(10);
  const { report, status } = search;
  const { activate, hasPair } = search;
  useEffect(() => {
    if (hasPair) activate();
  }, [activate, hasPair]);
  if (!hasPair) return null;
  const running = status === 'address' || status === 'path' || status === 'idle';
  const retryLookup =
    status === 'failed' ||
    report?.partial ||
    report?.issues.some(({ reason }) => lookupFailures.has(reason));
  return (
    <section className="statement-paths" aria-label={t('On-chain paths')}>
      <h2>{t('On-chain paths')}</h2>
      {status === 'offline' ? (
        <div>
          <p role="status">{t(search.offlineReason ?? 'Path search is paused.')}</p>
          {search.recheck && (
            <button type="button" onClick={search.recheck}>
              {t('Check connection again')}
            </button>
          )}
        </div>
      ) : (
        <>
          <p role="status">
            {t(resultStatus(search), {
              count: report?.paths.length ?? 0,
              done: search.completed ?? 0,
              total: search.total ?? 0,
            })}
          </p>
          <button type="button" onClick={running ? search.cancel : search.retry}>
            {t(running ? 'Stop search' : retryLookup ? 'Retry lookup' : 'Search again')}
          </button>
        </>
      )}
      {report && (
        <>
          {report.partial && (
            <p>{t('Part of the search reached a limit or could not load transaction data.')}</p>
          )}
          {report.paths.length > 0 && (
            <p>
              {t(
                'The transactions show a spending path. Wallet ownership and the FIFO allocation require separate evidence.',
              )}
            </p>
          )}
          {report.paths.slice(0, limit).map((p) => (
            <details key={p.withdrawal.id + p.deposit.id + p.outpoints.join('/')}>
              <summary>
                {accountName(p.withdrawal)} → {accountName(p.deposit)} ·{' '}
                {p.transactions.length === 1
                  ? t('Same Bitcoin output')
                  : t('Transaction hops: {count}', { count: p.transactions.length - 1 })}
              </summary>
              <p>
                {[p.withdrawal, p.deposit]
                  .map((b) =>
                    [
                      accountName(b),
                      b.occurredAt?.slice(0, 10),
                      mask(btc(b.sats)) + ' BTC',
                      b.externalRef && mask(b.externalRef),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  )
                  .join(' → ')}
              </p>
              <ol>
                {p.outpoints.map((point) => (
                  <li key={point}>
                    <code>{mask(point.slice(4))}</code>
                  </li>
                ))}
              </ol>
              <button type="button" onClick={() => search.open(p)}>
                {t('Open path in Flow')}
              </button>
            </details>
          ))}
          {report.paths.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 20)}>
              {t('Show more')}
            </button>
          )}
          {report.issues.length > 0 && (
            <details>
              <summary>
                {t('Bookings without an on-chain match ({count})', { count: report.issues.length })}
              </summary>
              <LookupIssues issues={report.issues} accountName={accountName} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

function LookupIssues({
  issues,
  accountName,
}: {
  issues: StatementPathReport['issues'];
  accountName: (booking: Trade) => string;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const [limit, setLimit] = useState(10);
  const groups = new Map<(typeof issues)[number]['reason'], typeof issues>();
  for (const issue of issues) {
    const group = groups.get(issue.reason);
    if (group) group.push(issue);
    else groups.set(issue.reason, [issue]);
  }
  return (
    <>
      {[...groups]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reason, rows]) => (
          <details key={reason}>
            <summary>
              {t(reasons[reason])} ({rows.length})
            </summary>
            <ul>
              {rows.slice(0, limit).map(({ booking, candidateOutput }) => (
                <li key={booking.id}>
                  {[
                    accountName(booking),
                    t(booking.kind === 'withdrawal' ? 'Withdrawal' : 'Deposit'),
                    booking.occurredAt?.slice(0, 10),
                    booking.externalRef && mask(booking.externalRef),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  {candidateOutput && (
                    <div>
                      {t('Possible output')} <code>{mask(candidateOutput.slice(4))}</code>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {rows.length > limit && (
              <button type="button" onClick={() => setLimit(limit + 20)}>
                {t('Show more')}
              </button>
            )}
          </details>
        ))}
    </>
  );
}
