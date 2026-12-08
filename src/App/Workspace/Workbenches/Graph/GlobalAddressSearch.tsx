import { useState } from 'react';
import type { WorkspaceController } from '../../useWorkspace';
import { scannedHopContext, type HopContext } from './Explorer/adapter/compactHopContext';
import { useTranslation } from '../../../i18n';
import { usePrivate } from '../../../privacyMode';
import { addressBalanceSats } from '../../../../Core/ChainData/observations';
import { formatSats } from '../../../../Core/Formatting';

const short = (s: string) => (s.length > 21 ? s.slice(0, 11) + '…' + s.slice(-7) : s);

export function GlobalAddressSearch({
  workspace,
  context,
  show,
}: {
  workspace: WorkspaceController;
  context?: HopContext;
  show: (value?: HopContext) => void;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const search = workspace.globalScan;
  const { report, busy } = search;
  const status = search.message && t(search.message.text, search.message.values);
  const [depth, setDepth] = useState(3);
  const [panel, setPanel] = useState<'balances' | 'connections'>();
  const [chosen, choose] = useState('');
  function inspect(value?: HopContext) {
    show(value);
    if (value) setPanel(undefined);
  }
  const data = workspace.activeWorkspace!.chainData;
  const balances = new Map(Object.entries(data.addressBalances ?? {}));
  const observed = new Set([...balances.keys(), ...Object.keys(data.addressUtxos ?? {})]);
  const funded = [...observed]
    .flatMap((address) => {
      const balance = balances.get(address),
        coins = data.addressUtxos?.[address];
      const latest =
        coins && (!balance || Date.parse(coins.checkedAt) > Date.parse(balance.checkedAt))
          ? coins
          : balance;
      const amount = addressBalanceSats(latest);
      return latest && amount !== undefined && amount > 0 ? [{ address, amount, latest }] : [];
    })
    .sort((a, b) => b.amount - a.amount);
  const available = [...(report?.neighborhoods ?? [])]
    .filter(([, txs]) => txs.size)
    .map(([address]) => address);
  // An empty choice shows every scanned address.
  const selected = available.includes(chosen) ? chosen : '';
  const contextFor = (address: string) =>
    report && (address ? { report, addresses: [address] } : scannedHopContext(report));
  const focused = context?.addresses.length === 1 ? context.addresses[0] : selected;
  return (
    <div className="global-address-search">
      <div className="graph-statement-tools">
        <button
          type="button"
          aria-expanded={panel === 'connections'}
          onClick={() => setPanel(panel === 'connections' ? undefined : 'connections')}
        >
          {t('Connections')}
        </button>
        <button
          type="button"
          aria-expanded={panel === 'balances'}
          onClick={() => setPanel(panel === 'balances' ? undefined : 'balances')}
        >
          {observed.size
            ? t('Address balances ({count} funded)', { count: funded.length })
            : t('Address balances')}
        </button>
        {context && <button onClick={() => show(undefined)}>{t('Hide hop context')}</button>}
        {busy && (
          <>
            <span role="status">{status}</span>
            <button onClick={search.cancel}>{t('Cancel search')}</button>
          </>
        )}
      </div>
      {panel && (
        <section
          className="global-search-results"
          aria-label={t(panel === 'balances' ? 'Workspace balances' : 'Workspace connections')}
        >
          {!search.ready && (
            <p>
              {workspace.statementPaths.offlineReason ||
                t('Connect your backend to run a new search.')}
            </p>
          )}
          {panel === 'connections' ? (
            <>
              <label>
                {t('Hops each way')}{' '}
                <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <button
                disabled={busy || !search.ready}
                onClick={() => void search.run('connections', depth)}
              >
                {t('Scan all connections')}
              </button>
              {report && (
                <>
                  <p>
                    {t(
                      report.connections.length === 1 && !report.moreConnections
                        ? '{count} address pair shares an observed transaction within {hops} hops per side.'
                        : '{count} address pairs share an observed transaction within {hops} hops per side.',
                      {
                        count: report.connections.length + (report.moreConnections ? '+' : ''),
                        hops: report.hops,
                      },
                    )}
                    {report.partial
                      ? ' ' + t('Partial scan. Some branches or histories could not be checked.')
                      : ''}
                  </p>
                  {available.length > 0 && (
                    <div className="statement-controls">
                      <label>
                        <input
                          type="checkbox"
                          checked={!!context}
                          onChange={(e) =>
                            inspect(e.target.checked ? contextFor(focused) : undefined)
                          }
                        />{' '}
                        {t('Show hop context on whiteboard')}
                      </label>
                      <label>
                        {t('Focus address')}{' '}
                        <select
                          value={focused}
                          onChange={(e) => {
                            choose(e.target.value);
                            if (context) show(contextFor(e.target.value));
                          }}
                        >
                          <option value="">{t('All addresses')}</option>
                          {available.map((a) => (
                            <option key={a} value={a}>
                              {mask(a)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  {report.connections.length > 0 && (
                    <details>
                      <summary>{t('Connected address pairs')}</summary>
                      <ul>
                        {report.connections.map((c) => (
                          <li key={c.left + ':' + c.right}>
                            <button
                              title={mask(c.left) + ' / ' + mask(c.right)}
                              onClick={() =>
                                inspect({
                                  report,
                                  addresses: [c.left, c.right],
                                  meeting: c.meeting,
                                })
                              }
                            >
                              {mask(short(c.left))} ↔ {mask(short(c.right))}
                            </button>{' '}
                            · {t('shared transaction')}{' '}
                            <code title={mask(c.meeting)}>{mask(short(c.meeting))}</code>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <button
                disabled={busy || !search.ready}
                onClick={() => void search.run('balances', depth)}
              >
                {t('Check all balances')}
              </button>
              {observed.size > 0 ? (
                <p>
                  {t(
                    '{funded} funded out of {total} addresses with a saved check. Includes unconfirmed amounts.',
                    { funded: funded.length, total: observed.size },
                  )}
                </p>
              ) : (
                <p>{t('No saved balance checks.')}</p>
              )}
              {!!funded.length && (
                <ul>
                  {funded.map(({ address, amount, latest }) => (
                    <li key={address}>
                      <code>{mask(address)}</code> · <strong>{mask(formatSats(amount))}</strong> ·{' '}
                      {new Date(latest.checkedAt).toLocaleString()}
                      {search.failed?.includes(address) ? ' · ' + t('refresh failed') : ''}
                    </li>
                  ))}
                </ul>
              )}
              {!!search.failed?.length && (
                <details>
                  <summary>
                    {t(
                      search.failed.length === 1
                        ? '{count} balance could not be refreshed'
                        : '{count} balances could not be refreshed',
                      { count: search.failed.length },
                    )}
                  </summary>
                  <ul>
                    {search.failed.map((a) => (
                      <li key={a}>{mask(a)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          {!busy && status && <p role="status">{status}</p>}
        </section>
      )}
    </div>
  );
}
