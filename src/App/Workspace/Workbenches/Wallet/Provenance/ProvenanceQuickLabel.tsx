import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import {
  isInflowReason,
  provenanceAttention,
  type AttentionItem,
} from '../../../../../Core/Workspace/Provenance/attention';
import {
  provenanceSubjects,
  type ProvenanceResult,
  type ProvenanceSubject,
} from '../../../../../Core/Workspace/Provenance/provenance';
import { short } from '../../../../../Core/Formatting';
import {
  assignCounterparty,
  setCounterpartySelection,
} from '../../../../../Core/Workspace/Counterparties/counterparties';
import {
  createCounterpartyFromTemplate,
  RAMP_TEMPLATES,
  type RampKind,
  type RampTemplate,
} from '../../../../../Core/Workspace/Counterparties/rampProfiles';
import { MAX_ANNOTATION_LABEL_LENGTH } from '../../../../../Core/Workspace/Annotations/annotations';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { AttentionMark } from '../../../../Controls/Display/AttentionMark';
import { CollapsedFiatFields } from '../../../../Controls/Metadata/FiatFields';
import { PROVENANCE_CLASS_COLORS } from '../../../../Controls/Display/provenanceStatus';
import { CounterpartyPicker } from '../WalletCounterparties';
import { ClassButtons } from './ProvenanceWorklists';
import { LinkToOutflow } from './ProvenanceLinkPicker';
import { counterpartyName, paidSats, type ProvenanceEditing } from './provenanceView';
import { allWalletScripthashes } from '../../../../../Core/Workspace/Provenance/inheritance';
import type { WorkspaceController } from '../../../useWorkspace';
import { useWorkspaceProvenance } from '../../../useWorkspaceProvenance';
import './provenance-workbench.css';
import { usePrivate } from '../../../../privacyMode';
import { usePrivateText } from '../../../../Controls/Display/usePrivateText';
import { hasBitcoinWallets } from '../../../../../Core/Workspace/Wallets/walletViews';

type Direction = 'inflow' | 'outflow';

interface QuickGroup {
  label: string;
  /** Names in RAMP_TEMPLATES. */
  templates?: readonly string[];
  /** A free name, created with this kind. */
  named?: { kind: RampKind; placeholder: string };
  /** Offers Link to outflow (inflows only). */
  link?: boolean;
}

const INFLOW_GROUPS: readonly QuickGroup[] = [
  {
    label: 'Exchange, KYC',
    templates: ['Coinbase', 'Kraken', 'Bitpanda', 'Bitstamp'],
  },
  { label: 'Cash, noKYC', templates: ['Cash meetup'] },
  { label: 'P2P, noKYC', templates: ['Bisq', 'RoboSats', 'Peach'] },
  {
    label: 'Mining or gift',
    templates: ['Mining'],
    named: { kind: 'gift', placeholder: 'Gift from…' },
  },
  { label: 'Own wallet, swap', link: true },
];

const OUTFLOW_GROUPS: readonly QuickGroup[] = [
  {
    label: 'Merchant',
    templates: ['Proton', 'Bitrefill'],
    named: { kind: 'merchant', placeholder: 'Other merchant…' },
  },
  { label: 'My Lightning', templates: ['Phoenix', 'Wallet of Satoshi'] },
  { label: 'My exchange', templates: ['Kraken account'] },
  { label: 'Swap', templates: ['Boltz', 'SideSwap'] },
  { label: 'P2P sale', templates: ['Cash meetup', 'Bisq', 'RoboSats', 'Peach'] },
  { label: 'Person or friend', named: { kind: 'person', placeholder: 'Name…' } },
];

const TEMPLATES = new Map(RAMP_TEMPLATES.map((template) => [template.name, template]));

/** Whether the transaction asks where coins came from or where they went, if either. */
function directionOf(
  result: ProvenanceResult,
  txid: string,
  items: readonly AttentionItem[],
): Direction | undefined {
  const question = items.find((item) => item.kind === 'question');
  if (question) return isInflowReason(question.reason) ? 'inflow' : 'outflow';
  const transaction = result.transactions.get(txid);
  if (!transaction) return undefined;
  if (transaction.kind === 'inflow') return transaction.coinbase ? undefined : 'inflow';
  return transaction.ownInputIds.length &&
    transaction.externalOutputs.some((output) => output.payable)
    ? 'outflow'
    : undefined;
}

