import { useId, useMemo, useState } from 'react';
import { ArrowUpRight, Network, Plus, Trash2 } from 'lucide-react';
import { formatBitcoinAmount } from '../../../../../Core/Formatting';
import { BRIDGE_PROVIDER_NAMES } from '../../../../../Core/Workspace/Annotations/bridges';
import {
  BLACK_BOX_KINDS,
  BLACK_BOX_KIND_NAMES,
  assignOwnAccountTransaction,
  recordBalanceCheck,
  removeBalanceCheck,
  setBlackBoxKind,
  unassignOwnAccountTransaction,
  type BlackBoxKind,
} from '../../../../../Core/Workspace/Counterparties/ownAccounts';
import {
  createCounterpartyFromTemplate,
  RAMP_TEMPLATES,
  type RampTemplate,
} from '../../../../../Core/Workspace/Counterparties/rampProfiles';
import {
  blackBoxes,
  type AccountMovement,
  type BlackBox,
  type BlackBoxIssue,
} from '../../../../../Core/Workspace/Trades/blackBoxes';
import { buildTradeLedger } from '../../../../../Core/Workspace/Trades/ledger';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { PRIVATE_MASK, usePrivacyMode, usePrivate } from '../../../../privacyMode';
import { BlackBoxKindIcon, blackBoxKindCssColor } from '../../../../Controls/Display/blackBoxKind';
import { ProvenanceStatusBadge } from '../../../../Controls/Display/ProvenanceStatusBadge';
import { PROVENANCE_CLASS_COLORS } from '../../../../Controls/Display/provenanceStatus';
import { parseBtcAmount, todayDate } from '../../Trades/tradesView';
import { transactionDate, walletNames, type ProvenanceEditing } from './provenanceView';
import {
  LightningImportAction,
  LightningLedgerPanel,
  LightningNotices,
  takesLightningFiles,
  useLightningSuggestions,
  type LightningSuggestions,
} from './LightningLedger';
import { lightningLedger } from '../../../../../Core/Workspace/Lightning/ledger';
import type { LightningExplainWorklist } from '../../../../../Core/Workspace/Provenance/lightningPools';
import {
  LightningExplainList,
  SmallPaymentThreshold,
  SmallPaymentsLine,
  useLightningWorklist,
} from './LightningExplain';
import { LightningTransferReview, useLightningTransfers } from './LightningTransfers';
import { RoundTrips } from './RoundTrips';
import './lightning-round-trips.css';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { useTranslation } from '../../../../i18n';

const OWN_ACCOUNT_TEMPLATES = RAMP_TEMPLATES.filter(
  (template) => template.rampKind === 'own-account' && template.boxKind,
);

const ISSUE_TEXT: Record<Exclude<BlackBoxIssue, 'inconsistent-balance'>, string> = {
  'withdrawal-before-deposit':
    'More was withdrawn than had been deposited. Record the balance the account showed before, or assign the missing deposit.',
  'unknown-amounts':
    'Some trades on this account have no BTC amount, so the balance is incomplete.',
  'unloaded-link': 'A linked payment is not loaded, so the balance is incomplete.',
};

function movementName(movement: AccountMovement, t: Translate): string {
  if (movement.provider && (movement.kind === 'deposit' || movement.kind === 'withdrawal')) {
    const into = movement.kind === 'deposit';
    if (movement.provider === 'peg') return t(into ? 'Peg-in' : 'Peg-out');
    const provider =
      movement.provider === 'other' ? '' : `, ${BRIDGE_PROVIDER_NAMES[movement.provider]}`;
    return `${t(into ? 'Swap in' : 'Swap out')}${provider}`;
  }
  switch (movement.kind) {
    case 'deposit':
      return t('Deposit');
    case 'withdrawal':
      return t('Withdrawal');
    case 'affiliate-credit':
      return t('BTC affiliate credit');
    case 'rebate-credit':
      return t('BTC rebate');
    case 'buy':
      return t('Buy');
    case 'sell':
      return t('Sell');
    case 'fee':
      return t('Fee');
    case 'spent-inside':
      return t('Spent inside');
    case 'received-inside':
      return t('Received inside');
  }
}

