import { useId, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  BRIDGE_PROVIDER_NAMES,
  BRIDGE_PROVIDERS,
  linkInflowToOutflows,
  type BridgeChain,
  type BridgeProvider,
} from '../../../../../Core/Workspace/Annotations/bridges';
import { rankLinkCandidates } from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import { Private } from '../../../../Controls/Display/Private';
import { usePrivate } from '../../../../privacyMode';
import { useTranslation } from '../../../../i18n';
import { ProvenanceAmount } from './ProvenanceAmount';
import {
  counterpartyName,
  sourceNames,
  transactionDate,
  type ProvenanceEditing,
} from './provenanceView';

const hours = (seconds: number) =>
  seconds < 3600
    ? `${Math.max(1, Math.round(seconds / 60))} min`
    : `${Math.round(seconds / 3600)} h`;

/** "Link to outflow…" on an inflow row: candidate outflows the inflow may have come back from
 * (a swap or peg). The user picks and confirms; nothing is linked automatically. */
export function LinkToOutflow({
  editing,
  transactionId,
  label,
}: {
  editing: ProvenanceEditing;
  transactionId: string;
  label: string;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const id = useId();
  if (anchor && !editing.active) setAnchor(undefined);
  return (
    <>
      <button
        className="text-button provenance-link-button"
        aria-label={`Link ${label} to an outflow`}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        disabled={!editing.active || editing.busy}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Link2 size={13} aria-hidden="true" /> Link to outflow…
      </button>
      {anchor && (
        <AnchoredPopover
          id={id}
          anchor={anchor}
          title="Link to outflow"
          width={420}
          className="compact-controls"
          onClose={() => setAnchor(undefined)}
        >
          <LinkPicker
            editing={editing}
            transactionId={transactionId}
            onDone={() => setAnchor(undefined)}
          />
        </AnchoredPopover>
      )}
    </>
  );
}

function LinkPicker({
  editing,
  transactionId,
  onDone,
}: {
  editing: ProvenanceEditing;
  transactionId: string;
  onDone: () => void;
}) {
  const { workspace, result } = editing;
  const t = useTranslation();
  const reveal = usePrivate();
  const transactions = workspace.chainData.transactions;
  const liquidTransactions = workspace.chainData.liquid?.transactions;
  const candidates = useMemo(
    () => rankLinkCandidates(result, transactions, transactionId, undefined, liquidTransactions),
    [result, transactions, transactionId, liquidTransactions],
  );
  const inflowChain: BridgeChain = result.transactions.get(transactionId)?.chain ?? 'bitcoin';
  // A peg-in that claims a Bitcoin output on chain is offered checked; the user still confirms.
  const exact = candidates.filter((candidate) => candidate.match === 'exact');
  const [selected, setSelected] = useState<string[]>(() =>
    exact.map((candidate) => candidate.outputId),
  );
  const [provider, setProvider] = useState<BridgeProvider>(() =>
    exact.length || candidates.some((candidate) => (candidate.chain ?? 'bitcoin') !== inflowChain)
      ? 'peg'
      : 'boltz',
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const chainOf = (outputId: string): BridgeChain =>
    candidates.find((candidate) => candidate.outputId === outputId)?.chain ?? 'bitcoin';
  const confirm = () => {
    const chains = new Set(selected.map(chainOf));
    if (chains.size > 1) {
      setError(t('Choose outflows on one chain: Bitcoin or Liquid.'));
      return;
    }
    const change = {
      id: crypto.randomUUID(),
      inflowTransactionId: transactionId,
      outflowOutputIds: selected,
      provider,
      note,
      outflowChain: [...chains][0] ?? 'bitcoin',
      inflowChain,
    };
    try {
      linkInflowToOutflows(workspace, change);
      editing.onChange((current) => linkInflowToOutflows(current, change));
      editing.onNotice(
        `Linked. The inflow now inherits the provenance of ${selected.length === 1 ? 'that outflow' : `those ${selected.length} outflows`}.`,
      );
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not link the inflow.');
    }
  };
  if (!candidates.length)
    return (
      <p className="provenance-empty">
        No outflow in the 48 hours before this inflow pays out a matching amount.
      </p>
    );
  return (
    <form
      className="provenance-link-picker"
      onSubmit={(event) => {
        event.preventDefault();
        confirm();
      }}
    >
      <div className="provenance-link-candidates" role="group" aria-label="Candidate outflows">
        {candidates.map((candidate) => {
          const checked = selected.includes(candidate.outputId);
          const recipients = candidate.recipientIds.map((partyId) =>
            counterpartyName(workspace, partyId),
          );
          const funded = sourceNames(result, candidate.sourceIds);
          return (
            <label key={candidate.outputId} className="provenance-link-candidate">
              <input
                type="checkbox"
                checked={checked}
                aria-label={`Outflow ${reveal(short(candidate.transactionId))} output ${candidate.outputId.split(':').at(-1)}`}
                onChange={() =>
                  setSelected((current) =>
                    checked
                      ? current.filter((value) => value !== candidate.outputId)
                      : [...current, candidate.outputId],
                  )
                }
              />
              <span className="provenance-link-candidate-body">
                <span>
                  <span className="provenance-date">
                    {transactionDate(workspace, candidate.transactionId)}
                  </span>{' '}
                  <ProvenanceAmount
                    value={candidate.valueUnknown ? undefined : candidate.valueSats}
                    as="strong"
                  />{' '}
                  <span className="small muted">
                    {candidate.feePercent !== undefined && (
                      <>
                        {candidate.feePercent.toLocaleString(undefined, {
                          maximumFractionDigits: 2,
                        })}
                        % fee
                      </>
                    )}
                    {candidate.secondsBefore !== undefined &&
                      ` · ${hours(candidate.secondsBefore)} before`}
                  </span>
                  {candidate.match === 'exact' && (
                    <span
                      className="provenance-badge"
                      title={t('The peg-in claims this output on chain.')}
                    >
                      {t('Exact')}
                    </span>
                  )}
                  {candidate.match === 'near' && (
                    <span className="provenance-badge" title="Outside the usual 0.1 to 1% fee">
                      Near
                    </span>
                  )}
                  {candidate.chain === 'liquid' && (
                    <span className="provenance-badge">{t('Liquid')}</span>
                  )}
                  {candidate.linked && <span className="provenance-badge">Linked</span>}
                </span>
                <span className="small muted">
                  {candidate.address ? (
                    <code title={reveal(candidate.address)}>
                      <Private>{short(candidate.address)}</Private>
                    </code>
                  ) : (
                    `Output ${candidate.outputId.split(':').at(-1)}`
                  )}
                  {recipients.length > 0 && ` · ${recipients.map(reveal).join(', ')}`}
                  {funded.length > 0 && ` · from ${funded.slice(0, 3).map(reveal).join(', ')}`}
                  {funded.length > 3 && ` +${funded.length - 3}`}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      <label>
        Service
        <select
          value={provider}
          onChange={(event) => setProvider(event.target.value as BridgeProvider)}
        >
          {BRIDGE_PROVIDERS.map((value) => (
            <option key={value} value={value}>
              {BRIDGE_PROVIDER_NAMES[value]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Note
        <input value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="button-row">
        <button className="primary" type="submit" disabled={!selected.length}>
          Link
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
    </form>
  );
}
