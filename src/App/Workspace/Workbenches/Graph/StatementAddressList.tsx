import { addressToScriptHash } from '../../../../Core/Bitcoin';
import { StatementPathResults, type StatementPathControls } from './StatementPathResults';
import { indexAddressHistoryTransactions } from './Address/addressHistory';
import { useId, useMemo, useState } from 'react';
import { statementAddressListData } from './statementAddressListData';
import {
  setAddressOwnership,
  type OwnWalletDecisionStatus,
} from '../../../../Core/Workspace/Annotations/ownWallets';
import {
  buildTradeLedger,
  withdrawalAddressQuestions,
} from '../../../../Core/Workspace/Trades/ledger';
import type { Trade } from '../../../../Core/Workspace/Trades/tradeRecords';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { useTranslation, useLocale } from '../../../i18n';
import { usePrivacyMode, usePrivate } from '../../../privacyMode';
import { btc, tradeDateText } from '../Trades/tradesView';
import './statement-address-map.css';

import { SelectionCheckbox } from '../../Selection/SelectionToolbar';
import { useSelectionSubjects, type EntitySelection } from '../../Selection/useEntitySelection';
import { addressReference } from '../../../../Core/Workspace/entityReferences';

const pageSize = 8;

function Pages({
  page,
  pages,
  change,
}: {
  page: number;
  pages: number;
  change: (page: number) => void;
}) {
  const t = useTranslation();
  return (
    pages > 1 && (
      <div className="statement-pages">
        <button type="button" disabled={!page} onClick={() => change(page - 1)}>
          {t('Previous')}
        </button>
        <span>{t('Page {page} of {total}', { page: page + 1, total: pages })}</span>
        <button type="button" disabled={page + 1 === pages} onClick={() => change(page + 1)}>
          {t('Next')}
        </button>
      </div>
    )
  );
}