type Translate = ReturnType<typeof useTranslation>;
const dayOf = (time: number | undefined, t: Translate) =>
  time === undefined ? t('Unconfirmed') : new Date(time).toISOString().slice(0, 10);

/** A balance typed as BTC; zero is a valid balance. */
function parseBalance(text: string): number {
  if (/^\s*0+([.,]0*)?\s*$/.test(text)) return 0;
  const sats = parseBtcAmount(text);
  if (sats === undefined) throw new Error('Enter the balance the account showed.');
  return sats;
}

/** Wallet transactions that could be assigned to the account in a direction, newest first. */
export function assignableTransactions(
  editing: Pick<ProvenanceEditing, 'workspace' | 'result'>,
  counterpartyId: string,
  direction: 'sent' | 'received',
) {
  const { workspace, result } = editing;
  // `sats` is undefined when a confidential Liquid output hides part of the amount.
  const rows: { txid: string; sats?: number; label: string }[] = [];
  for (const transaction of result.transactions.values()) {
    // Assigning works on Bitcoin wallet transactions only; a Liquid one would change nothing.
    if (transaction.chain === 'liquid') continue;
    if (direction === 'sent') {
      if (transaction.kind !== 'outflow' && transaction.kind !== 'mixed') continue;
      const payable = transaction.externalOutputs.filter((output) => output.payable);
      if (!payable.length || payable.some((output) => output.recipientIds.includes(counterpartyId)))
        continue;
      const sats = payable.some((output) => output.valueUnknown)
        ? undefined
        : payable.reduce((sum, output) => sum + output.valueSats, 0);
      rows.push({
        txid: transaction.transactionId,
        sats,
        label: walletNames(workspace, transaction.inputWalletIds),
      });
    } else {
      if (transaction.kind !== 'inflow' || transaction.assignedSenderIds.includes(counterpartyId))
        continue;
      const sats = transaction.ownOutputIds.reduce(
        (sum, id) => sum + (result.outputs.get(id)?.valueSats ?? 0),
        0,
      );
      rows.push({
        txid: transaction.transactionId,
        sats,
        label: walletNames(workspace, transaction.outputWalletIds),
      });
    }
  }
  return rows.reverse();
}

/** The workspace with the transaction assigned, or undefined when that changes nothing (no
 * wallet took part in it, or it is assigned already). */
export function assignedTransaction(
  workspace: Workspace,
  counterpartyId: string,
  txid: string,
  direction: 'sent' | 'received',
): Workspace | undefined {
  const next = assignOwnAccountTransaction(workspace, counterpartyId, txid, direction);
  return next === workspace ? undefined : next;
}

/** Every own account with what went in and out on chain, its balance and recorded balances. */
export function BlackBoxList({ editing }: { editing: ProvenanceEditing }) {
  const { workspace, result } = editing;
  const t = useTranslation();
  const headingId = useId();
  const popoverId = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  if (anchor && !editing.active) setAnchor(undefined);
  const boxes = useMemo(
    () => blackBoxes(workspace, buildTradeLedger(workspace, result).rows, result),
    [workspace, result],
  );
  const lightning = useLightningSuggestions(workspace);
  const worklist = useLightningWorklist(workspace);
  const transfers = useLightningTransfers(workspace);
  const taken = new Set(boxes.map((box) => box.name.toLowerCase()));
  return (
    <>
      <section className="black-boxes" aria-labelledby={headingId}>
        <div className="provenance-section-heading">
          <h2 id={headingId}>{t('Black boxes')}</h2>
          <button
            disabled={!editing.active || editing.busy}
            aria-haspopup="dialog"
            aria-expanded={!!anchor}
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            <Plus size={13} aria-hidden="true" /> {t('Add account')}
          </button>
        </div>
        {anchor && (
          <AnchoredPopover
            id={popoverId}
            anchor={anchor}
            title={t('Add account')}
            width={340}
            className="compact-controls"
            onClose={() => setAnchor(undefined)}
          >
            <AddBlackBox
              taken={taken}
              onAdd={(template) => {
                setAnchor(undefined);
                editing.onChange((current) =>
                  createCounterpartyFromTemplate(
                    current,
                    template,
                    crypto.randomUUID(),
                    PROVENANCE_CLASS_COLORS,
                  ),
                );
                editing.onNotice(t('{name} added.', { name: template.name }));
              }}
            />
          </AnchoredPopover>
        )}
        {worklist && <SmallPaymentThreshold editing={editing} worklist={worklist} />}
        {boxes.length ? (
          <ul className="black-box-list">
            {boxes.map((box) => (
              <BlackBoxCard
                key={box.counterpartyId}
                box={box}
                editing={editing}
                lightning={lightning}
                worklist={worklist}
              />
            ))}
          </ul>
        ) : (
          <p className="provenance-empty">
            {t(
              'Add your exchange accounts and Lightning, Liquid or ecash wallets to follow what you sent into them and what came back.',
            )}
          </p>
        )}
        {transfers && <LightningTransferReview editing={editing} state={transfers} />}
      </section>
      <RoundTrips editing={editing} />
    </>
  );
}

