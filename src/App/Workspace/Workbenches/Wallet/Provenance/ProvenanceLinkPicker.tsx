import { useId, useMemo, useState } from 'react';
import { Link2, Search } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  BRIDGE_PROVIDER_NAMES,
  BRIDGE_PROVIDERS,
  linkInflowToOutflows,
  type BridgeChain,
  type BridgeProvider,
} from '../../../../../Core/Workspace/Annotations/bridges';
import { saveRoundTrip } from '../../../../../Core/Workspace/Annotations/roundTrips';
import {
  rankLinkCandidates,
  searchLinkCandidates,
} from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import { Private } from '../../../../Controls/Display/Private';
import { usePrivate } from '../../../../privacyMode';
import { useTranslation } from '../../../../i18n';
import { ProvenanceAmount } from './ProvenanceAmount';
import {
  DEFAULT_OPTIONS,
  LinkSearchFields,
  RoundTripOptionsFields,
  roundTripFields,
  type RoundTripOptions,
} from './RoundTrips';
import { EMPTY_SEARCH, searchQuery, type SearchForm } from './roundTripSearch';
import {
  counterpartyName,
  sourceNames,
  transactionDate,
  type ProvenanceEditing,
} from './provenanceView';

const SEARCH_SHOWN = 50;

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
  const t = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const id = useId();
  if (anchor && !editing.active) setAnchor(undefined);
  return (
    <>
      <button
        className="text-button provenance-link-button"
        aria-label={t('Link {label} to an outflow', { label })}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        disabled={!editing.active || editing.busy}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Link2 size={13} aria-hidden="true" /> {t('Link to outflow…')}
      </button>
      {anchor && (
        <AnchoredPopover
          id={id}
          anchor={anchor}
          title={t('Link to outflow')}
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
  const [selected, setSelected] = useState<ReadonlyMap<string, BridgeChain>>(
    () => new Map(exact.map((candidate) => [candidate.outputId, candidate.chain ?? 'bitcoin'])),
  );
  const [provider, setProvider] = useState<BridgeProvider>(() =>
    exact.length || candidates.some((candidate) => (candidate.chain ?? 'bitcoin') !== inflowChain)
      ? 'peg'
      : 'boltz',
  );
  const [options, setOptions] = useState<RoundTripOptions>(DEFAULT_OPTIONS);
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState<SearchForm>(EMPTY_SEARCH);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const labelOf = useMemo(
    () => (id: string) => workspace.annotations.entities[id]?.label,
    [workspace.annotations.entities],
  );
  // The wider search: any earlier outflow, by date range, amount, txid or label.
  const found = useMemo(
    () =>
      searching
        ? searchLinkCandidates(
            result,
            transactions,
            { ...searchQuery(search), beforeTransactionId: transactionId },
            { liquidTransactions, labelOf },
          )
        : [],
    [searching, search, result, transactions, transactionId, liquidTransactions, labelOf],
  );
  const toggle = (outputId: string, chain: BridgeChain) =>
    setSelected((current) => {
      const next = new Map(current);
      if (!next.delete(outputId)) next.set(outputId, chain);
      return next;
    });
  const confirm = () => {
    const chains = new Set(selected.values());
    if (chains.size > 1) {
      setError(t('Choose outflows on one chain: Bitcoin or Liquid.'));
      return;
    }
    const outputIds = [...selected.keys()];
    const outflowChain = [...chains][0] ?? 'bitcoin';
    let update: (current: Workspace) => Workspace;
    if (options.medium) {
      // A round trip through something the app cannot see: its own link with the options.
      const change = {
        id: crypto.randomUUID(),
        outflowOutputIds: outputIds,
        inflowTransactionIds: [transactionId],
        outflowChain,
        inflowChain,
        ...roundTripFields(options),
        note,
      };
      update = (current) => saveRoundTrip(current, change);
    } else {
      const change = {
        id: crypto.randomUUID(),
        inflowTransactionId: transactionId,
        outflowOutputIds: outputIds,
        provider,
        note,
        outflowChain,
        inflowChain,
      };
      update = (current) => linkInflowToOutflows(current, change);
    }
    try {
      update(workspace);
    } catch (cause) {
      setError(t(cause instanceof Error ? cause.message : 'Could not link the inflow.'));
      return;
    }
    editing.onChange(update);
    editing.onNotice(
      t(
        outputIds.length === 1
          ? 'Linked. The inflow now inherits the provenance of that outflow.'
          : 'Linked. The inflow now inherits the provenance of those {count} outflows.',
        { count: outputIds.length },
      ),
    );
    onDone();
  };
  const widen = (
    <button type="button" className="text-button" onClick={() => setSearching(!searching)}>
      <Search size={13} aria-hidden="true" />{' '}
      {searching ? t('Back to suggestions') : t('Search all earlier outflows…')}
    </button>
  );
  if (!candidates.length && !searching)
    return (
      <div className="provenance-link-picker">
        <p className="provenance-empty">
          {t('No outflow in the 48 hours before this inflow pays out a matching amount.')}
        </p>
        {widen}
      </div>
    );
  return (
    <form
      className="provenance-link-picker"
      onSubmit={(event) => {
        event.preventDefault();
        confirm();
      }}
    >
      {searching ? (
        <>
          <LinkSearchFields
            label={t('Search earlier outflows')}
            value={search}
            onChange={setSearch}
          />
          <div
            className="provenance-link-candidates"
            role="group"
            aria-label={t('Earlier outflows')}
          >
            {found.slice(0, SEARCH_SHOWN).map((candidate) => {
              const checked = selected.has(candidate.outputId);
              const recipients = candidate.recipientIds.map((partyId) =>
                counterpartyName(workspace, partyId),
              );
              return (
                <label key={candidate.outputId} className="provenance-link-candidate">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={t('Outflow {txid} output {n}', {
                      txid: reveal(short(candidate.transactionId)),
                      n: candidate.outputId.split(':').at(-1) ?? '',
                    })}
                    onChange={() => toggle(candidate.outputId, candidate.chain ?? 'bitcoin')}
                  />
                  <span className="provenance-link-candidate-body">
                    <span>
                      <span className="provenance-date">
                        {transactionDate(workspace, candidate.transactionId)}
                      </span>{' '}
                      <ProvenanceAmount
                        value={candidate.valueUnknown ? undefined : candidate.valueSats}
                        as="strong"
                      />
                      {candidate.chain === 'liquid' && (
                        <span className="provenance-badge">{t('Liquid')}</span>
                      )}
                      {candidate.linked && <span className="provenance-badge">{t('Linked')}</span>}
                    </span>
                    <span className="small muted">
                      {candidate.address ? (
                        <code title={reveal(candidate.address)}>
                          <Private>{short(candidate.address)}</Private>
                        </code>
                      ) : (
                        t('Output {n}', { n: candidate.outputId.split(':').at(-1) ?? '' })
                      )}
                      {recipients.length > 0 && ` · ${recipients.map(reveal).join(', ')}`}
                    </span>
                  </span>
                </label>
              );
            })}
            {!found.length && <p className="small muted">{t('Nothing matches this search.')}</p>}
          </div>
          {found.length > SEARCH_SHOWN && (
            <p className="small muted">
              {t('Showing the newest {shown} of {count}. Narrow the search to see others.', {
                shown: SEARCH_SHOWN,
                count: found.length.toLocaleString(),
              })}
            </p>
          )}
        </>
      ) : (
        <div
          className="provenance-link-candidates"
          role="group"
          aria-label={t('Candidate outflows')}
        >
          {candidates.map((candidate) => {
            const checked = selected.has(candidate.outputId);
            const recipients = candidate.recipientIds.map((partyId) =>
              counterpartyName(workspace, partyId),
            );
            const funded = sourceNames(result, candidate.sourceIds);
            return (
              <label key={candidate.outputId} className="provenance-link-candidate">
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={t('Outflow {txid} output {n}', {
                    txid: reveal(short(candidate.transactionId)),
                    n: candidate.outputId.split(':').at(-1) ?? '',
                  })}
                  onChange={() => toggle(candidate.outputId, candidate.chain ?? 'bitcoin')}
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
                      {candidate.feePercent !== undefined &&
                        t('{percent}% fee', {
                          percent: candidate.feePercent.toLocaleString(undefined, {
                            maximumFractionDigits: 2,
                          }),
                        })}
                      {candidate.secondsBefore !== undefined &&
                        ` · ${t('{time} before', { time: hours(candidate.secondsBefore) })}`}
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
                      <span
                        className="provenance-badge"
                        title={t('Outside the usual 0.1 to 1% fee')}
                      >
                        {t('Near')}
                      </span>
                    )}
                    {candidate.chain === 'liquid' && (
                      <span className="provenance-badge">{t('Liquid')}</span>
                    )}
                    {candidate.linked && <span className="provenance-badge">{t('Linked')}</span>}
                  </span>
                  <span className="small muted">
                    {candidate.address ? (
                      <code title={reveal(candidate.address)}>
                        <Private>{short(candidate.address)}</Private>
                      </code>
                    ) : (
                      t('Output {n}', { n: candidate.outputId.split(':').at(-1) ?? '' })
                    )}
                    {recipients.length > 0 && ` · ${recipients.map(reveal).join(', ')}`}
                    {funded.length > 0 &&
                      ` · ${t('from {names}', { names: funded.slice(0, 3).map(reveal).join(', ') })}`}
                    {funded.length > 3 && ` +${funded.length - 3}`}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
      {widen}
      <RoundTripOptionsFields
        value={options}
        onChange={setOptions}
        workspace={workspace}
        requireMedium={false}
      />
      {!options.medium && (
        <label>
          {t('Service')}
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as BridgeProvider)}
          >
            {BRIDGE_PROVIDERS.map((value) => (
              <option key={value} value={value}>
                {t(BRIDGE_PROVIDER_NAMES[value])}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t('Note')}
        <input value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="button-row">
        <button className="primary" type="submit" disabled={!selected.size}>
          {t('Link')}
        </button>
        <button type="button" onClick={onDone}>
          {t('Cancel')}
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