function Bookings({
  entries,
  accounts,
  showRaw,
  open,
}: {
  entries: Trade[];
  accounts: Map<string, string>;
  showRaw?: boolean;
  open?: (id: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const mask = usePrivate();
  const [requested, setPage] = useState(0);
  const pages = Math.ceil(entries.length / 20);
  const page = Math.max(0, Math.min(requested, pages - 1));
  const sorted = useMemo(
    () =>
      [...entries].sort(
        (a, b) => (Date.parse(b.occurredAt ?? '') || 0) - (Date.parse(a.occurredAt ?? '') || 0),
      ),
    [entries],
  );
  return (
    <>
      <div className="trade-table-scroll">
        <table className="trade-table">
          <thead>
            <tr>
              {[
                'Date',
                'Exchange / source',
                'Type',
                'BTC',
                ...(showRaw ? ['Reported address'] : []),
                'Booking reference',
              ].map((h) => (
                <th key={h} scope="col">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(page * 20, (page + 1) * 20).map((e) => (
              <tr key={e.id}>
                <td>
                  {e.occurredAt
                    ? tradeDateText(
                        { occurredAt: e.occurredAt, time: Date.parse(e.occurredAt) },
                        locale,
                      )
                    : t('Unknown')}
                </td>
                <td>{mask(accounts.get(e.accountId ?? e.source!) ?? '')}</td>
                <td>{t(e.kind === 'deposit' ? 'Deposit' : 'Withdrawal')}</td>
                <td>{e.sats === undefined ? t('Unknown') : mask(btc(e.sats, locale))}</td>
                {showRaw && (
                  <td>
                    <code>{e.address ? mask(e.address) : t('Not recorded')}</code>
                  </td>
                )}
                <td>
                  {open ? (
                    <button type="button" className="text-button" onClick={() => open(e.id)}>
                      {e.externalRef ? mask(e.externalRef) : t('Open booking')}
                    </button>
                  ) : (
                    (e.externalRef && mask(e.externalRef)) || t('Not recorded')
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pages page={page} pages={pages} change={setPage} />
    </>
  );
}

function LoadedActivity({ txids, open }: { txids: string[]; open: (id: string) => void }) {
  const t = useTranslation();
  const mask = usePrivate();
  const [requested, setPage] = useState(0);
  const pages = Math.ceil(txids.length / 20);
  const page = Math.min(requested, pages - 1);
  return (
    <details>
      <summary>
        {t('Loaded transactions for this address ({count})', { count: txids.length })}
      </summary>
      <ul className="statement-txids">
        {txids.slice(page * 20, (page + 1) * 20).map((id) => (
          <li key={id}>
            <button type="button" className="text-button" onClick={() => open(id)}>
              {mask(id)}
            </button>
          </li>
        ))}
      </ul>
      <Pages page={page} pages={pages} change={setPage} />
    </details>
  );
}

export function StatementAddressList({
  workspace,
  selection,
  openBooking,
  pathSearch,
  openTransaction,
  selectedLocation,
  lookup,
  onChange,
}: {
  selection?: EntitySelection;
  lookup?: (reference: string) => void;
  selectedLocation?: { kind: 'venue' | 'wallet'; id: string };
  onChange?: (update: (w: Workspace) => Workspace) => void;
  workspace: Workspace;
  openBooking?: (id: string) => void;
  pathSearch?: StatementPathControls;
  openTransaction: (txid: string) => void;
}) {
  const t = useTranslation();
  const hidden = usePrivacyMode();
  const mask = usePrivate();
  const titleId = useId();
  const { network, wallets, trades, annotations, chainData, counterparties } = workspace;
  const { graphNodeIds, hiddenNodeIds } = workspace.view;
  const paths = pathSearch?.report?.paths;
  const data = useMemo(
    () =>
      statementAddressListData(
        {
          network,
          wallets,
          trades,
          annotations,
          chainData,
          counterparties,
          view: { graphNodeIds, hiddenNodeIds },
        },
        paths,
      ),
    [
      network,
      wallets,
      trades,
      annotations,
      chainData,
      counterparties,
      graphNodeIds,
      hiddenNodeIds,
      paths,
    ],
  );
  const addressSubjects = useMemo(
    () => new Set(data.addresses.map((n) => addressReference(n.address))),
    [data.addresses],
  );
  useSelectionSubjects(selection, addressSubjects);
  const questions = useMemo(
    () =>
      new Set(
        withdrawalAddressQuestions(
          buildTradeLedger(
            { network, wallets, trades, annotations, chainData, counterparties },
            undefined,
          ),
        ).keys(),
      ),
    [network, wallets, trades, annotations, chainData, counterparties],
  );
  const [error, setError] = useState('');
  const decide = (addresses: string[], status: OwnWalletDecisionStatus | 'unknown') => {
    setError('');
    try {
      onChange?.((w) => {
        if (w.id !== workspace.id || w.network !== network) return w;
        return setAddressOwnership(w, addresses, status);
      });
    } catch (err) {
      setError(t(err instanceof Error ? err.message : 'Unable to update address ownership.'));
    }
  };
  const [query, setQuery] = useState('');
  const [requested, setPage] = useState(0);
  const [picked, setPicked] = useState<string | null>();
  const locationValue = selectedLocation ? selectedLocation.kind + ':' + selectedLocation.id : '';
  const [location, setLocation] = useState(locationValue);
  const [lastRequest, setLastRequest] = useState(selectedLocation);
  if (lastRequest !== selectedLocation) {
    setLastRequest(selectedLocation);
    setLocation(locationValue);
    setQuery('');
    setPage(0);
    setPicked(undefined);
  }
  const filter = location.startsWith('venue:') ? location.slice(6) : '';
  const wallet = location.startsWith('wallet:') ? location.slice(7) : '';
  const result = useMemo(() => {
    const text = query.trim().toLowerCase();
    return data.addresses.filter(
      (n) =>
        (!filter || n.accounts.has(filter)) &&
        (!wallet || n.walletIds.has(wallet)) &&
        (!text || [n.address, ...n.wallets].some((s) => s.toLowerCase().includes(text))),
    );
  }, [data.addresses, filter, wallet, query]);
  const pages = Math.ceil(result.length / pageSize);
  const page = Math.max(0, Math.min(requested, pages - 1));
  const nodes = result.slice(page * pageSize, (page + 1) * pageSize);
  const selected =
    nodes.find((n) => n.script === picked) ??
    (picked !== null && (!!selectedLocation || nodes.length === 1) ? nodes[0] : undefined);
  const selectedTxids = selected
    ? [
        ...(indexAddressHistoryTransactions(workspace)
          .matchesByScripthash.get(selected.script)
          ?.keys() ?? []),
      ]
    : [];
  const bookings = selected?.bookings ?? [];
  const listed = filter ? bookings.filter((b) => (b.accountId ?? b.source) === filter) : bookings;
  const missing = wallet
    ? []
    : data.missing.filter((b) => !filter || (b.accountId ?? b.source) === filter);
  const annotation = selected && annotations.entities[addressReference(selected.address)];
  const evidence = selected && (
    <section className="statement-evidence" aria-label={t('Address bookings')}>
      <h3>
        <code>{mask(selected.address)}</code>
      </h3>
      {annotation?.label && <strong>{mask(annotation.label)}</strong>}
      {annotation?.note && <p style={{ whiteSpace: 'pre-wrap' }}>{mask(annotation.note)}</p>}
      {selected.wallets.length > 0 && (
        <p>{t('Wallet') + ' · ' + selected.wallets.map(mask).join(', ')}</p>
      )}
      {lookup && (
        <button type="button" onClick={() => lookup(selected.address)}>
          {t('Explore address in Flow')}
        </button>
      )}
      {selectedTxids.length > 0 && (
        <LoadedActivity key={selected.script} txids={selectedTxids} open={openTransaction} />
      )}
      {questions.has(selected.address) && <p>{t('Who owns this withdrawal address?')}</p>}
      {onChange && !selected.importedWallet && (
        <div className="board-answers" role="group" aria-label={t('Address ownership')}>
          {(['confirmed', 'rejected', 'unknown'] as const).map((status) => (
            <button
              type="button"
              key={status}
              aria-pressed={(selected.ownership ?? 'unknown') === status}
              onClick={() => decide([selected.address], status)}
            >
              {t(status === 'confirmed' ? 'Mine' : status === 'rejected' ? 'Not mine' : 'Unknown')}
            </button>
          ))}
        </div>
      )}
      {listed.length > 0 && (
        <Bookings
          key={'bookings:' + selected.script + filter}
          entries={listed}
          accounts={data.accounts}
          open={openBooking}
        />
      )}
    </section>
  );
  return (
    <section className="statement-map" aria-labelledby={titleId}>
      <h2 id={titleId}>{t('Address list')}</h2>
      <div className="statement-controls">
        <label>
          {t('Exchange or wallet')}
          <select
            value={location}
            onChange={(e) => {
              setLocation(e.target.value);
              setPage(0);
              setPicked(undefined);
            }}
          >
            <option value="">{t('All')}</option>
            <optgroup label={t('Exchange / source')}>
              {[...data.accounts].map(([id, name]) => (
                <option key={id} value={'venue:' + id}>
                  {mask(name)}
                </option>
              ))}
              {filter && !data.accounts.has(filter) && (
                <option value={location}>
                  {workspace.trades?.venueAccounts?.some((a) => a.id === filter)
                    ? t('Selected exchange')
                    : mask(filter)}
                </option>
              )}
            </optgroup>
            <optgroup label={t('Wallet')}>
              {[...data.wallets].map(([id, name]) => (
                <option key={id} value={'wallet:' + id}>
                  {mask(name)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          {t('Find address or wallet')}
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setError('');
              setPage(0);
              setPicked(undefined);
            }}
          />
        </label>
      </div>
      {lookup && query.trim() && !result.length && (
        <button
          type="button"
          onClick={() => {
            try {
              addressToScriptHash(query.trim(), network);
            } catch {
              setError(t('Enter a valid Bitcoin address for this network.'));
              return;
            }
            setError('');
            lookup(query.trim());
          }}
        >
          {t('Look up address in Flow')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {nodes.length > 0 ? (
        <>
          {selection && (
            <button
              type="button"
              onClick={() => {
                selection.setMode(true);
                selection.replace(result.map((n) => addressReference(n.address)));
              }}
            >
              {query || location ? 'Select matching addresses' : 'Select all addresses'} (
              {result.length})
            </button>
          )}
          <ul className="statement-booking-list">
            {nodes.map((n) => {
              const active = selected === n;
              const sources = [...n.accounts.keys()]
                .filter((id) => !filter || id === filter)
                .map((id) => data.accounts.get(id));
              return (
                <li key={n.script}>
                  {selection && (
                    <SelectionCheckbox
                      id={addressReference(n.address)}
                      label={n.address}
                      checked={selection.has(addressReference(n.address))}
                      onToggle={selection.toggle}
                    />
                  )}
                  <button
                    type="button"
                    className="statement-booking-toggle"
                    aria-label={hidden ? t('Address') : n.address}
                    aria-expanded={active}
                    onClick={() => setPicked(active ? null : n.script)}
                  >
                    <span aria-hidden="true">{active ? '▾' : '▸'}</span>
                    <code title={mask(n.address)}>
                      {hidden
                        ? mask(n.address)
                        : `${n.address.slice(0, 10)}…${n.address.slice(-8)}`}
                    </code>
                    <span>{sources.map((source) => mask(source ?? '')).join(', ')}</span>
                    <small>
                      {t('Bookings ({count})', {
                        count: filter ? n.accounts.get(filter)! : n.bookings.length,
                      })}
                    </small>
                  </button>
                  {active && evidence}
                </li>
              );
            })}
          </ul>
          <Pages page={page} pages={pages} change={setPage} />
        </>
      ) : (
        <p>
          {location && !query
            ? t('No known Bitcoin addresses for {location}.', {
                location: mask(
                  data.accounts.get(filter) ?? data.wallets.get(wallet) ?? t('this location'),
                ),
              })
            : t('No matching Bitcoin addresses.')}
        </p>
      )}
      {pathSearch && (
        <StatementPathResults
          search={pathSearch}
          accountName={(b) => mask(data.accounts.get(b.accountId ?? b.source!) ?? t('Unknown'))}
        />
      )}
      {missing.length > 0 && (
        <details>
          <summary>
            {t('Bookings without a valid address ({count})', { count: missing.length })}
          </summary>
          <Bookings
            key={filter}
            entries={missing}
            accounts={data.accounts}
            showRaw
            open={openBooking}
          />
        </details>
      )}
    </section>
  );
}