function AddBlackBox({
  taken,
  onAdd,
}: {
  taken: ReadonlySet<string>;
  onAdd: (template: RampTemplate) => void;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<BlackBoxKind>('custodial');
  const templates = OWN_ACCOUNT_TEMPLATES.filter(
    (template) => !taken.has(template.name.toLowerCase()),
  );
  return (
    <div className="black-box-add">
      {templates.length > 0 && (
        <ul className="black-box-templates" aria-label={t('Templates')}>
          {templates.map((template) => (
            <li key={template.name}>
              <button onClick={() => onAdd(template)}>
                <BlackBoxKindIcon kind={template.boxKind!} />
                <span>{template.name}</span>
                <small className="muted">{t(template.summary)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="black-box-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onAdd({
            name: name.trim(),
            summary: BLACK_BOX_KIND_NAMES[kind],
            rampKind: 'own-account',
            boxKind: kind,
          });
        }}
      >
        <label>
          <span>{t('Other account')}</span>
          <input
            aria-label={t('Account name')}
            placeholder={t('Name')}
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <KindSelect label={t('Kind of the new account')} value={kind} onChange={setKind} />
        <button type="submit" className="primary" disabled={!name.trim()}>
          {t('Add')}
        </button>
      </form>
    </div>
  );
}

function KindSelect({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: BlackBoxKind;
  disabled?: boolean;
  onChange: (kind: BlackBoxKind) => void;
}) {
  const t = useTranslation();
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as BlackBoxKind)}
    >
      {BLACK_BOX_KINDS.map((kind) => (
        <option key={kind} value={kind}>
          {t(BLACK_BOX_KIND_NAMES[kind])}
        </option>
      ))}
    </select>
  );
}

const CHART = { width: 240, height: 56, pad: 4 };
/** Points beyond which the chart draws the line only, without a mark per movement. */
const MAX_CHART_MARKS = 60;

/**
 * A long series reduced to what one chart column can show: per column the first, lowest,
 * highest and last balance, in time order. A Lightning history with tens of thousands of
 * payments then draws as a few hundred points with the same shape.
 */
function chartSeries<T extends { time: number; balanceSats: number }>(
  points: readonly T[],
  columns = CHART.width,
): readonly T[] {
  if (points.length <= columns * 4) return points;
  const t0 = points[0].time;
  const span = points.at(-1)!.time - t0 || 1;
  const out: T[] = [];
  let bucket: T[] = [];
  let current = -1;
  const flush = () => {
    if (!bucket.length) return;
    const low = bucket.reduce((a, b) => (b.balanceSats < a.balanceSats ? b : a));
    const high = bucket.reduce((a, b) => (b.balanceSats > a.balanceSats ? b : a));
    const kept = new Set([bucket[0], low, high, bucket.at(-1)!]);
    out.push(...bucket.filter((point) => kept.has(point)));
    bucket = [];
  };
  for (const point of points) {
    const column = Math.min(columns - 1, Math.floor(((point.time - t0) / span) * columns));
    if (column !== current) {
      flush();
      current = column;
    }
    bucket.push(point);
  }
  flush();
  return out;
}

