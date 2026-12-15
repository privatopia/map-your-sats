import { useId, useMemo, useState } from 'react';
import { Pencil, Plus, Repeat, Trash2 } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import {
  BRIDGE_MEDIA,
  type BridgeChain,
  type BridgeLink,
  type BridgeMedium,
} from '../../../../../Core/Workspace/Annotations/bridges';
import {
  removeRoundTrip,
  saveRoundTrip,
  setRoundTripOptions,
} from '../../../../../Core/Workspace/Annotations/roundTrips';
import {
  lightningEntryKey,
  type LightningEntryRef,
} from '../../../../../Core/Workspace/Lightning/lightningRecords';
import {
  searchLightningLinkCandidates,
  searchLinkCandidates,
} from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { useTranslation } from '../../../../i18n';
import { PRIVATE_MASK, usePrivacyMode, usePrivate } from '../../../../privacyMode';
import { parseBtcAmount } from '../../Trades/tradesView';
import { counterpartyName, transactionDate, type ProvenanceEditing } from './provenanceView';
import {
  EMPTY_SEARCH,
  roundTripTotals,
  searchInflowCandidates,
  searchQuery,
  type SearchForm,
} from './roundTripSearch';

/**
 * Round trips through something the app cannot see (plan section 6): the user picks outgoing
 * payments (Bitcoin or L-BTC outputs, Lightning payments), the incoming ones that came back
 * (transactions, Lightning receipts), names what was in between and chooses what the returning
 * coins carry. Saved as a link (`saveRoundTrip`), which also keeps asset-swap tax sources
 * current. The search reaches any earlier payment: no fee band and no 48-hour window.
 */

/** Names of what was in between, for the picker. */
export const MEDIUM_NAMES: Record<BridgeMedium, string> = {
  monero: 'Monero',
  'other-asset': 'Another coin or asset',
  ecash: 'Ecash',
  custodial: 'A custodial service',
  other: 'Something else',
};

/** What the returning coins carry: the sources of what was sent (default), the same plus a
 * tag, or nothing (they ask for a sender like any other incoming payment). */
export type Inheritance = 'inherit' | 'tag' | 'none';

export interface RoundTripOptions {
  medium: BridgeMedium | '';
  mediumName: string;
  inheritance: Inheritance;
  tagId: string;
}

export const DEFAULT_OPTIONS: RoundTripOptions = {
  medium: '',
  mediumName: '',
  inheritance: 'inherit',
  tagId: '',
};

const optionsOf = (link: BridgeLink): RoundTripOptions => ({
  medium: link.medium ?? '',
  mediumName: link.mediumName ?? '',
  inheritance: link.inherit === false ? 'none' : link.tagId ? 'tag' : 'inherit',
  tagId: link.tagId ?? '',
});

type Translate = ReturnType<typeof useTranslation>;

/** "via Monero", translated; the user's own name stays as typed. */
export function markerText(link: Pick<BridgeLink, 'medium' | 'mediumName'>, t: Translate) {
  if (!link.medium) return undefined;
  if (link.mediumName) return t('via {name}', { name: link.mediumName });
  return t(MARKERS[link.medium]);
}
/** As `roundTripMarker` in Core, as whole sentences for translation. */
const MARKERS: Record<BridgeMedium, string> = {
  monero: 'via Monero',
  'other-asset': 'via another asset',
  ecash: 'via ecash',
  custodial: 'via a custodial service',
  other: 'via another service',
};

