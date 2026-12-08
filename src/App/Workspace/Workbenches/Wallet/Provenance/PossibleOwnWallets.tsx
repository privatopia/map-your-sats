import { useId, useRef, useState } from 'react';
import { ChevronDown, Network, Pencil } from 'lucide-react';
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
import { Private } from '../../../../Controls/Display/Private';
import { usePrivateText } from '../../../../Controls/Display/usePrivateText';
import { usePrivate } from '../../../../privacyMode';
import { ConfidenceBadge, confirmOwnWallet, ownWalletConfidence } from '../../ownWalletSuggestions';
import { DeepSearchPanel } from './PossibleOwnWalletsDeepSearch';
import type { PossibleOwnWalletDeepSearchController } from '../../../usePossibleOwnWalletsDeepSearch';

const PAGE = 50;

export function PossibleOwnWalletList({
  editing,
  possible,
  deepSearch,
}: {
  editing: ProvenanceEditing;
  possible: PossibleOwnWalletResult;
  deepSearch?: PossibleOwnWalletDeepSearchController;
}) {
  const [limit, setLimit] = useState(PAGE);
  const decisions = editing.workspace.annotations.ownWallets ?? [];
  const shown = possible.clusters.slice(0, limit);
  return (
    <section aria-label="Possible own wallets">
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
      {deepSearch && (
        <DeepSearchPanel
          search={deepSearch}
          records={editing.workspace.deepSearch}
          active={editing.active}
        />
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
  const reveal = usePrivate();
  const revealText = usePrivateText(workspace);
  const [name, setName] = useState('');
  const [why, setWhy] = useState(false);
  const whyId = useId();
  const label = `possible own wallet ${reveal(short(cluster.id))}`;
  const likely = ownWalletConfidence(cluster.score) === 'Very likely';
  const supporting = cluster.factors.filter((factor) => factor.logOdds >= 0);
  const against = cluster.factors.filter((factor) => factor.logOdds < 0);
  const paidIn = cluster.paths.reduce((sum, path) => sum + path.hops[0].valueSats, 0);
  const disabled = !editing.active || editing.busy;
  return (
    <li className="provenance-row" aria-label={label}>
      <div className="provenance-row-summary">
        <ConfidenceBadge score={cluster.score} />
        <Amount value={paidIn} as="strong" />
        <span className="muted">
          <Private>{walletNames(workspace, cluster.sourceWalletIds)}</Private> to{' '}
          <Private>{walletNames(workspace, cluster.destinationWalletIds)}</Private>
        </span>
        {cluster.mixed && <span className="provenance-badge warning">Outside input</span>}
        {cluster.foundByDeepSearch && (
          <span className="provenance-badge">Found by deep search</span>
        )}
        <span className="provenance-actions">
          <button
            className="icon-button"
            aria-label={`Show ${label} on graph`}
            title="Show path on graph"
            disabled={!editing.active}
            onClick={() =>
              editing.onOpenRecord(
                // Deep search transactions are not loaded until the suggestion is confirmed.
                cluster.transactionIds
                  .filter((id) => workspace.chainData.transactions[id])
                  .map((id) => `tx:${id}`),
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
                    <code title={`${transactionDate(workspace, txid)} ${reveal(txid)}`}>
                      <Private>{short(txid)}</Private>
                    </code>
                  </span>
                ))}
                {cluster.foundByDeepSearch && (
                  <span className="muted">
                    {' '}
                    ({path.hops.length} {path.hops.length === 1 ? 'hop' : 'hops'})
                  </span>
                )}
              </span>
            ))}
            {cluster.paths.length > 3 && (
              <span className="muted">+{cluster.paths.length - 3} more paths</span>
            )}
          </span>
        </span>
      </div>
      <div className="provenance-row-fields">
        <button
          className="text-button provenance-why"
          aria-expanded={why}
          aria-controls={why ? whyId : undefined}
          aria-label={`Why ${label}?`}
          onClick={() => setWhy(!why)}
        >
          Why?
          <ChevronDown size={13} aria-hidden="true" className={why ? 'is-open' : ''} />
        </button>
      </div>
      {why && (
        <div className="provenance-factors" id={whyId}>
          {supporting.length > 0 && (
            <div>
              <span className="provenance-field-label">Points to you</span>
              <ul aria-label={`Reasons for ${label}`}>
                {supporting.map((factor) => (
                  <li key={factor.id}>{revealText(factor.label)}</li>
                ))}
              </ul>
            </div>
          )}
          {against.length > 0 && (
            <div className="negative">
              <span className="provenance-field-label">Points against</span>
              <ul aria-label={`Reasons against ${label}`}>
                {against.map((factor) => (
                  <li key={factor.id}>{revealText(factor.label)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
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
          className={likely ? 'primary' : undefined}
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
  const reveal = usePrivate();
  return (
    <section aria-label="Decided own wallets" className="provenance-decisions">
      <h2 className="provenance-subheading">Decided</h2>
      <ol className="provenance-list">
        {decisions.map((decision) => {
          const label =
            decision.status === 'confirmed'
              ? reveal(unknownWalletName(decisions, unknownWalletId(decision))!)
              : `Rejected ${reveal(short(decision.id))}`;
          return (
            <li key={decision.id} className="provenance-row" aria-label={label}>
              <div className="provenance-row-summary">
                {decision.status === 'confirmed' ? (
                  <DecidedName
                    decision={decision}
                    label={label}
                    disabled={disabled}
                    onRename={(value) =>
                      editing.onChange((current) => renameOwnWallet(current, decision.id, value))
                    }
                  />
                ) : (
                  <span>{label}</span>
                )}
                <span className="muted">
                  {decision.status === 'confirmed' ? 'Yours' : 'Not yours'} ·{' '}
                  {decision.addresses.length === 1
                    ? reveal(short(decision.addresses[0]))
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

/** A confirmed wallet's name as text, edited in place from its pencil button. */
function DecidedName({
  decision,
  label,
  disabled,
  onRename,
}: {
  decision: OwnWalletDecision;
  label: string;
  disabled: boolean;
  onRename: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const done = useRef(false);
  const finish = (value?: string) => {
    if (done.current) return;
    done.current = true;
    if (value !== undefined && value.trim() !== (decision.name ?? '')) onRename(value);
    setEditing(false);
    requestAnimationFrame(() => editRef.current?.focus());
  };
  if (editing)
    return (
      <input
        className="provenance-name"
        aria-label={`Name of ${label}`}
        placeholder={label}
        defaultValue={decision.name ?? ''}
        maxLength={100}
        autoFocus
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            finish(event.currentTarget.value);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            finish();
          }
        }}
      />
    );
  return (
    <span className="provenance-decided-name">
      <strong>{label}</strong>
      <button
        ref={editRef}
        className="icon-button"
        aria-label={`Rename ${label}`}
        title="Rename"
        disabled={disabled}
        onClick={() => {
          done.current = false;
          setEditing(true);
        }}
      >
        <Pencil size={13} />
      </button>
    </span>
  );
}