/** The worklist row's subjects, or the same subjects rebuilt once the row has left the list. */
function subjectsOf(result: ProvenanceResult, txid: string, direction: Direction) {
  const row =
    direction === 'inflow'
      ? result.worklists.inflows.find((item) => item.transactionId === txid)
      : result.worklists.outflows.find((item) => item.transactionId === txid);
  if (row) return row.subjects;
  const transaction = result.transactions.get(txid);
  const ids = direction === 'inflow' ? transaction?.ownOutputIds : transaction?.ownInputIds;
  const anchors = (ids ?? []).map((id) => ({
    id,
    walletIds: result.outputs.get(id)?.walletIds ?? [],
  }));
  return provenanceSubjects(txid, direction === 'inflow' ? 'received' : 'sent', anchors);
}

function findCounterparty(workspace: Workspace, name: string) {
  const wanted = name.trim().toLowerCase();
  return workspace.counterparties?.definitions.find(
    (party) => counterpartyName(workspace, party.id).toLowerCase() === wanted,
  );
}

/**
 * Assign the counterparty named by `template` to every subject, creating it from the template
 * when no counterparty has that name yet. One workspace edit, so one Undo.
 */
function assignTemplate(
  workspace: Workspace,
  template: RampTemplate,
  subjects: readonly ProvenanceSubject[],
  newId: string,
): Workspace {
  const existing = findCounterparty(workspace, template.name);
  if (existing)
    return subjects.reduce(
      (next, subject) => setCounterpartySelection(next, existing.id, subject, 'all'),
      workspace,
    );
  const [first, ...rest] = subjects;
  const created = createCounterpartyFromTemplate(
    workspace,
    template,
    newId,
    PROVENANCE_CLASS_COLORS,
    first,
  );
  return rest.reduce((next, subject) => assignCounterparty(next, newId, subject), created);
}

function unassign(workspace: Workspace, partyId: string, subjects: readonly ProvenanceSubject[]) {
  return subjects.reduce(
    (next, subject) => setCounterpartySelection(next, partyId, subject, 'none'),
    workspace,
  );
}

/** What happened, in plain words, for a warning on this transaction. */
function warningText(
  result: ProvenanceResult,
  txid: string,
  item: AttentionItem,
  reveal: (text: string) => string,
) {
  const names = (ids: readonly string[]) =>
    ids
      .flatMap((id) => result.sources.get(`party:${id}`)?.name ?? [])
      .map(reveal)
      .join(', ') || 'the service';
  if (item.reason === 'disclosure') {
    const event = result.disclosureEvents.find((entry) => entry.transactionId === txid);
    const venue = names(event?.counterpartyIds ?? []);
    return {
      title: 'noKYC coins sent to a KYC service',
      text: `This payment sent noKYC coins to ${venue}, which knows who you are. ${venue} can now connect these coins to you.`,
    };
  }
  const event = result.contaminationEvents.find((entry) => entry.transactionId === txid);
  const title = 'KYC and noKYC coins combined';
  if (event?.bridge?.kind === 'own-account')
    return {
      title,
      text: `KYC and noKYC coins were both paid into ${names(event.bridge.counterpartyIds)} before this withdrawal, so the coins it brought back count as mixed.`,
    };
  if (event?.bridge)
    return {
      title,
      text: 'The linked payments carried KYC and noKYC coins, so the coins that came back count as mixed.',
    };
  if (event?.taggedOutputIds)
    return {
      title,
      text: 'A KYC or noKYC tag here added the other class to these coins, so they count as mixed.',
    };
  return {
    title,
    text: 'This transaction spent KYC and noKYC coins together. Anyone watching the chain can now link them, and the coins it created count as mixed.',
  };
}

export interface ProvenanceQuickLabelProps {
  editing: ProvenanceEditing;
  txid: string;
  /** Every wallet's verified script hashes, for the recipient's output scope. */
  walletScripthashes: ReadonlySet<string>;
  /** A new value moves focus to the panel, for example after its marker was clicked. */
  focusKey?: number;
  /** Transactions left to label and the step to the next one. */
  next?: { count: number; onNext: () => void };
  /** Opens the KYC + noKYC section of Provenance. */
  onOpenProvenance: () => void;
}

/**
 * What one transaction still needs, with quick answers: where its coins came from or went, a
 * KYC or noKYC class and trade details, plus its warnings in plain words. Every edit goes
 * through the same owners as the Provenance worklists.
 */
