import { ProvenanceAmount } from './ProvenanceAmount';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ArrowUpRight, Keyboard, Network, Plus, Tags, Unlink } from 'lucide-react';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import type {
  InflowWorkItem,
  OutflowWorkItem,
  ProvenanceBridge,
} from '../../../../../Core/Workspace/Provenance/provenance';
import {
  BRIDGE_PROVIDER_NAMES,
  setBridgeVia,
  unlinkInflow,
} from '../../../../../Core/Workspace/Annotations/bridges';
import { classifyProvenanceTag } from '../../../../../Core/Workspace/Provenance/provenance';
import {
  provenanceClassesOf,
  setProvenanceClass,
  type ProvenanceClass,
} from '../../../../../Core/Workspace/Provenance/provenanceTags';
import { short } from '../../../../../Core/Formatting';
import { listCounterpartiesForRelationship } from '../../../../../Core/Workspace/Counterparties/counterparties';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { usePrivacyMode, usePrivate } from '../../../../privacyMode';
import { BatchTagEditor, MetadataPopover } from '../../../../Controls/Metadata/MetadataEditors';
import { CollapsedFiatFields } from '../../../../Controls/Metadata/FiatFields';
import { CounterpartyPicker } from '../WalletCounterparties';
import {
  PROVENANCE_CLASS_COLORS,
  PROVENANCE_STATUS_LABELS,
} from '../../../../Controls/Display/provenanceStatus';
import {
  counterpartyName,
  paidSats,
  sourceNames,
  transactionDate,
  walletNames,
  type ProvenanceEditing,
} from './provenanceView';
import { LinkToOutflow } from './ProvenanceLinkPicker';
import { OwnWalletHint } from './OwnWalletHint';
import { BlackBoxList } from './BlackBoxes';
import { useTranslation } from '../../../../i18n';

export type { ProvenanceEditing } from './provenanceView';

const PAGE = 50;

/** Up/Down moves between rows; when a labelled row leaves the list, focus stays at its place. */
function useRowFocus(keys: readonly string[]) {
  const listRef = useRef<HTMLOListElement>(null);
  const focused = useRef<{ key: string; index: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const current = focused.current;
    if (!current || keys.includes(current.key)) return;
    // Only recover focus that the removed row took with it.
    const active = document.activeElement;
    if (active && active !== document.body && !listRef.current?.contains(active)) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-provenance-row]');
    if (!rows?.length) return;
    const row = rows[Math.min(current.index, rows.length - 1)];
    row.focus();
  }, [keys]);
  const rowProps = (key: string, index: number) => ({
    'data-provenance-row': key,
    tabIndex: 0,
    // Kept after blur: a picker popover takes focus outside the row, and the next row
    // should receive it when the labelled row leaves the list.
    onFocus: () => {
      focused.current = { key, index };
    },
  });
  const move = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
    event.preventDefault();
    const sibling =
      event.key === 'ArrowDown'
        ? event.currentTarget.nextElementSibling
        : event.currentTarget.previousElementSibling;
    if (sibling instanceof HTMLElement && sibling.dataset.provenanceRow) sibling.focus();
    return true;
  };
  return { listRef, rowProps, move };
}

function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  return total > shown ? (
    <button className="provenance-more" onClick={onMore}>
      Show more ({(total - shown).toLocaleString()} remaining)
    </button>
  ) : null;
}

function RecordActions({
  ids,
  label,
  editing,
}: {
  ids: string[];
  label: string;
  editing: Pick<ProvenanceEditing, 'active' | 'onOpenRecord'>;
}) {
  return (
    <span className="provenance-actions">
      <button
        className="icon-button"
        aria-label={`Inspect ${label}`}
        title="Inspect"
        disabled={!editing.active}
        onClick={() => editing.onOpenRecord(ids, 'inspect')}
      >
        <ArrowUpRight size={14} />
      </button>
      <button
        className="icon-button"
        aria-label={`Show ${label} on graph`}
        title="Show on graph"
        disabled={!editing.active}
        onClick={() => editing.onOpenRecord(ids, 'show')}
      >
        <Network size={14} />
      </button>
    </span>
  );
}

