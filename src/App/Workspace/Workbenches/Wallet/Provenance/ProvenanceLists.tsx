import { useMemo, useState } from 'react';
import { short } from '../../../../../Core/Formatting';
import type { ProvenanceStatus } from '../../../../../Core/Workspace/Provenance/provenance';
import { PROVENANCE_STATUS_NAMES } from '../../../../../Core/Workspace/Provenance/provenanceLabels';
import { Amount } from '../../../../Controls/Display/Amount';
import {
  PROVENANCE_GROUP_NAMES,
  PROVENANCE_STATUS_GROUPS,
  provenanceStatusCssColor,
  provenanceStatusGroup,
  type ProvenanceStatusGroup,
} from '../../../../Controls/Display/provenanceStatus';
import { Names, type ProvenanceEditing } from './ProvenanceWorklists';
import {
  coinTotals,
  counterpartyName,
  fiatPaidBySource,
  fiatReceivedBySource,
  heldBySource,
  sourceNames,
  transactionDate,
  walletNames,
} from './provenanceView';
import { ArrowUpRight, Network } from 'lucide-react';
import { unknownWalletId } from '../../../../../Core/Workspace/Annotations/ownWallets';

const PAGE = 50;
const euro = (amount: number) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(amount);

type Viewing = Pick<ProvenanceEditing, 'workspace' | 'result' | 'active' | 'onOpenRecord'>;

export function StatusBadge({ status }: { status: ProvenanceStatus }) {
  return (
    <span
      className="provenance-status"
      style={
        { '--provenance-status-color': provenanceStatusCssColor(status) } as React.CSSProperties
      }
    >
      {PROVENANCE_STATUS_NAMES[status]}
    </span>
  );
}

function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  return total > shown ? (
    <button className="provenance-more" onClick={onMore}>
      Show more ({(total - shown).toLocaleString()} remaining)
    </button>
  ) : null;
}

function OpenButtons({ ids, label, viewing }: { ids: string[]; label: string; viewing: Viewing }) {
  return (
    <span className="provenance-actions">
      <button
        className="icon-button"
        aria-label={`Inspect ${label}`}
        title="Inspect"
        disabled={!viewing.active}
        onClick={() => viewing.onOpenRecord(ids, 'inspect')}
      >
        <ArrowUpRight size={14} />
      </button>
      <button
        className="icon-button"
        aria-label={`Show ${label} on graph`}
        title="Show on graph"
        disabled={!viewing.active}
        onClick={() => viewing.onOpenRecord(ids, 'show')}
      >
        <Network size={14} />
      </button>
    </span>
  );
}

