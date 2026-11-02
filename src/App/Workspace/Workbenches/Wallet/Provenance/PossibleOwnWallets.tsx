import { useState } from 'react';
import { Network } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  decideOwnWallet,
  removeOwnWalletDecision,
  renameOwnWallet,
  unknownWalletId,
  unknownWalletName,
  type OwnWalletDecision,
} from '../../../../../Core/Workspace/Annotations/ownWallets';
import type {
  PossibleOwnWallet,
  PossibleOwnWalletResult,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import { Amount } from '../../../../Controls/Display/Amount';
import { Names, type ProvenanceEditing } from './ProvenanceWorklists';
import { transactionDate, walletNames } from './provenanceView';
import { confirmOwnWallet, ownWalletScore } from './OwnWalletHint';

const PAGE = 50;

const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

export function PossibleOwnWalletList({
  editing,
  possible,
}: {
  editing: ProvenanceEditing;
  possible: PossibleOwnWalletResult;
}) {
  const [limit, setLimit] = useState(PAGE);
  const decisions = editing.workspace.annotations.ownWallets ?? [];
  const shown = possible.clusters.slice(0, limit);
  return (
    <section aria-label="Possible own wallets">
      <p className="provenance-keys small muted">
        Outside addresses that moved coins from one of your wallets to another, found in loaded
        transactions. A suggestion is not proof of ownership.
      </p>
      {!possible.clusters.length ? (
        <p className="provenance-empty">
          No transfers between your wallets through outside addresses in the loaded transactions.
        </p>
      ) : (
        <>
          <ol className="provenance-list">
            {shown.map((cluster) => (
              <ClusterRow key={cluster.id} cluster={cluster} editing={editing} />
            ))}
          </ol>
          {possible.clusters.length > shown.length && (
            <button className="provenance-more" onClick={() => setLimit((value) => value + PAGE)}>
              Show more ({(possible.clusters.length - shown.length).toLocaleString()} remaining)
            </button>
          )}
        </>
      )}
      {decisions.length > 0 && <DecisionList decisions={decisions} editing={editing} />}
    </section>
  );
}

function ClusterRow({
  cluster,
  editing,
}: {
  cluster: PossibleOwnWallet;
  editing: ProvenanceEditing;
}) {
  const { workspace } = editing;
  const [name, setName] = useState('');
  const label = `possible own wallet ${short(cluster.id)}`;
  const paidIn = cluster.paths.reduce((sum, path) => sum + path.hops[0].valueSats, 0);
  const disabled = !editing.active || editing.busy;
  return (
    <li className="provenance-row" aria-label={label}>
      <div className="provenance-row-summary">
        <span className="provenance-badge" title="Probability from the factors below">
          Score {ownWalletScore(cluster.score)}
        </span>
        <Amount value={paidIn} as="strong" />
        <span className="muted">
          {walletNames(workspace, cluster.sourceWalletIds)} to{' '}
          {walletNames(workspace, cluster.destinationWalletIds)}
        </span>
        {cluster.mixed && <span className="provenance-badge warning">Outside input</span>}
        <span className="provenance-actions">
          <button
            className="icon-button"
            aria-label={`Show ${label} on graph`}
            title="Show path on graph"
            disabled={!editing.active}
            onClick={() =>
              editing.onOpenRecord(
                cluster.transactionIds.map((id) => `tx:${id}`),
                'show',
              )
            }
          >
            <Network size={14} />
          </button>
        </span>
      </div>
      <div className="provenance-row-fields">
        <span className="provenance-field">
          <span className="provenance-field-label">
            {cluster.addresses.length === 1 ? 'Address' : 'Addresses'}
          </span>
          <span className="provenance-destinations">
            <Names names={cluster.addresses.map((address) => short(address))} max={4} />
          </span>
        </span>
      </div>
      <div className="provenance-row-fields">
        <span className="provenance-field">
          <span className="provenance-field-label">Path</span>
          <span className="provenance-paths">
            {cluster.paths.slice(0, 3).map((path) => (
              <span key={path.transactionIds.join()} className="provenance-path">
                {path.transactionIds.map((txid, index) => (
                  <span key={txid}>
                    {index > 0 && <span aria-hidden="true"> → </span>}
                    <code title={`${transactionDate(workspace, txid)} ${txid}`}>{short(txid)}</code>
                  </span>
                ))}
              </span>
            ))}
            {cluster.paths.length > 3 && (
              <span className="muted">+{cluster.paths.length - 3} more paths</span>
            )}
          </span>
        </span>
      </div>
      <ul className="provenance-factors" aria-label={`Score factors of ${label}`}>
        {cluster.factors.map((factor) => (
          <li key={factor.id} className={factor.logOdds < 0 ? 'negative' : ''}>
            <span className="provenance-factor-weight">{signed(factor.logOdds)}</span>{' '}
            {factor.label}
          </li>
        ))}
      </ul>
      <div className="provenance-row-fields">
        <input
          className="provenance-name"
          aria-label={`Name for ${label}`}
          placeholder="Name (optional)"
          value={name}
          maxLength={100}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          className="primary"
          disabled={disabled}
          onClick={() => confirmOwnWallet(editing, cluster, name)}
        >
          This is mine
        </button>
        <button
          disabled={disabled}
          onClick={() =>
            editing.onChange((current) =>
              decideOwnWallet(current, { addresses: cluster.addresses, status: 'rejected' }),
            )
          }
        >
          Reject
        </button>
      </div>
    </li>
  );
}

function DecisionList({
  decisions,
  editing,
}: {
  decisions: readonly OwnWalletDecision[];
  editing: ProvenanceEditing;
}) {
  const disabled = !editing.active || editing.busy;
  return (
    <section aria-label="Decided own wallets" className="provenance-decisions">
      <h2 className="provenance-subheading">Decided</h2>
      <ol className="provenance-list">
        {decisions.map((decision) => {
          const label =
            decision.status === 'confirmed'
              ? unknownWalletName(decisions, unknownWalletId(decision))!
              : `Rejected ${short(decision.id)}`;
          return (
            <li key={decision.id} className="provenance-row" aria-label={label}>
              <div className="provenance-row-summary">
                {decision.status === 'confirmed' ? (
                  <input
                    className="provenance-name"
                    aria-label={`Name of ${label}`}
                    placeholder={label}
                    defaultValue={decision.name ?? ''}
                    maxLength={100}
                    disabled={disabled}
                    onBlur={(event) => {
                      const value = event.target.value;
                      editing.onChange((current) => renameOwnWallet(current, decision.id, value));
                    }}
                  />
                ) : (
                  <span>{label}</span>
                )}
                <span className="muted">
                  {decision.status === 'confirmed' ? 'Yours' : 'Not yours'} ·{' '}
                  {decision.addresses.length === 1
                    ? short(decision.addresses[0])
                    : `${decision.addresses.length} addresses`}
                </span>
                <span className="provenance-actions">
                  <button
                    disabled={disabled}
                    aria-label={`Undo decision on ${label}`}
                    onClick={() =>
                      editing.onChange((current) => removeOwnWalletDecision(current, decision.id))
                    }
                  >
                    Undo
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