function PartyValue({ names, empty }: { names: string[]; empty: string }) {
  const reveal = usePrivate();
  return names.length ? (
    <span className="wallet-field-text">{names.map(reveal).join(', ')}</span>
  ) : (
    <>
      <Plus size={13} aria-hidden="true" />
      <span className="wallet-field-text muted">{empty}</span>
    </>
  );
}

export function ClassButtons({
  editing,
  ids,
  label,
}: {
  editing: ProvenanceEditing;
  ids: string[];
  label: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [scope, setScope] = useState('transaction');
  const classes = provenanceClassesOf(editing.workspace, ids.slice(0, 1));
  const outputIds = ids.slice(1);
  const tagIds = scope === 'transaction' ? ids.slice(0, 1) : [scope];
  const toggle = (kind: ProvenanceClass) => {
    const next = classes[kind] ? undefined : kind;
    editing.onChange((current) =>
      setProvenanceClass(current, ids.slice(0, 1), next, PROVENANCE_CLASS_COLORS),
    );
  };
  return (
    <span className="provenance-class" role="group" aria-label={`Classify ${label}`}>
      {(['kyc', 'noKyc'] as const).map((kind) => (
        <button
          key={kind}
          className={classes[kind] ? 'active' : ''}
          aria-pressed={classes[kind]}
          disabled={!editing.active || editing.busy}
          onClick={() => toggle(kind)}
        >
          {kind === 'kyc' ? 'KYC' : 'noKYC'}
        </button>
      ))}
      <button
        className="icon-button"
        aria-label={`Tags for ${label}`}
        title="Tags"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        disabled={!editing.active || editing.busy}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Tags size={14} />
      </button>
      {anchor && (
        <MetadataPopover anchor={anchor} onClose={() => setAnchor(undefined)}>
          <BatchTagEditor
            workspace={editing.workspace}
            ids={tagIds}
            onClose={() => setAnchor(undefined)}
            onApply={(_summary, update) => editing.onChange(update)}
          >
            {outputIds.length > 1 && (
              <label className="provenance-tag-scope">
                Apply to
                <select value={scope} onChange={(event) => setScope(event.target.value)}>
                  <option value="transaction">Whole transaction</option>
                  {outputIds.map((id) => (
                    <option key={id} value={id}>
                      Output {id.split(':').at(-1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </BatchTagEditor>
        </MetadataPopover>
      )}
    </span>
  );
}

function TagList({ tags }: { tags: readonly string[] }) {
  return tags.length ? (
    <span className="provenance-tags">
      {tags.map((tag) => (
        <span key={tag} className="provenance-tag">
          <Private>{tag}</Private>
        </span>
      ))}
    </span>
  ) : null;
}

function Progress({ done, total, noun }: { done: number; total: number; noun: string }) {
  return (
    <span className="provenance-progress">
      <progress value={done} max={Math.max(total, 1)} aria-label={`${noun} labelled`} />
      {done.toLocaleString()} of {total.toLocaleString()} labelled
    </span>
  );
}

const MOVE_KEYS: [string, string][] = [['↑ ↓', 'Previous or next payment']];
const INFLOW_KEYS: [string, string][] = [
  ...MOVE_KEYS,
  ['S', 'Edit the sender'],
  ['1', 'Mark KYC'],
  ['2', 'Mark noKYC'],
];
const OUTFLOW_KEYS: [string, string][] = [...MOVE_KEYS, ['R', 'Edit the recipient']];

/** Keyboard shortcuts of a worklist, on demand. */
function Shortcuts({ keys }: { keys: readonly [string, string][] }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const id = useId();
  return (
    <>
      <button
        className="provenance-shortcuts-button"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Keyboard size={14} aria-hidden="true" /> Shortcuts
      </button>
      {anchor && (
        <AnchoredPopover
          id={id}
          anchor={anchor}
          title="Shortcuts"
          width={260}
          onClose={() => setAnchor(undefined)}
        >
          <p className="small muted provenance-shortcuts-hint">Select a row first.</p>
          <dl className="provenance-shortcuts">
            {keys.map(([key, action]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </AnchoredPopover>
      )}
    </>
  );
}

function ordered<T>(rows: readonly T[], newestFirst: boolean): readonly T[] {
  return newestFirst ? [...rows].reverse() : rows;
}

export function InflowWorklist({
  editing,
  progress,
  newestFirst,
  toolbar,
}: {
  editing: ProvenanceEditing;
  progress: { done: number; total: number };
  newestFirst: boolean;
  toolbar: ReactNode;
}) {
  const { workspace, result } = editing;
  const [limit, setLimit] = useState(PAGE);
  const rows = ordered(result.worklists.inflows, newestFirst);
  const shown = rows.slice(0, limit);
  const { listRef, rowProps, move } = useRowFocus(shown.map((row) => row.transactionId));
  return (
    <section aria-label="Inflows to label">
      <div className="provenance-section-heading">
        <Progress {...progress} noun="Inflows" />
        <span className="provenance-toolbar">
          {rows.length > 0 && <Shortcuts keys={INFLOW_KEYS} />}
          {toolbar}
        </span>
      </div>
      {!rows.length ? (
        <p className="provenance-empty">
          {progress.total
            ? 'Every inflow has a sender and a KYC classification.'
            : 'No incoming transactions in the loaded wallet history.'}
        </p>
      ) : (
        <>
          <ol className="provenance-list" ref={listRef}>
            {shown.map((row, index) => (
              <InflowRow
                key={row.transactionId}
                row={row}
                editing={editing}
                rowProps={rowProps(row.transactionId, index)}
                onMove={move}
                workspace={workspace}
              />
            ))}
          </ol>
          <ShowMore
            shown={shown.length}
            total={rows.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
        </>
      )}
    </section>
  );
}

function InflowRow({
  row,
  editing,
  rowProps,
  onMove,
  workspace,
}: {
  row: InflowWorkItem;
  editing: ProvenanceEditing;
  rowProps: ReturnType<ReturnType<typeof useRowFocus>['rowProps']>;
  onMove: (event: KeyboardEvent<HTMLElement>) => boolean;
  workspace: Workspace;
}) {
  const { result } = editing;
  const reveal = usePrivate();
  const bridge = result.bridges.get(row.transactionId);
  const senders = (result.transactions.get(row.transactionId)?.assignedSenderIds ?? []).map((id) =>
    counterpartyName(workspace, id),
  );
  const tags = [
    ...new Set(row.ownOutputIds.flatMap((id) => result.outputs.get(id)?.tags ?? [])),
  ].sort();
  const label = `inflow ${reveal(short(row.transactionId))}`;
  const ids = [`tx:${row.transactionId}`, ...row.ownOutputIds];
  const classify = (kind: ProvenanceClass) => {
    const classes = provenanceClassesOf(workspace, ids.slice(0, 1));
    editing.onChange((current) =>
      setProvenanceClass(
        current,
        ids.slice(0, 1),
        classes[kind] ? undefined : kind,
        PROVENANCE_CLASS_COLORS,
      ),
    );
  };
  return (
    <li
      className="provenance-row"
      aria-label={label}
      {...rowProps}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || onMove(event)) return;
        if (!editing.active || editing.busy) return;
        if (event.key === '1' || event.key === '2') {
          event.preventDefault();
          classify(event.key === '1' ? 'kyc' : 'noKyc');
        } else if (event.key.toLowerCase() === 's') {
          event.preventDefault();
          event.currentTarget
            .querySelector<HTMLButtonElement>('[data-sender-picker] button')
            ?.click();
        }
      }}
    >
      <div className="provenance-row-summary">
        <span className="provenance-date">{transactionDate(workspace, row.transactionId)}</span>
        <Amount value={row.valueSats} as="strong" />
        <span className="muted">
          <Private>{walletNames(workspace, row.walletIds)}</Private>
        </span>
        <RecordActions ids={[`tx:${row.transactionId}`]} label={label} editing={editing} />
      </div>
      <div className="provenance-row-fields">
        <span className="provenance-field" data-sender-picker>
          <span className="provenance-field-label">Sender</span>
          {!row.subjects.length && <span className="muted">Unknown</span>}
          {/* A sender applies to one wallet's received outputs, so each receiving wallet
              gets its own picker when a transaction pays several wallets. */}
          {row.subjects.map((subject) => (
            <span key={subject.walletId} className="provenance-field">
              {row.subjects.length > 1 && (
                <span className="muted">
                  <Private>{walletNames(workspace, [subject.walletId])}</Private>
                </span>
              )}
              <CounterpartyPicker
                workspace={workspace}
                subject={subject}
                onChange={editing.onChange}
                onNotice={editing.onNotice}
                disabled={!editing.active || editing.busy}
                active={editing.active}
                label={`Edit senders of ${label}${
                  row.subjects.length > 1
                    ? ` in ${reveal(walletNames(workspace, [subject.walletId]))}`
                    : ''
                }`}
              >
                <PartyValue
                  names={
                    row.subjects.length > 1
                      ? listCounterpartiesForRelationship(workspace, subject).map((party) =>
                          counterpartyName(workspace, party.id),
                        )
                      : senders
                  }
                  empty="Add a sender…"
                />
              </CounterpartyPicker>
            </span>
          ))}
        </span>
        <ClassButtons editing={editing} ids={ids} label={label} />
        <TagList tags={tags} />
        <LinkToOutflow editing={editing} transactionId={row.transactionId} label={label} />
        <CollapsedFiatFields
          label={label}
          workspace={workspace}
          txid={row.transactionId}
          direction="paid"
          referenceSats={row.valueSats}
          disabled={!editing.active || editing.busy}
          onChange={editing.onChange}
        />
      </div>
      <OwnWalletHint editing={editing} txid={row.transactionId} />
      {bridge && (
        <div className="provenance-row-fields">
          <BridgeVia editing={editing} bridge={bridge} />
        </div>
      )}
    </li>
  );
}

export function OutflowWorklist({
  editing,
  progress,
  newestFirst,
  walletScripthashes,
  toolbar,
}: {
  editing: ProvenanceEditing;
  progress: { done: number; total: number };
  newestFirst: boolean;
  walletScripthashes: ReadonlySet<string>;
  toolbar: ReactNode;
}) {
  const { result } = editing;
  const [limit, setLimit] = useState(PAGE);
  const rows = ordered(result.worklists.outflows, newestFirst);
  const shown = rows.slice(0, limit);
  const { listRef, rowProps, move } = useRowFocus(shown.map((row) => row.transactionId));
  return (
    <section aria-label="Outflows to label">
      <div className="provenance-section-heading">
        <Progress {...progress} noun="Outflows" />
        <span className="provenance-toolbar">
          {rows.length > 0 && <Shortcuts keys={OUTFLOW_KEYS} />}
          {toolbar}
        </span>
      </div>
      {!rows.length ? (
        <p className="provenance-empty">
          {progress.total
            ? 'Every outflow has a recipient.'
            : 'No outgoing payments in the loaded wallet history.'}
        </p>
      ) : (
        <>
          <ol className="provenance-list" ref={listRef}>
            {shown.map((row, index) => (
              <OutflowRow
                key={row.transactionId}
                row={row}
                editing={editing}
                rowProps={rowProps(row.transactionId, index)}
                onMove={move}
                walletScripthashes={walletScripthashes}
              />
            ))}
          </ol>
          <ShowMore
            shown={shown.length}
            total={rows.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
        </>
      )}
    </section>
  );
}

function OutflowRow({
  row,
  editing,
  rowProps,
  onMove,
  walletScripthashes,
}: {
  row: OutflowWorkItem;
  editing: ProvenanceEditing;
  rowProps: ReturnType<ReturnType<typeof useRowFocus>['rowProps']>;
  onMove: (event: KeyboardEvent<HTMLElement>) => boolean;
  walletScripthashes: ReadonlySet<string>;
}) {
  const { workspace, result } = editing;
  const transaction = result.transactions.get(row.transactionId);
  const destinations = (transaction?.externalOutputs ?? []).filter((output) =>
    row.outputIds.includes(output.outputId),
  );
  // A confidential Liquid output hides its amount; the row then shows no misleading total.
  const paid = paidSats(destinations);
  const recipients = (transaction?.recipientIds ?? []).map((id) => counterpartyName(workspace, id));
  const funded = sourceNames(result, transaction?.senderSourceIds ?? []);
  const reveal = usePrivate();
  const label = `outflow ${reveal(short(row.transactionId))}`;
  return (
    <li
      className="provenance-row"
      aria-label={label}
      {...rowProps}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || onMove(event)) return;
        if (editing.active && !editing.busy && event.key.toLowerCase() === 'r') {
          event.preventDefault();
          event.currentTarget
            .querySelector<HTMLButtonElement>('[data-recipient-picker] button')
            ?.click();
        }
      }}
    >
      <div className="provenance-row-summary">
        <span className="provenance-date">{transactionDate(workspace, row.transactionId)}</span>
        <ProvenanceAmount value={paid === undefined ? undefined : row.valueSats} as="strong" />
        <span className="muted">
          From <Private>{walletNames(workspace, row.walletIds)}</Private>
        </span>
        {row.collaborative && (
          <span
            className="provenance-badge"
            title="Coins from people outside your wallets were spent in the same transaction; an output may belong to one of them"
          >
            {transaction?.likelyCoinJoin ? 'Shared transaction (CoinJoin)' : 'Shared transaction'}
          </span>
        )}
        <RecordActions ids={[`tx:${row.transactionId}`]} label={label} editing={editing} />
      </div>
      <div className="provenance-row-fields is-top">
        <span className="provenance-field">
          <span className="provenance-field-label">To</span>
          <Destinations outputs={destinations} />
        </span>
        <span className="provenance-field" data-recipient-picker>
          <span className="provenance-field-label">Recipient</span>
          {row.subjects[0] ? (
            <CounterpartyPicker
              workspace={workspace}
              subject={row.subjects[0]}
              walletScripthashes={walletScripthashes}
              onChange={editing.onChange}
              onNotice={editing.onNotice}
              disabled={!editing.active || editing.busy}
              active={editing.active}
              label={`Edit recipients of ${label}`}
            >
              <PartyValue names={recipients} empty="Add a recipient…" />
            </CounterpartyPicker>
          ) : (
            <span className="muted">Unknown</span>
          )}
        </span>
        <span className="provenance-field">
          <span className="provenance-field-label">Funded by</span>
          <span title="Inherited from your labels">
            {funded.length ? <Names names={funded} /> : <span className="muted">Unknown</span>}
          </span>
        </span>
      </div>
      <div className="provenance-row-fields">
        <CollapsedFiatFields
          label={label}
          workspace={workspace}
          txid={row.transactionId}
          direction="received"
          referenceSats={paidSats(transaction?.externalOutputs ?? [])}
          disabled={!editing.active || editing.busy}
          onChange={editing.onChange}
        />
      </div>
      <OwnWalletHint editing={editing} txid={row.transactionId} />
    </li>
  );
}

const DESTINATIONS_SHOWN = 3;

/** Paid addresses one per line, the rest behind "Show all". */
function Destinations({
  outputs,
}: {
  outputs: readonly {
    outputId: string;
    address?: string;
    vout: number;
    valueSats: number;
    valueUnknown?: true;
  }[];
}) {
  const [all, setAll] = useState(false);
  const reveal = usePrivate();
  const shown = all ? outputs : outputs.slice(0, DESTINATIONS_SHOWN);
  return (
    <span className="provenance-destinations">
      {shown.map((output) => (
        <span key={output.outputId} className="provenance-destination">
          <code title={reveal(output.address ?? output.outputId)}>
            {output.address ? <Private>{short(output.address)}</Private> : `Output ${output.vout}`}
          </code>
          <ProvenanceAmount value={output.valueUnknown ? undefined : output.valueSats} as="small" />
        </span>
      ))}
      {outputs.length > DESTINATIONS_SHOWN && (
        <button className="text-button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all
            ? 'Show fewer'
            : `Show ${(outputs.length - DESTINATIONS_SHOWN).toLocaleString()} more`}
        </button>
      )}
    </span>
  );
}

export function Names({ names, max = 3 }: { names: readonly string[]; max?: number }) {
  const reveal = usePrivate();
  const shown = names.slice(0, max).map(reveal);
  return (
    <span title={names.length > max ? names.map(reveal).join(', ') : undefined}>
      {shown.join(', ')}
      {names.length > max && <span className="muted"> +{names.length - max}</span>}
    </span>
  );
}

/** Where a bridged inflow's provenance came from: an own account's pool or a confirmed link. */
export function BridgeVia({
  editing,
  bridge,
}: {
  editing: Pick<ProvenanceEditing, 'workspace' | 'result'>;
  bridge: ProvenanceBridge;
}) {
  const { workspace, result } = editing;
  const reveal = usePrivate();
  const t = useTranslation();
  const split = bridge.bisqPurchase;
  const outputIds = result.transactions.get(bridge.transactionId)?.ownOutputIds ?? [];
  const classOf = (tags: readonly string[] | undefined) => {
    const own = tags?.map(classifyProvenanceTag).find(Boolean);
    return own ? ` (${own === 'kyc' ? 'KYC' : 'noKYC'})` : '';
  };
  const isVenue = (id: string) =>
    bridge.counterpartyIds.includes(result.sources.get(id)?.counterpartyId ?? '');
  // The account itself is named once, in "From"; the rest is what was paid into it.
  const sourceIds =
    split && split !== 'unknown'
      ? split.depositSourceIds
      : [...new Set(outputIds.flatMap((id) => result.outputs.get(id)?.sourceIds ?? []))];
  const labels = sourceIds.flatMap((id) => {
    if (isVenue(id)) return [];
    const source = result.sources.get(id);
    return [`${reveal(source?.name ?? id)}${classOf(source?.tags)}`];
  });
  const venues = bridge.counterpartyIds
    .map(
      (id) =>
        `${reveal(counterpartyName(workspace, id))}${classOf(result.sources.get(`party:${id}`)?.tags)}`,
    )
    .join(', ');
  const named = !!bridge.provider && bridge.provider !== 'other';
  const venueClassified = bridge.counterpartyIds.some(
    (id) => !!classOf(result.sources.get(`party:${id}`)?.tags),
  );
  const empty = bridge.emptyPoolIds.length
    ? 'No deposits before this withdrawal'
    : bridge.kind === 'own-account' && venueClassified
      ? undefined
      : 'Source unknown';
  return (
    <>
      <span className="provenance-field provenance-via">
        {bridge.kind === 'own-account' ? (
          <>
            <span className="provenance-field-label">From</span>
            <span>{venues}</span>
          </>
        ) : (
          <>
            <span className="provenance-field-label">{named ? 'Swap' : 'Linked'}</span>
            <span>
              {named ? `${BRIDGE_PROVIDER_NAMES[bridge.provider!]}, from ` : 'From '}
              {bridge.fundingTransactionIds.length === 1 ? (
                <>
                  outflow{' '}
                  <code>
                    <Private>{short(bridge.fundingTransactionIds[0])}</Private>
                  </code>
                </>
              ) : (
                `${bridge.fundingTransactionIds.length} outflows`
              )}
            </span>
          </>
        )}
      </span>
      {split && split !== 'unknown' && (
        <>
          <span className="provenance-field provenance-via">
            <span className="provenance-field-label">{t('Bisq purchase (noKYC)')}</span>
            <Amount value={split.purchaseSats} />
          </span>
          <span className="provenance-field provenance-via">
            <span className="provenance-field-label">{t('Returned deposit')}</span>
            <Amount value={split.depositSats} />
            <span>{PROVENANCE_STATUS_LABELS[split.depositStatus]}</span>
          </span>
        </>
      )}
      {labels.length > 0 ? (
        <span className="provenance-field provenance-via">
          <span className="provenance-field-label">
            {split && split !== 'unknown'
              ? t('Deposit from')
              : bridge.kind === 'own-account'
                ? 'Deposits from'
                : 'Funded by'}
          </span>
          <span title={labels.join(' + ')}>{labels.join(' + ')}</span>
        </span>
      ) : (
        empty && <span className="muted">{empty}</span>
      )}
      {split === 'unknown' ? (
        <span className="provenance-badge warning">
          {t('Incomplete · Bisq purchase and deposit amounts unknown')}
        </span>
      ) : (
        bridge.incomplete && (
          <span
            className="provenance-badge warning"
            title="A linked or pooled outflow is not loaded; more sources may apply"
          >
            Incomplete
          </span>
        )
      )}
    </>
  );
}

/** Inflows explained by an own-account pool or a confirmed link, with their origin. */
export function BridgedList({
  editing,
  newestFirst,
  toolbar,
}: {
  editing: ProvenanceEditing;
  newestFirst: boolean;
  toolbar: ReactNode;
}) {
  const { workspace, result } = editing;
  const reveal = usePrivate();
  const privacy = usePrivacyMode();
  const [limit, setLimit] = useState(PAGE);
  const headingId = useId();
  const rows = ordered([...result.bridges.values()], newestFirst);
  const shown = rows.slice(0, limit);
  const ownAccounts = (workspace.counterparties?.definitions ?? []).filter(
    (party) => party.rampKind === 'own-account',
  );
  const t = useTranslation();
  return (
    <section aria-label={t('Accounts and swaps')}>
      <BlackBoxList editing={editing} />
      <div className="provenance-section-heading">
        <h2 id={headingId}>{t('Coins that came back')}</h2>
        {toolbar}
      </div>
      {!rows.length ? (
        <p className="provenance-empty">
          {t(
            'No coins came back from an own account or a linked swap yet. Mark an exchange account or Lightning wallet as Own account, or use Link to outflow on an incoming payment.',
          )}
        </p>
      ) : (
        <>
          <ol className="provenance-list" aria-labelledby={headingId}>
            {shown.map((bridge) => {
              const transaction = result.transactions.get(bridge.transactionId);
              const label = `inflow ${reveal(short(bridge.transactionId))}`;
              const valueSats = (transaction?.ownOutputIds ?? []).reduce(
                (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
                0,
              );
              return (
                <li key={bridge.transactionId} className="provenance-row" aria-label={label}>
                  <div className="provenance-row-summary">
                    <span className="provenance-date">
                      {transactionDate(workspace, bridge.transactionId)}
                    </span>
                    <Amount value={valueSats} as="strong" />
                    <span className="muted">
                      <Private>
                        {walletNames(workspace, transaction?.outputWalletIds ?? [])}
                      </Private>
                    </span>
                    <RecordActions
                      ids={[`tx:${bridge.transactionId}`]}
                      label={label}
                      editing={editing}
                    />
                  </div>
                  <div className="provenance-row-fields">
                    <BridgeVia editing={editing} bridge={bridge} />
                    {bridge.kind === 'link' && ownAccounts.length > 0 && (
                      <label className="provenance-field provenance-via">
                        <span className="provenance-field-label">Through</span>
                        <select
                          aria-label={`Own account between the payment and ${label}`}
                          value={
                            workspace.annotations.bridges?.find(
                              (entry) => entry.id === bridge.bridgeId,
                            )?.viaCounterpartyId ?? ''
                          }
                          disabled={!editing.active || editing.busy}
                          onChange={(event) => {
                            const via = event.target.value || undefined;
                            editing.onChange((current) =>
                              setBridgeVia(current, bridge.bridgeId!, via),
                            );
                          }}
                        >
                          <option value="">No own account</option>
                          {ownAccounts.map((party, index) => (
                            <option key={party.id} value={party.id}>
                              {privacy
                                ? `Own account ${index + 1}`
                                : counterpartyName(workspace, party.id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {bridge.kind === 'link' && (
                      <button
                        className="text-button"
                        aria-label={`Unlink ${label}`}
                        disabled={!editing.active || editing.busy}
                        onClick={() => {
                          editing.onChange((current) =>
                            unlinkInflow(
                              current,
                              bridge.transactionId,
                              transaction?.chain ?? 'bitcoin',
                            ),
                          );
                          editing.onNotice('Link removed.');
                        }}
                      >
                        <Unlink size={13} aria-hidden="true" /> Unlink
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <ShowMore
            shown={shown.length}
            total={rows.length}
            onMore={() => setLimit((current) => current + PAGE)}
          />
        </>
      )}
    </section>
  );
}