/** The balance over time as a step line, with the zero line when the balance crosses it. */
function BalanceChart({ box }: { box: BlackBox }) {
  const t = useTranslation();
  const points = useMemo(() => chartSeries(box.series), [box.series]);
  if (points.length < 2) return null;
  const t0 = points[0].time;
  const t1 = points.at(-1)!.time;
  const values = points.map((point) => point.balanceSats);
  const low = Math.min(0, ...values);
  const high = Math.max(...values, low + 1);
  const x = (time: number) =>
    CHART.pad + (t1 === t0 ? 0 : ((time - t0) / (t1 - t0)) * (CHART.width - 2 * CHART.pad));
  const y = (value: number) =>
    CHART.pad + (1 - (value - low) / (high - low)) * (CHART.height - 2 * CHART.pad);
  const path = points
    .map((point, index) =>
      index
        ? `H${x(point.time).toFixed(1)}V${y(point.balanceSats).toFixed(1)}`
        : `M${x(point.time).toFixed(1)},${y(point.balanceSats).toFixed(1)}`,
    )
    .join('');
  return (
    <svg
      className="black-box-chart"
      viewBox={`0 0 ${CHART.width} ${CHART.height}`}
      role="img"
      aria-label={t('Balance from {from} to {to}', { from: dayOf(t0, t), to: dayOf(t1, t) })}
    >
      <line
        className="black-box-chart-zero"
        x1={CHART.pad}
        x2={CHART.width - CHART.pad}
        y1={y(0)}
        y2={y(0)}
      />
      <path className="black-box-chart-line" d={path} />
      {points.length <= MAX_CHART_MARKS &&
        points.map((point, index) => (
          <circle
            key={index}
            className="black-box-chart-mark"
            cx={x(point.time)}
            cy={y(point.balanceSats)}
            r={2}
          />
        ))}
    </svg>
  );
}

function Figure({ label, value, signed }: { label: string; value: number; signed?: boolean }) {
  const t = useTranslation();
  return (
    <div className="black-box-figure">
      <dt>{t(label)}</dt>
      <Amount value={value} as="dd" signed={signed} />
    </div>
  );
}