/** What was in between and what the returning coins carry. */
export function RoundTripOptionsFields({
  value,
  onChange,
  workspace,
  disabled,
  requireMedium = true,
}: {
  value: RoundTripOptions;
  onChange: (next: RoundTripOptions) => void;
  workspace: Workspace;
  disabled?: boolean;
  /** Without a medium the link is a swap or peg; the link picker allows that. */
  requireMedium?: boolean;
}) {
  const t = useTranslation();
  const name = useId();
  const tags = workspace.annotations.tags ?? [];
  const marker = value.medium
    ? markerText(
        {
          medium: value.medium,
          ...(value.mediumName.trim() ? { mediumName: value.mediumName.trim() } : {}),
        },
        t,
      )
    : undefined;
  return (
    <fieldset className="round-trip-options" disabled={disabled}>
      <legend>{t('What was in between?')}</legend>
      <label>
        <span>{t('Medium')}</span>
        <select
          aria-label={t('What was in between?')}
          value={value.medium}
          onChange={(event) =>
            onChange({ ...value, medium: event.target.value as BridgeMedium | '' })
          }
        >
          {!requireMedium && <option value="">{t('A swap or peg (no medium)')}</option>}
          {requireMedium && !value.medium && <option value="">{t('Choose')}</option>}
          {BRIDGE_MEDIA.map((medium) => (
            <option key={medium} value={medium}>
              {t(MEDIUM_NAMES[medium])}
            </option>
          ))}
        </select>
      </label>
      {value.medium && (
        <label>
          <span>{t('Name (optional)')}</span>
          <input
            aria-label={t('Name of what was in between')}
            placeholder={value.medium === 'monero' ? 'Monero' : t('Such as a coin or a service')}
            maxLength={100}
            value={value.mediumName}
            onChange={(event) => onChange({ ...value, mediumName: event.target.value })}
          />
        </label>
      )}
      {value.medium && (
        <div
          className="round-trip-inheritance"
          role="radiogroup"
          aria-label={t('What the returning coins carry')}
        >
          <label>
            <input
              type="radio"
              name={name}
              checked={value.inheritance === 'inherit'}
              onChange={() => onChange({ ...value, inheritance: 'inherit' })}
            />
            <span>
              {t('The sources and class of what was sent')}
              {marker && <span className="provenance-badge">{marker}</span>}
            </span>
          </label>
          <label>
            <input
              type="radio"
              name={name}
              checked={value.inheritance === 'tag'}
              disabled={!tags.length}
              onChange={() =>
                onChange({ ...value, inheritance: 'tag', tagId: value.tagId || tags[0]?.id || '' })
              }
            />
            <span>
              {t('The same, plus a tag')}
              {!tags.length && <span className="small muted"> {t('(no tags yet)')}</span>}
            </span>
          </label>
          {value.inheritance === 'tag' && tags.length > 0 && (
            <select
              aria-label={t('Tag')}
              value={value.tagId}
              onChange={(event) => onChange({ ...value, tagId: event.target.value })}
            >
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          )}
          <label>
            <input
              type="radio"
              name={name}
              checked={value.inheritance === 'none'}
              onChange={() => onChange({ ...value, inheritance: 'none' })}
            />
            <span>{t('Nothing: ask for a sender like any other incoming payment')}</span>
          </label>
        </div>
      )}
    </fieldset>
  );
}

/** The fields of a round trip for `saveRoundTrip`. */
export function roundTripFields(options: RoundTripOptions) {
  return {
    ...(options.medium ? { medium: options.medium } : {}),
    ...(options.mediumName.trim() ? { mediumName: options.mediumName.trim() } : {}),
    ...(options.inheritance === 'none' ? { inherit: false } : {}),
    ...(options.inheritance === 'tag' && options.tagId ? { tagId: options.tagId } : {}),
  };
}

/** Date range, amount range and text of a search, typed in BTC and dates. */
export function LinkSearchFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SearchForm;
  onChange: (next: SearchForm) => void;
}) {
  const t = useTranslation();
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [error, setError] = useState('');
  const amount = (text: string) => {
    try {
      return parseBtcAmount(text);
    } catch (cause) {
      setError(t(cause instanceof Error ? cause.message : 'Enter a BTC amount.'));
      return undefined;
    }
  };
  return (
    <div className="round-trip-search" role="search" aria-label={label}>
      <input
        type="date"
        aria-label={t('From date')}
        value={value.from}
        onChange={(event) => onChange({ ...value, from: event.target.value })}
      />
      <input
        type="date"
        aria-label={t('Until date')}
        value={value.until}
        onChange={(event) => onChange({ ...value, until: event.target.value })}
      />
      <input
        aria-label={t('Smallest amount in BTC')}
        placeholder={t('Min BTC')}
        inputMode="decimal"
        value={min}
        onChange={(event) => {
          setMin(event.target.value);
          setError('');
          onChange({ ...value, minSats: amount(event.target.value) });
        }}
      />
      <input
        aria-label={t('Largest amount in BTC')}
        placeholder={t('Max BTC')}
        inputMode="decimal"
        value={max}
        onChange={(event) => {
          setMax(event.target.value);
          setError('');
          onChange({ ...value, maxSats: amount(event.target.value) });
        }}
      />
      <input
        type="search"
        aria-label={t('Txid, label or note')}
        placeholder={t('Txid, label or note')}
        value={value.text}
        onChange={(event) => onChange({ ...value, text: event.target.value })}
      />
      {error && (
        <p role="alert" className="small black-box-issue">
          {error}
        </p>
      )}
    </div>
  );
}