export function ProvenanceQuickLabel({
  editing,
  txid,
  walletScripthashes,
  focusKey,
  next,
  onOpenProvenance,
}: ProvenanceQuickLabelProps) {
  const { result } = editing;
  const reveal = usePrivate();
  const items = provenanceAttention(result).byTransaction.get(txid) ?? [];
  const direction = directionOf(result, txid, items);
  const question = items.find((item) => item.kind === 'question');
  const warnings = items.filter((item) => item.kind === 'warning');
  // Answers stay once the question is answered, until the panel closes; a transaction opened
  // with only warnings shows just those.
  const [asked] = useState(() => !!question);
  const answers = direction && (question || asked) ? direction : undefined;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    if (focusKey !== undefined) headingRef.current?.focus({ preventScroll: false });
  }, [focusKey]);
  if (!answers && !warnings.length) return null;
  return (
    <section
      className="provenance-quick-label compact-controls"
      aria-labelledby={headingId}
      data-testid="quick-label"
    >
      {answers ? (
        <QuickAnswers
          editing={editing}
          txid={txid}
          direction={answers}
          question={question}
          walletScripthashes={walletScripthashes}
          headingId={headingId}
          headingRef={headingRef}
        />
      ) : null}
      {warnings.map((item, index) => {
        const { title, text } = warningText(result, txid, item, reveal);
        const first = !answers && index === 0;
        return (
          <div key={item.reason} className="provenance-quick-warning">
            <h3
              className="provenance-quick-heading"
              id={first ? headingId : undefined}
              ref={first ? headingRef : undefined}
              tabIndex={first ? -1 : undefined}
            >
              <AttentionMark kind="warning" size="lg" />
              {title}
            </h3>
            <p className="small">{text}</p>
            <button className="text-button" onClick={onOpenProvenance}>
              Open in Provenance <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {next && next.count > 0 && !question && (
        <div className="provenance-quick-footer">
          <button onClick={next.onNext}>
            Next unknown <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

function QuickAnswers({
  editing,
  txid,
  direction,
  question,
  walletScripthashes,
  headingId,
  headingRef,
}: {
  editing: ProvenanceEditing;
  txid: string;
  direction: Direction;
  question: AttentionItem | undefined;
  walletScripthashes: ReadonlySet<string>;
  headingId: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const { workspace, result } = editing;
  const reveal = usePrivate();
  const revealText = usePrivateText(workspace);
  const [error, setError] = useState('');
  const transaction = result.transactions.get(txid);
  const subjects = subjectsOf(result, txid, direction);
  const assignedIds =
    (direction === 'inflow' ? transaction?.assignedSenderIds : transaction?.recipientIds) ?? [];
  const names = assignedIds.map((id) => counterpartyName(workspace, id));
  const label = `${direction} ${reveal(short(txid))}`;
  const disabled = !editing.active || editing.busy;
  const groups = direction === 'inflow' ? INFLOW_GROUPS : OUTFLOW_GROUPS;
  const apply = (update: (current: Workspace) => Workspace, notice: string) => {
    try {
      update(workspace);
      editing.onChange(update);
      editing.onNotice(notice);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this label.');
    }
  };
  const choose = (template: RampTemplate, toggle = true) => {
    const existing = findCounterparty(workspace, template.name);
    if (toggle && existing && assignedIds.includes(existing.id)) {
      apply((current) => unassign(current, existing.id, subjects), `${template.name} removed`);
      return;
    }
    const id = crypto.randomUUID();
    apply(
      (current) => assignTemplate(current, template, subjects, id),
      `${direction === 'inflow' ? 'Sender' : 'Recipient'} set to ${template.name}`,
    );
  };
  // The extra hint when the sender is known but something else is missing.
  const hint =
    question && question.reason !== 'inflow-sender' && question.reason !== 'outflow-recipient'
      ? revealText(question.label.replace(/^Needs information: /, ''))
      : undefined;
  const fiatSats =
    direction === 'inflow'
      ? (transaction?.ownOutputIds ?? []).reduce(
          (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
          0,
        )
      : paidSats(transaction?.externalOutputs ?? []);
  return (
    <div className="provenance-quick-answers">
      <h3 className="provenance-quick-heading" id={headingId} ref={headingRef} tabIndex={-1}>
        {question ? (
          <AttentionMark kind="question" size="lg" />
        ) : (
          <span className="provenance-quick-done" aria-hidden="true">
            ✓
          </span>
        )}
        {direction === 'inflow' ? 'Where did this come from?' : 'Where did this go?'}
      </h3>
      {hint && <p className="small muted">{hint}</p>}
      {names.length > 0 && (
        <p className="provenance-quick-current small">
          <span className="provenance-field-label">
            {direction === 'inflow' ? 'Sender' : 'Recipient'}
          </span>
          <strong>{names.map(reveal).join(', ')}</strong>
        </p>
      )}
      {subjects.length > 0 &&
        groups.map((group) => (
          <div
            key={group.label}
            className="provenance-quick-group"
            role="group"
            aria-label={group.label}
          >
            <span className="provenance-quick-group-label">{group.label}</span>
            <span className="provenance-quick-choices">
              {group.templates?.map((name) => {
                const template = TEMPLATES.get(name)!;
                const existing = findCounterparty(workspace, name);
                const pressed = !!existing && assignedIds.includes(existing.id);
                return (
                  <button
                    key={name}
                    className={`provenance-quick-choice${pressed ? ' active' : ''}`}
                    aria-pressed={pressed}
                    title={template.summary}
                    disabled={disabled}
                    onClick={() => choose(template)}
                  >
                    {name}
                  </button>
                );
              })}
              {group.named && (
                <NamedChoice
                  placeholder={group.named.placeholder}
                  label={group.label}
                  disabled={disabled}
                  onCreate={(name) =>
                    choose({ name, summary: '', rampKind: group.named!.kind }, false)
                  }
                />
              )}
              {group.link && direction === 'inflow' && (
                <LinkToOutflow editing={editing} transactionId={txid} label={label} />
              )}
            </span>
          </div>
        ))}
      {subjects.length > 0 && (
        <div className="provenance-quick-group">
          <span className="provenance-quick-group-label">Other</span>
          <span className="provenance-quick-choices" data-quick-picker>
            {subjects.map((subject) => (
              <CounterpartyPicker
                key={subject.walletId}
                workspace={workspace}
                subject={subject}
                walletScripthashes={direction === 'outflow' ? walletScripthashes : undefined}
                onChange={editing.onChange}
                onNotice={editing.onNotice}
                disabled={disabled}
                active={editing.active}
                label={`Edit ${direction === 'inflow' ? 'senders' : 'recipients'} of ${label}`}
              >
                <Plus size={13} aria-hidden="true" />
                <span className="wallet-field-text muted">Search or create…</span>
              </CounterpartyPicker>
            ))}
          </span>
        </div>
      )}
      {direction === 'inflow' && (
        <div className="provenance-quick-group">
          <span className="provenance-quick-group-label">Class</span>
          <ClassButtons
            editing={editing}
            ids={[`tx:${txid}`, ...(transaction?.ownOutputIds ?? [])]}
            label={label}
          />
        </div>
      )}
      <CollapsedFiatFields
        label={label}
        workspace={workspace}
        txid={txid}
        direction={direction === 'inflow' ? 'paid' : 'received'}
        referenceSats={fiatSats}
        disabled={disabled}
        onChange={editing.onChange}
      />
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
    </div>
  );
}

/** A free name for the group's kind, e.g. another merchant or the person who sent a gift. */
function NamedChoice({
  placeholder,
  label,
  disabled,
  onCreate,
}: {
  placeholder: string;
  label: string;
  disabled: boolean;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState('');
  return (
    <form
      className="provenance-quick-named"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        onCreate(name.trim());
        setName('');
      }}
    >
      <input
        type="text"
        aria-label={`${label}: name`}
        placeholder={placeholder}
        maxLength={MAX_ANNOTATION_LABEL_LENGTH}
        value={name}
        disabled={disabled}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" disabled={disabled || !name.trim()}>
        Add
      </button>
    </form>
  );
}

/** What Flow passes for the transaction open in its sidebar. */
export interface FlowQuickLabelProps {
  txid: string;
  /** A new value moves focus to the panel. */
  focusKey?: number;
  next?: { count: number; onNext: () => void };
}

/** Binds the quick labels to the workspace controller for Flow's sidebar. */
export function FlowQuickLabel({
  workspace,
  txid,
  focusKey,
  next,
}: FlowQuickLabelProps & { workspace: WorkspaceController }) {
  const {
    activeWorkspace,
    edit,
    setNotice,
    viewOwner,
    workbench,
    lockingWorkspace,
    tour,
    operation,
  } = workspace;
  const { showInFlow } = workspace.graph.actions;
  const { openSection } = workspace.provenance.actions;
  const result = useWorkspaceProvenance(
    activeWorkspace,
    !!activeWorkspace && hasBitcoinWallets(activeWorkspace.wallets),
  );
  const network = activeWorkspace?.network;
  const definitions = activeWorkspace?.wallets.definitions;
  const multisig = activeWorkspace?.wallets.multisig;
  const addressSets = activeWorkspace?.wallets.addressSets;
  const walletScripthashes = useMemo(
    () =>
      network && definitions
        ? allWalletScripthashes({ network, wallets: { definitions, multisig, addressSets } })
        : new Set<string>(),
    [network, definitions, multisig, addressSets],
  );
  if (!activeWorkspace || !result) return null;
  return (
    <ProvenanceQuickLabel
      editing={{
        workspace: activeWorkspace,
        result,
        active:
          viewOwner === activeWorkspace.id &&
          workbench === 'graph' &&
          !lockingWorkspace &&
          !tour.step,
        busy: !!operation.status,
        onChange: (update, group) => edit(update, true, group),
        onNotice: setNotice,
        onOpenRecord: (ids) => showInFlow(ids[0]),
      }}
      txid={txid}
      walletScripthashes={walletScripthashes}
      focusKey={focusKey}
      next={next}
      onOpenProvenance={() => openSection('combined')}
    />
  );
}