function BlackBoxCard({
  box,
  editing,
  lightning,
  worklist,
}: {
  box: BlackBox;
  editing: ProvenanceEditing;
  lightning: LightningSuggestions;
  worklist?: LightningExplainWorklist;
}) {
  const t = useTranslation();
  const [open, setOpen] = useState<'movements' | 'balances' | 'ledger' | 'explain' | undefined>();
  const toExplain = worklist?.entries.get(box.counterpartyId) ?? [];
  const answeredIgnored = (editing.workspace.lightning?.explanations ?? []).some(
    (answer) =>
      answer.counterpartyId === box.counterpartyId &&
      answer.sentToSomeoneElse === false &&
      answer.recipientId === undefined,
  );
  const lightningFiles = takesLightningFiles(editing.workspace, box);
  const ledgerEntries = lightningLedger(editing.workspace, box.counterpartyId)?.entries.length ?? 0;
  const reveal = usePrivate();
  const disabled = !editing.active || editing.busy;
  const txids = [...new Set(box.movements.flatMap((entry) => (entry.txid ? [entry.txid] : [])))];
  const listId = useId();
  const issues = box.issues.filter(
    (issue): issue is Exclude<BlackBoxIssue, 'inconsistent-balance'> =>
      issue !== 'inconsistent-balance',
  );
  const onChain = box.movements.filter(
    (entry) => entry.kind !== 'spent-inside' && entry.kind !== 'received-inside',
  );
  return (
    <li
      className="black-box"
      aria-label={reveal(box.name)}
      style={{ '--box-color': blackBoxKindCssColor(box.kind) } as React.CSSProperties}
    >
      <div className="black-box-header">
        <span className="black-box-icon">
          <BlackBoxKindIcon kind={box.kind} size={16} label={t(BLACK_BOX_KIND_NAMES[box.kind])} />
        </span>
        <h3>
          <Private>{box.name}</Private>
        </h3>
        <ProvenanceStatusBadge status={box.status} />
        {box.incomplete && (
          <span
            className="provenance-badge warning"
            title={t('Some movements are missing or unknown')}
          >
            {t('Incomplete')}
          </span>
        )}
        <span className="black-box-header-actions">
          <KindSelect
            label={t('Kind of {name}', { name: reveal(box.name) })}
            value={box.kind}
            disabled={disabled}
            onChange={(kind) => {
              editing.onChange((current) => setBlackBoxKind(current, box.counterpartyId, kind));
            }}
          />
          <button
            className="icon-button"
            aria-label={t('Open {name} in Flow', { name: reveal(box.name) })}
            title={t('Open in Flow')}
            disabled={!editing.active || !txids.length}
            onClick={() =>
              editing.onOpenRecord(
                txids.map((txid) => `tx:${txid}`),
                'show',
              )
            }
          >
            <Network size={14} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className="black-box-body">
        <dl className="black-box-figures">
          <Figure label="In" value={box.inSats} />
          <Figure label="Out" value={box.outSats} />
          <Figure label="Net" value={box.netSats} signed />
          {box.spentInsideSats > 0 && <Figure label="Spent inside" value={box.spentInsideSats} />}
          {box.receivedInsideSats > 0 && (
            <Figure label="Received inside" value={box.receivedInsideSats} />
          )}
          <div className="black-box-figure is-balance">
            <dt>{t('Balance')}</dt>
            <Amount value={box.balanceSats} as="dd" />
          </div>
        </dl>
        <BalanceChart box={box} />
      </div>
      {issues.map((issue) => (
        <p key={issue} className="black-box-issue small">
          {t(ISSUE_TEXT[issue])}
        </p>
      ))}
      <SmallPaymentsLine summary={box.smallPayments} />
      <LightningNotices box={box} editing={editing} suggestions={lightning} />
      <div className="black-box-toggles">
        <button
          className="text-button"
          aria-expanded={open === 'movements'}
          aria-controls={listId}
          onClick={() => setOpen(open === 'movements' ? undefined : 'movements')}
        >
          {t('Deposits and withdrawals ({count})', { count: onChain.length.toLocaleString() })}
        </button>
        <button
          className="text-button"
          aria-expanded={open === 'balances'}
          aria-controls={listId}
          onClick={() => setOpen(open === 'balances' ? undefined : 'balances')}
        >
          {t('Recorded balances ({count})', { count: box.checks.length.toLocaleString() })}
        </button>
        {lightningFiles && (
          <>
            <button
              className="text-button"
              aria-expanded={open === 'ledger'}
              aria-controls={listId}
              onClick={() => setOpen(open === 'ledger' ? undefined : 'ledger')}
            >
              {t('Lightning history ({count})', { count: ledgerEntries.toLocaleString() })}
            </button>
            <LightningImportAction box={box} editing={editing} />
          </>
        )}
        {(toExplain.length > 0 || answeredIgnored) && (
          <button
            className="text-button"
            aria-expanded={open === 'explain'}
            aria-controls={listId}
            onClick={() => setOpen(open === 'explain' ? undefined : 'explain')}
          >
            {t('To explain ({count})', { count: toExplain.length.toLocaleString() })}
          </button>
        )}
      </div>
      <div id={listId}>
        {open === 'movements' && <Movements box={box} editing={editing} />}
        {open === 'balances' && <Balances box={box} editing={editing} />}
        {open === 'ledger' && <LightningLedgerPanel box={box} editing={editing} />}
        {open === 'explain' && (
          <LightningExplainList
            accountId={box.counterpartyId}
            accountName={box.name}
            editing={editing}
            entries={toExplain}
          />
        )}
      </div>
    </li>
  );
}