/** Labels by ID, for searching. */
const labelReader = (workspace: Workspace) => (id: string) =>
  workspace.annotations.entities[id]?.label;

const SHOWN_RESULTS = 50;
const dayOfSeconds = (seconds: number | undefined) =>
  seconds === undefined ? undefined : new Date(seconds * 1000).toISOString().slice(0, 10);
const dayOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface Candidate {
  key: string;
  /** Unix seconds for sorting; undefined when unconfirmed. */
  time?: number;
  date: string;
  sats?: number;
  kind: 'bitcoin' | 'liquid' | 'lightning';
  detail: string;
  linked: boolean;
}

/** The members a round trip has picked on one side. */
interface Members {
  /** Output IDs (outgoing) or txids (incoming), with their chain. */
  chain: Map<string, BridgeChain>;
  entries: Map<string, LightningEntryRef>;
}

const membersOf = (
  ids: readonly string[],
  chain: BridgeChain,
  refs: readonly LightningEntryRef[] = [],
): Members => ({
  chain: new Map(ids.map((id) => [id, chain])),
  entries: new Map(refs.map((ref) => [lightningEntryKey(ref), ref])),
});

const ENTRY_PREFIX = 'ln|';

function toggle(members: Members, pick: Candidate): Members {
  const next: Members = { chain: new Map(members.chain), entries: new Map(members.entries) };
  if (pick.key.startsWith(ENTRY_PREFIX)) {
    const key = pick.key.slice(ENTRY_PREFIX.length);
    if (!next.entries.delete(key)) {
      const [counterpartyId, entryId] = [
        key.slice(0, key.indexOf('|')),
        key.slice(key.indexOf('|') + 1),
      ];
      next.entries.set(key, { counterpartyId, entryId });
    }
  } else if (!next.chain.delete(pick.key))
    next.chain.set(pick.key, pick.kind === 'liquid' ? 'liquid' : 'bitcoin');
  return next;
}

const isPicked = (members: Members, pick: Candidate) =>
  pick.key.startsWith(ENTRY_PREFIX)
    ? members.entries.has(pick.key.slice(ENTRY_PREFIX.length))
    : members.chain.has(pick.key);

const count = (members: Members) => members.chain.size + members.entries.size;