export function CoinList({ viewing }: { viewing: Viewing }) {
  const { workspace, result } = viewing;
  const [group, setGroup] = useState<ProvenanceStatusGroup | 'all'>('all');
  const [walletId, setWalletId] = useState('all');
  const [limit, setLimit] = useState(PAGE);
  const walletCoins = useMemo(
    () =>
      walletId === 'all'
        ? result.coins
        : result.coins.filter((coin) => coin.walletIds.includes(walletId)),
    [result.coins, walletId],
  );
  const totals = useMemo(() => coinTotals(walletCoins), [walletCoins]);
  const coins =
    group === 'all'
      ? walletCoins
      : walletCoins.filter((coin) => provenanceStatusGroup(coin.status) === group);
  const shown = coins.slice(0, limit);
  return (
    <section aria-label="Coins">
      <div className="provenance-section-heading">
        <div className="provenance-totals" role="group" aria-label="Coin status">
          {PROVENANCE_STATUS_GROUPS.map((entry) => (
            <button
              key={entry}
              aria-pressed={group === entry}
              className={group === entry ? 'active' : ''}
              onClick={() => {
                setGroup((current) => (current === entry ? 'all' : entry));
                setLimit(PAGE);
              }}
            >
              <span
                className="provenance-dot"
                style={{
                  backgroundColor: provenanceStatusCssColor(
                    entry === 'partial' ? 'kyc+unknown' : entry,
                  ),
                }}
              />
              {PROVENANCE_GROUP_NAMES[entry]}
              <Amount value={totals[entry].valueSats} as="small" />
              <span className="wallet-count">{totals[entry].count.toLocaleString()}</span>
            </button>
          ))}
        </div>
        <select
          aria-label="Wallet"
          value={walletId}
          onChange={(event) => {
            setWalletId(event.target.value);
            setLimit(PAGE);
          }}
        >
          <option value="all">All wallets</option>
          {workspace.wallets.definitions.map((wallet) => (
            <option key={wallet.id} value={wallet.id}>
              {wallet.name}
            </option>
          ))}
          {(workspace.annotations.ownWallets ?? [])
            .filter((decision) => decision.status === 'confirmed')
            .map((decision) => (
              <option key={decision.id} value={unknownWalletId(decision)}>
                {walletNames(workspace, [unknownWalletId(decision)])}
              </option>
            ))}
        </select>
      </div>
      <p className="provenance-keys small muted">Inherited from your labels</p>
      {!coins.length ? (
        <p className="provenance-empty">
          {result.coins.length
            ? 'No coins match these filters.'
            : 'No current coins in the loaded wallet history.'}
        </p>
      ) : (
        <>
          <ol className="provenance-list">
            {shown.map((coin) => {
              const label = `coin ${short(coin.transactionId)}:${coin.vout}`;
              const loaded = result.outputs.has(coin.outputId);
              return (
                <li key={coin.outputId} className="provenance-row" aria-label={label}>
                  <div className="provenance-row-summary">
                    <StatusBadge status={coin.status} />
                    <Amount value={coin.valueSats} as="strong" />
                    <span className="muted">{walletNames(workspace, coin.walletIds)}</span>
                    {coin.incomplete && (
                      <span
                        className="provenance-badge warning"
                        title="Some funding transactions are not loaded; more sources may apply"
                      >
                        Incomplete
                      </span>
                    )}
                    {coin.spendState === 'unknown' && (
                      <span className="small muted">Spend status unknown</span>
                    )}
                    {loaded && (
                      <OpenButtons ids={[coin.outputId]} label={label} viewing={viewing} />
                    )}
                  </div>
                  <div className="provenance-row-fields">
                    <span className="provenance-field">
                      <span className="provenance-field-label">Sources</span>
                      <Names names={sourceNames(result, coin.sourceIds)} max={4} />
                    </span>
                    {coin.tags.length > 0 && (
                      <span className="provenance-field">
                        <span className="provenance-field-label">Tags</span>
                        <Names names={coin.tags} max={6} />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <ShowMore
            shown={shown.length}
            total={coins.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
        </>
      )}
    </section>
  );
}

export function MixingList({ viewing }: { viewing: Viewing }) {
  const { workspace, result } = viewing;
  const [limit, setLimit] = useState(PAGE);
  const events = [...result.contaminationEvents].reverse();
  const disclosures = [...result.disclosureEvents].reverse();
  const shown = events.slice(0, limit);
  return (
    <section aria-label="Mixing">
      {!events.length && !disclosures.length ? (
        <p className="provenance-empty">No transaction combines KYC and noKYC coins.</p>
      ) : (
        <>
          {events.length > 0 && (
            <ol className="provenance-list" aria-label="KYC and noKYC combined">
              {shown.map((event, index) => {
                const label = `transaction ${short(event.transactionId)}`;
                return (
                  <li
                    key={`${event.transactionId}:${index}`}
                    className="provenance-row"
                    aria-label={label}
                  >
                    <div className="provenance-row-summary">
                      <span className="provenance-date">
                        {transactionDate(workspace, event.transactionId)}
                      </span>
                      <code title={event.transactionId}>{short(event.transactionId)}</code>
                      <span className="muted">{walletNames(workspace, event.walletIds)}</span>
                      {event.bridge && (
                        <span className="provenance-badge">
                          {event.bridge.kind === 'link'
                            ? 'Through a link'
                            : `In ${event.bridge.counterpartyIds
                                .map((id) => counterpartyName(workspace, id))
                                .join(', ')}`}
                        </span>
                      )}
                      {event.taggedOutputIds && (
                        <span className="provenance-badge">Combined by a tag</span>
                      )}
                      <OpenButtons
                        ids={[`tx:${event.transactionId}`]}
                        label={label}
                        viewing={viewing}
                      />
                    </div>
                    <div className="provenance-row-fields">
                      <span className="provenance-field">
                        <StatusBadge status="kyc" />
                        <Names names={sourceNames(result, event.kycSourceIds)} max={4} />
                      </span>
                      <span className="provenance-field">
                        <StatusBadge status="nokyc" />
                        <Names names={sourceNames(result, event.noKycSourceIds)} max={4} />
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <ShowMore
            shown={shown.length}
            total={events.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
          {disclosures.length > 0 && (
            <>
              <h2 className="provenance-subheading">noKYC coins disclosed to a KYC venue</h2>
              <ol className="provenance-list" aria-label="noKYC coins disclosed to a KYC venue">
                {disclosures.map((event) => {
                  const label = `disclosure ${short(event.transactionId)}`;
                  return (
                    <li key={event.transactionId} className="provenance-row" aria-label={label}>
                      <div className="provenance-row-summary">
                        <span className="provenance-date">
                          {transactionDate(workspace, event.transactionId)}
                        </span>
                        <code title={event.transactionId}>{short(event.transactionId)}</code>
                        <span className="muted">
                          To{' '}
                          {event.counterpartyIds
                            .map((id) => counterpartyName(workspace, id))
                            .join(', ')}
                        </span>
                        <OpenButtons
                          ids={[`tx:${event.transactionId}`]}
                          label={label}
                          viewing={viewing}
                        />
                      </div>
                      <div className="provenance-row-fields">
                        <span className="provenance-field">
                          <StatusBadge status="nokyc" />
                          <Names names={sourceNames(result, event.noKycSourceIds)} max={4} />
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function SourceList({ viewing }: { viewing: Viewing }) {
  const { workspace, result } = viewing;
  const [limit, setLimit] = useState(PAGE);
  const held = useMemo(() => heldBySource(result.coins), [result.coins]);
  const fiatRecords = workspace.annotations.fiat;
  const paid = useMemo(
    () => fiatPaidBySource(result, { annotations: { fiat: fiatRecords } }),
    [result, fiatRecords],
  );
  const received = useMemo(
    () => fiatReceivedBySource(result, { annotations: { fiat: fiatRecords } }),
    [result, fiatRecords],
  );
  // Named sources first, then by value currently held.
  const sources = useMemo(
    () =>
      [...result.sources.values()].sort(
        (a, b) =>
          Number(b.kind === 'counterparty' || b.kind === 'label') -
            Number(a.kind === 'counterparty' || a.kind === 'label') ||
          (held.get(b.id)?.valueSats ?? 0) - (held.get(a.id)?.valueSats ?? 0),
      ),
    [result.sources, held],
  );
  const shown = sources.slice(0, limit);
  return (
    <section aria-label="Sources">
      {!sources.length ? (
        <p className="provenance-empty">No inflows in the loaded wallet history.</p>
      ) : (
        <>
          <ol className="provenance-list">
            {shown.map((source) => {
              const total = held.get(source.id);
              const reached = source.reachedRecipientIds.map(
                (id) => result.recipients.get(id)?.name ?? counterpartyName(workspace, id),
              );
              const deposited = source.depositedOwnAccountIds.map(
                (id) => result.deposits.get(id)?.name ?? counterpartyName(workspace, id),
              );
              return (
                <li key={source.id} className="provenance-row" aria-label={source.name}>
                  <div className="provenance-row-summary">
                    <strong>{source.name}</strong>
                    {source.tags.length > 0 && <Names names={source.tags} max={4} />}
                    <span className="provenance-held">
                      {total ? (
                        <>
                          <Amount value={total.valueSats} /> held in {total.count.toLocaleString()}{' '}
                          coin{total.count === 1 ? '' : 's'}
                        </>
                      ) : (
                        <span className="muted">No current coins</span>
                      )}
                    </span>
                  </div>
                  <div className="provenance-row-fields">
                    {paid.get(source.id) && (
                      <span className="provenance-field">
                        <span className="provenance-field-label">EUR paid</span>
                        <span>
                          {euro(paid.get(source.id)!.amount)}{' '}
                          <span className="small muted">
                            in {paid.get(source.id)!.count.toLocaleString()} recorded inflow
                            {paid.get(source.id)!.count === 1 ? '' : 's'}
                          </span>
                        </span>
                      </span>
                    )}
                    {received.get(source.id) && (
                      <span className="provenance-field">
                        <span className="provenance-field-label">EUR received</span>
                        <span>
                          {euro(received.get(source.id)!.amount)}{' '}
                          <span className="small muted">
                            in {received.get(source.id)!.count.toLocaleString()} recorded sale
                            {received.get(source.id)!.count === 1 ? '' : 's'}
                          </span>
                        </span>
                      </span>
                    )}
                    <span className="provenance-field">
                      <span className="provenance-field-label">Reached</span>
                      {reached.length ? (
                        <Names names={reached} max={5} />
                      ) : (
                        <span className="muted">No labelled recipients</span>
                      )}
                      {source.unassignedOutflowCount > 0 && (
                        <span className="small muted">
                          {' '}
                          · {source.unassignedOutflowCount.toLocaleString()} outflow
                          {source.unassignedOutflowCount === 1 ? '' : 's'} without recipient
                        </span>
                      )}
                    </span>
                    {deposited.length > 0 && (
                      <span className="provenance-field">
                        <span className="provenance-field-label">Deposited into own account</span>
                        <Names names={deposited} max={5} />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <ShowMore
            shown={shown.length}
            total={sources.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
        </>
      )}
    </section>
  );
}