function Movements({ box, editing }: { box: BlackBox; editing: ProvenanceEditing }) {
  const t = useTranslation();
  const reveal = usePrivate();
  const disabled = !editing.active || editing.busy;
  // What a Lightning history places inside is listed with that history.
  const listed = box.movements.filter((entry) => !entry.lightningEntryIds);
  return (
    <>
      {listed.length ? (
        <ol className="black-box-movements">
          {listed.map((entry) => {
            const assigned =
              !entry.tradeId &&
              !entry.bridgeId &&
              entry.txid &&
              (entry.kind === 'deposit' || entry.kind === 'withdrawal');
            const label = `${movementName(entry, t)} ${dayOf(entry.time, t)}`;
            return (
              <li key={`${entry.id}:${entry.kind}`}>
                <span className="provenance-date">{dayOf(entry.time, t)}</span>
                <span className="black-box-movement-kind">{movementName(entry, t)}</span>
                <Amount value={entry.sats} signed />
                <span className="provenance-actions">
                  {entry.txid && (
                    <button
                      className="icon-button"
                      aria-label={t('Inspect {label}', { label })}
                      title={t('Inspect')}
                      disabled={!editing.active}
                      onClick={() => editing.onOpenRecord([`tx:${entry.txid}`], 'inspect')}
                    >
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  )}
                  {assigned && (
                    <button
                      className="icon-button"
                      aria-label={t('Remove {label} from {name}', {
                        label,
                        name: reveal(box.name),
                      })}
                      title={t('Remove from {name}', { name: reveal(box.name) })}
                      disabled={disabled}
                      onClick={() => {
                        editing.onChange((current) =>
                          unassignOwnAccountTransaction(
                            current,
                            box.counterpartyId,
                            entry.txid!,
                            entry.kind === 'deposit' ? 'sent' : 'received',
                          ),
                        );
                        editing.onNotice(t('Removed from {name}.', { name: box.name }));
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="small muted">{t('Nothing went in or out on chain yet.')}</p>
      )}
      <AssignTransaction box={box} editing={editing} />
    </>
  );
}

/** Assign a wallet transaction as a deposit (a payment into the account, such as a channel
 * open) or a withdrawal (a receipt from it, such as a cooperative close). */
function AssignTransaction({ box, editing }: { box: BlackBox; editing: ProvenanceEditing }) {
  const [direction, setDirection] = useState<'sent' | 'received'>('sent');
  const [txid, setTxid] = useState('');
  const candidates = assignableTransactions(editing, box.counterpartyId, direction);
  const reveal = usePrivate();
  const privacy = usePrivacyMode();
  const t = useTranslation();
  const disabled = !editing.active || editing.busy;
  return (
    <form
      className="black-box-form"
      aria-label={t('Add a deposit or withdrawal to {name}', { name: reveal(box.name) })}
      onSubmit={(event) => {
        event.preventDefault();
        if (!txid) return;
        if (!assignedTransaction(editing.workspace, box.counterpartyId, txid, direction)) {
          editing.onNotice(t('Nothing was added: none of your wallets took part in it.'));
          return;
        }
        editing.onChange((current) =>
          assignOwnAccountTransaction(current, box.counterpartyId, txid, direction),
        );
        editing.onNotice(
          t(direction === 'sent' ? 'Deposit into {name} added.' : 'Withdrawal from {name} added.', {
            name: box.name,
          }),
        );
        setTxid('');
      }}
    >
      <select
        aria-label={t('Direction')}
        value={direction}
        disabled={disabled}
        onChange={(event) => {
          setDirection(event.target.value as 'sent' | 'received');
          setTxid('');
        }}
      >
        <option value="sent">{t('Deposit')}</option>
        <option value="received">{t('Withdrawal')}</option>
      </select>
      <select
        aria-label={t(
          direction === 'sent' ? 'Payment from your wallets' : 'Receipt into your wallets',
        )}
        value={txid}
        disabled={disabled || !candidates.length}
        onChange={(event) => setTxid(event.target.value)}
      >
        <option value="">
          {t(
            candidates.length
              ? direction === 'sent'
                ? 'Choose a payment'
                : 'Choose a receipt'
              : 'No transaction to add',
          )}
        </option>
        {candidates.map((candidate) => (
          <option key={candidate.txid} value={candidate.txid}>
            {`${transactionDate(editing.workspace, candidate.txid)} · ${privacy ? PRIVATE_MASK : candidate.sats === undefined ? t('Amount hidden') : formatBitcoinAmount(candidate.sats)} · ${reveal(candidate.label)}`}
          </option>
        ))}
      </select>
      <button type="submit" disabled={disabled || !txid}>
        {t('Add')}
      </button>
    </form>
  );
}

function Balances({ box, editing }: { box: BlackBox; editing: ProvenanceEditing }) {
  const t = useTranslation();
  const reveal = usePrivate();
  const disabled = !editing.active || editing.busy;
  const [date, setDate] = useState(todayDate);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const errorId = useId();
  return (
    <>
      {box.checks.length > 0 && (
        <ol className="black-box-movements">
          {box.checks.map((result) => (
            <li key={result.check.date} className={result.overdrawnAfter ? 'is-warning' : ''}>
              <span className="provenance-date">{result.check.date}</span>
              <Amount value={result.check.sats} as="strong" />
              <span className="small muted">
                {result.mismatchSats !== undefined ? (
                  <span className="black-box-issue">
                    {t('Differs from the Lightning history by')}{' '}
                    <Amount value={result.mismatchSats} signed />
                  </span>
                ) : result.ledgerCovered ? (
                  t('Matches the Lightning history')
                ) : result.spentInsideSats > 0 ? (
                  <>
                    {t('Spent inside')} <Amount value={result.spentInsideSats} />
                  </>
                ) : result.receivedInsideSats > 0 ? (
                  <>
                    {t('Received inside')} <Amount value={result.receivedInsideSats} />
                  </>
                ) : (
                  t('Matches the chain')
                )}
              </span>
              {result.check.note && (
                <span className="small">
                  <Private>{result.check.note}</Private>
                </span>
              )}
              {result.overdrawnAfter && (
                <span className="black-box-issue small">
                  {t('More left afterwards than this balance and later deposits explain.')}
                </span>
              )}
              <span className="provenance-actions">
                <button
                  className="icon-button"
                  aria-label={t('Remove the balance of {date}', { date: result.check.date })}
                  title={t('Remove')}
                  disabled={disabled}
                  onClick={() => {
                    editing.onChange((current) =>
                      removeBalanceCheck(current, box.counterpartyId, result.check.date),
                    );
                    editing.onNotice(t('Balance removed.'));
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <form
        className="black-box-form"
        aria-label={t('Record a balance of {name}', { name: reveal(box.name) })}
        onSubmit={(event) => {
          event.preventDefault();
          let update;
          try {
            const sats = parseBalance(amount);
            update = (current: Parameters<typeof recordBalanceCheck>[0]) =>
              recordBalanceCheck(current, box.counterpartyId, { date, sats, note });
            update(editing.workspace);
          } catch (cause) {
            setError(t(cause instanceof Error ? cause.message : 'Could not record the balance.'));
            return;
          }
          setError(undefined);
          editing.onChange(update);
          editing.onNotice(t('Balance recorded.'));
          setAmount('');
          setNote('');
        }}
      >
        <input
          type="date"
          aria-label={t('Date')}
          value={date}
          disabled={disabled}
          onChange={(event) => setDate(event.target.value)}
        />
        <input
          aria-label={t('Balance in BTC')}
          placeholder={t('Balance (BTC)')}
          inputMode="decimal"
          value={amount}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        <input
          aria-label={t('Note')}
          placeholder={t('Note')}
          maxLength={200}
          value={note}
          disabled={disabled}
          onChange={(event) => setNote(event.target.value)}
        />
        <button type="submit" disabled={disabled || !amount.trim() || !date}>
          {t('Record balance')}
        </button>
        {error && (
          <p id={errorId} className="black-box-issue small" role="alert">
            {error}
          </p>
        )}
      </form>
    </>
  );
}