function PickList({
  label,
  picks,
  members,
  onToggle,
}: {
  label: string;
  picks: readonly Candidate[];
  members: Members;
  onToggle: (pick: Candidate) => void;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const shown = picks.slice(0, SHOWN_RESULTS);
  return (
    <>
      <div className="provenance-link-candidates" role="group" aria-label={label}>
        {shown.map((pick) => (
          <label
            key={pick.key}
            className="provenance-link-candidate"
            data-testid="round-trip-candidate"
          >
            <input
              type="checkbox"
              checked={isPicked(members, pick)}
              aria-label={`${pick.date} ${reveal(pick.detail)}`}
              onChange={() => onToggle(pick)}
            />
            <span className="provenance-link-candidate-body">
              <span>
                <span className="provenance-date">{pick.date}</span>{' '}
                <Amount value={pick.sats} as="strong" unknown={t('Amount hidden')} />
                {pick.kind !== 'bitcoin' && (
                  <span className="provenance-badge">
                    {pick.kind === 'liquid' ? t('Liquid') : t('Lightning')}
                  </span>
                )}
                {pick.linked && <span className="provenance-badge">{t('Linked')}</span>}
              </span>
              <span className="small muted">
                <Private>{pick.detail}</Private>
              </span>
            </span>
          </label>
        ))}
        {!picks.length && <p className="small muted">{t('Nothing matches this search.')}</p>}
      </div>
      {picks.length > shown.length && (
        <p className="small muted">
          {t('Showing the newest {shown} of {count}. Narrow the search to see others.', {
            shown: shown.length.toLocaleString(),
            count: picks.length.toLocaleString(),
          })}
        </p>
      )}
    </>
  );
}

const newestFirst = (a: Candidate, b: Candidate) =>
  (b.time ?? Number.MAX_SAFE_INTEGER) - (a.time ?? Number.MAX_SAFE_INTEGER) ||
  a.key.localeCompare(b.key);

/** Candidate outgoing and incoming payments, name what was in between, and save. */
export function RoundTripForm({
  editing,
  link,
  onDone,
}: {
  editing: ProvenanceEditing;
  link?: BridgeLink;
  onDone: () => void;
}) {
  const t = useTranslation();
  const { workspace, result } = editing;
  const [outSearch, setOutSearch] = useState<SearchForm>(EMPTY_SEARCH);
  const [inSearch, setInSearch] = useState<SearchForm>(EMPTY_SEARCH);
  const [outflows, setOutflows] = useState<Members>(() =>
    membersOf(link?.outflowOutputIds ?? [], link?.outflowChain ?? 'bitcoin', link?.outflowEntries),
  );
  const [inflows, setInflows] = useState<Members>(() =>
    membersOf(
      link?.inflowTransactionIds ?? [],
      link?.inflowChain ?? 'bitcoin',
      link?.inflowEntries,
    ),
  );
  const [options, setOptions] = useState<RoundTripOptions>(() =>
    link ? optionsOf(link) : DEFAULT_OPTIONS,
  );
  const [note, setNote] = useState(link?.note ?? '');
  const [error, setError] = useState('');
  const labelOf = useMemo(() => labelReader(workspace), [workspace]);
  const outPicks = useMemo((): Candidate[] => {
    const query = searchQuery(outSearch);
    const chain = searchLinkCandidates(result, workspace.chainData.transactions, query, {
      liquidTransactions: workspace.chainData.liquid?.transactions,
      labelOf,
    }).map((candidate): Candidate => ({
      key: candidate.outputId,
      ...(candidate.time !== undefined ? { time: candidate.time } : {}),
      date: dayOfSeconds(candidate.time) ?? transactionDate(workspace, candidate.transactionId),
      ...(candidate.valueUnknown ? {} : { sats: candidate.valueSats }),
      kind: candidate.chain === 'liquid' ? 'liquid' : 'bitcoin',
      detail: [
        candidate.address ? short(candidate.address) : short(candidate.transactionId),
        ...candidate.recipientIds.map((id) => counterpartyName(workspace, id)),
      ].join(' · '),
      linked: candidate.linked,
    }));
    const lightning = searchLightningLinkCandidates(workspace, 'payment', query).map(
      (entry): Candidate => ({
        key: ENTRY_PREFIX + lightningEntryKey(entry),
        time: Math.floor(entry.time / 1000),
        date: dayOfMs(entry.time),
        sats: entry.sats,
        kind: 'lightning',
        detail: [counterpartyName(workspace, entry.counterpartyId), entry.note]
          .filter(Boolean)
          .join(' · '),
        linked: entry.linked,
      }),
    );
    return [...chain, ...lightning].sort(newestFirst);
  }, [outSearch, result, workspace, labelOf]);
  const inPicks = useMemo((): Candidate[] => {
    const query = searchQuery(inSearch);
    const chain = searchInflowCandidates(result, workspace.chainData.transactions, query, {
      liquidTransactions: workspace.chainData.liquid?.transactions,
      labelOf,
      bridges: workspace.annotations.bridges,
    }).map((candidate): Candidate => ({
      key: candidate.transactionId,
      ...(candidate.time !== undefined ? { time: candidate.time } : {}),
      date: dayOfSeconds(candidate.time) ?? transactionDate(workspace, candidate.transactionId),
      sats: candidate.valueSats,
      kind: candidate.chain === 'liquid' ? 'liquid' : 'bitcoin',
      detail: [short(candidate.transactionId), labelOf(`tx:${candidate.transactionId}`)]
        .filter(Boolean)
        .join(' · '),
      linked: candidate.linked,
    }));
    const lightning = searchLightningLinkCandidates(workspace, 'receipt', query).map(
      (entry): Candidate => ({
        key: ENTRY_PREFIX + lightningEntryKey(entry),
        time: Math.floor(entry.time / 1000),
        date: dayOfMs(entry.time),
        sats: entry.sats,
        kind: 'lightning',
        detail: [counterpartyName(workspace, entry.counterpartyId), entry.note]
          .filter(Boolean)
          .join(' · '),
        linked: entry.linked,
      }),
    );
    return [...chain, ...lightning].sort(newestFirst);
  }, [inSearch, result, workspace, labelOf]);
  const save = () => {
    const outChains = new Set(outflows.chain.values());
    const inChains = new Set(inflows.chain.values());
    if (outChains.size > 1 || inChains.size > 1) {
      setError(t('Choose payments on one chain per side: Bitcoin or Liquid.'));
      return;
    }
    if (!options.medium) {
      setError(t('Choose what the value was in between.'));
      return;
    }
    const change = {
      id: link?.id ?? crypto.randomUUID(),
      outflowOutputIds: [...outflows.chain.keys()],
      outflowEntries: [...outflows.entries.values()],
      inflowTransactionIds: [...inflows.chain.keys()],
      inflowEntries: [...inflows.entries.values()],
      outflowChain: [...outChains][0] ?? 'bitcoin',
      inflowChain: [...inChains][0] ?? 'bitcoin',
      ...(link?.provider ? { provider: link.provider } : {}),
      ...(link?.viaCounterpartyId ? { viaCounterpartyId: link.viaCounterpartyId } : {}),
      ...roundTripFields(options),
      note,
    };
    try {
      saveRoundTrip(workspace, change);
    } catch (cause) {
      setError(t(cause instanceof Error ? cause.message : 'Could not save the round trip.'));
      return;
    }
    editing.onChange((current) => saveRoundTrip(current, change));
    editing.onNotice(link ? t('Round trip saved.') : t('Round trip linked.'));
    onDone();
  };
  return (
    <form
      className="provenance-link-picker round-trip-form"
      aria-label={link ? t('Edit round trip') : t('Link a round trip')}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <h4 className="small">
        {t('1. What went out ({count} chosen)', { count: count(outflows).toLocaleString() })}
      </h4>
      <LinkSearchFields
        label={t('Search outgoing payments')}
        value={outSearch}
        onChange={setOutSearch}
      />
      <PickList
        label={t('Outgoing payments')}
        picks={outPicks}
        members={outflows}
        onToggle={(pick) => setOutflows((current) => toggle(current, pick))}
      />
      <h4 className="small">
        {t('2. What came back ({count} chosen)', { count: count(inflows).toLocaleString() })}
      </h4>
      <LinkSearchFields
        label={t('Search incoming payments')}
        value={inSearch}
        onChange={setInSearch}
      />
      <PickList
        label={t('Incoming payments')}
        picks={inPicks}
        members={inflows}
        onToggle={(pick) => setInflows((current) => toggle(current, pick))}
      />
      <h4 className="small">{t('3. In between')}</h4>
      <RoundTripOptionsFields value={options} onChange={setOptions} workspace={workspace} />
      <label>
        {t('Note')}
        <input value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="button-row">
        <button
          className="primary"
          type="submit"
          disabled={!editing.active || editing.busy || !count(outflows) || !count(inflows)}
        >
          {link ? t('Save') : t('Link')}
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

/** The round trips of the workspace and the way to link a new one. */
export function RoundTrips({ editing }: { editing: ProvenanceEditing }) {
  const t = useTranslation();
  const headingId = useId();
  const [form, setForm] = useState<{ link?: BridgeLink } | undefined>();
  if (form && !editing.active) setForm(undefined);
  const { workspace } = editing;
  const trips = (workspace.annotations.bridges ?? []).filter(
    (bridge) => bridge.medium || bridge.outflowEntries?.length || bridge.inflowEntries?.length,
  );
  return (
    <section className="round-trips" aria-labelledby={headingId}>
      <div className="provenance-section-heading">
        <h2 id={headingId}>{t('Round trips')}</h2>
        <button
          disabled={!editing.active || editing.busy}
          aria-expanded={!!form && !form.link}
          onClick={() => setForm(form && !form.link ? undefined : {})}
        >
          <Plus size={13} aria-hidden="true" /> {t('Link a round trip')}
        </button>
      </div>
      {form && (
        <RoundTripForm
          key={form.link?.id ?? 'new'}
          editing={editing}
          {...(form.link ? { link: form.link } : {})}
          onDone={() => setForm(undefined)}
        />
      )}
      {trips.length ? (
        <ul className="round-trip-list">
          {trips.map((link) => (
            <RoundTripCard
              key={link.id}
              editing={editing}
              link={link}
              onEdit={() => setForm({ link })}
            />
          ))}
        </ul>
      ) : (
        !form && (
          <p className="provenance-empty">
            {t(
              'Sent coins through Monero, another coin, ecash or a service and got them back? Link the payments out and in, and say what the returning coins carry.',
            )}
          </p>
        )
      )}
    </section>
  );
}

function RoundTripCard({
  editing,
  link,
  onEdit,
}: {
  editing: ProvenanceEditing;
  link: BridgeLink;
  onEdit: () => void;
}) {
  const t = useTranslation();
  const privacy = usePrivacyMode();
  const { workspace, result } = editing;
  const disabled = !editing.active || editing.busy;
  const totals = roundTripTotals(link, result, workspace.lightning);
  const options = optionsOf(link);
  const marker = markerText(link, t);
  const tags = workspace.annotations.tags ?? [];
  const name = link.mediumName ?? (link.medium ? t(MEDIUM_NAMES[link.medium]) : t('Swap'));
  const setOptions = (next: RoundTripOptions) =>
    editing.onChange((current) =>
      setRoundTripOptions(current, link.id, {
        inherit: next.inheritance !== 'none',
        tagId: next.inheritance === 'tag' && next.tagId ? next.tagId : null,
      }),
    );
  const sides = (outgoing: boolean) =>
    (outgoing ? link.outflowOutputIds.length : link.inflowTransactionIds.length) +
    ((outgoing ? link.outflowEntries : link.inflowEntries)?.length ?? 0);
  return (
    <li
      className="round-trip"
      aria-label={t('Round trip via {name}', { name: privacy ? PRIVATE_MASK : name })}
      data-testid="round-trip"
    >
      <div className="round-trip-header">
        <Repeat size={14} aria-hidden="true" />
        <strong>
          <Private>{name}</Private>
        </strong>
        {marker && options.inheritance !== 'none' && (
          <span className="provenance-badge" data-testid="round-trip-marker">
            <Private>{marker}</Private>
          </span>
        )}
        <span className="provenance-actions">
          <button
            className="icon-button"
            aria-label={t('Edit round trip via {name}', { name: privacy ? PRIVATE_MASK : name })}
            title={t('Edit')}
            disabled={disabled}
            onClick={onEdit}
          >
            <Pencil size={13} aria-hidden="true" />
          </button>
          <button
            className="icon-button"
            aria-label={t('Remove round trip via {name}', { name: privacy ? PRIVATE_MASK : name })}
            title={t('Remove')}
            disabled={disabled}
            onClick={() => {
              editing.onChange((current) => removeRoundTrip(current, link.id));
              editing.onNotice(t('Round trip removed.'));
            }}
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </span>
      </div>
      <dl className="black-box-figures">
        <div className="black-box-figure">
          <dt>{t('Sent ({count})', { count: sides(true).toLocaleString() })}</dt>
          <Amount value={totals.sentSats} as="dd" />
        </div>
        <div className="black-box-figure">
          <dt>{t('Returned ({count})', { count: sides(false).toLocaleString() })}</dt>
          <Amount value={totals.returnedSats} as="dd" />
        </div>
        <div className="black-box-figure">
          <dt>{t('Difference')}</dt>
          <dd>
            <Amount value={totals.differenceSats} signed />
            {totals.differencePercent !== undefined && !privacy && (
              <span className="small muted">
                {' '}
                ({totals.differencePercent.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                %)
              </span>
            )}
          </dd>
        </div>
      </dl>
      <label className="round-trip-carry">
        <span className="small">{t('The returning coins carry')}</span>
        <select
          aria-label={t('What the returning coins of {name} carry', {
            name: privacy ? PRIVATE_MASK : name,
          })}
          value={options.inheritance}
          disabled={disabled}
          onChange={(event) =>
            setOptions({
              ...options,
              inheritance: event.target.value as Inheritance,
              tagId: options.tagId || tags[0]?.id || '',
            })
          }
        >
          <option value="inherit">{t('The sources of what was sent')}</option>
          {tags.length > 0 && <option value="tag">{t('The same, plus a tag')}</option>}
          <option value="none">{t('Nothing (ask for a sender)')}</option>
        </select>
        {options.inheritance === 'tag' && (
          <select
            aria-label={t('Tag')}
            value={options.tagId}
            disabled={disabled}
            onChange={(event) => setOptions({ ...options, tagId: event.target.value })}
          >
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        )}
      </label>
      {link.note && (
        <p className="small muted">
          <Private>{link.note}</Private>
        </p>
      )}
    </li>
  );
}
