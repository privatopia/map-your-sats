import { useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import { formatBitcoinAmount } from '../../../../../Core/Formatting';
import {
  isTradeTransferSide,
  lightningEntryKey,
  type LightningTransferBasis,
  type LightningTransferSide,
} from '../../../../../Core/Workspace/Lightning/lightningRecords';
import {
  confirmLightningTransfer,
  enableLightningHashTransfers,
  forgetLightningTransfer,
  lightningTransferSideKey,
  lightningTransferState,
  rejectLightningTransfer,
  type LightningTransferEndpoint,
  type LightningTransferMatch,
  type LightningTransferState,
} from '../../../../../Core/Workspace/Lightning/transfers';
import { withCurrentTaxSources } from '../../../../../Core/Workspace/Trades/currentTaxSources';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { useTranslation } from '../../../../i18n';
import { PRIVATE_MASK, usePrivacyMode, usePrivate } from '../../../../privacyMode';
import { counterpartyName, type ProvenanceEditing } from './provenanceView';

/**
 * "Transfers between your accounts" (plan section 5): Lightning payments from one own account to
 * another, found by the same payment hash (in force at once, can be rejected), by the same
 * amount within minutes (one click), competing fits (pick one), and pairs the user makes by
 * hand. Rejected ones can be undone. Every button is one undoable edit.
 */

const SHOWN = 10;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const minuteOf = (time: number) => new Date(time).toISOString().slice(0, 16).replace('T', ' ');

export function useLightningTransfers(workspace: Workspace): LightningTransferState | undefined {
  const { lightning, trades } = workspace;
  return useMemo(
    () =>
      lightning?.ledgers.length
        ? lightningTransferState({ lightning, ...(trades && { trades }) })
        : undefined,
    [lightning, trades],
  );
}

type Translate = ReturnType<typeof useTranslation>;

const BASIS_NAMES: Record<LightningTransferBasis, string> = {
  'payment-hash': 'same payment hash',
  'amount-time': 'same amount within 10 minutes',
  manual: 'paired by hand',
};

/** The account a side belongs to, or what it is when on no account. */
function sideName(workspace: Workspace, endpoint: LightningTransferEndpoint, t: Translate): string {
  if (endpoint.counterpartyId) return counterpartyName(workspace, endpoint.counterpartyId);
  return endpoint.trade?.kind === 'deposit' ? t('Exchange deposit') : t('Exchange withdrawal');
}

function TransferRow({
  editing,
  match,
  children,
}: {
  editing: ProvenanceEditing;
  match: LightningTransferMatch;
  children?: ReactNode;
}) {
  const t = useTranslation();
  const { workspace } = editing;
  const from = sideName(workspace, match.from, t);
  const to = sideName(workspace, match.to, t);
  return (
    <li data-testid="lightning-transfer-row" data-basis={match.basis}>
      <span className="provenance-date">{dayOf(match.from.time)}</span>
      <span className="lightning-transfer-sides">
        <Private>{from}</Private> <ArrowRight size={12} aria-label={t('to')} />{' '}
        <Private>{to}</Private>
      </span>
      <Amount value={match.from.sats} />
      <span className="small muted">{t(BASIS_NAMES[match.basis])}</span>
      {match.to.sats !== match.from.sats && (
        <span className="small muted">
          {t('received')} <Amount value={match.to.sats} />
        </span>
      )}
      <span className="provenance-actions">{children}</span>
    </li>
  );
}

/** Label of a transfer for its buttons. */
const transferLabel = (
  workspace: Workspace,
  match: LightningTransferMatch,
  t: Translate,
  reveal: (text: string) => string,
) =>
  `${reveal(sideName(workspace, match.from, t))} → ${reveal(sideName(workspace, match.to, t))} ${dayOf(match.from.time)}`;

export function LightningTransferReview({
  editing,
  state,
}: {
  editing: ProvenanceEditing;
  state: LightningTransferState;
}) {
  const t = useTranslation();
  const reveal = usePrivate();
  const privacy = usePrivacyMode();
  const headingId = useId();
  const [more, setMore] = useState(false);
  const { workspace } = editing;
  const disabled = !editing.active || editing.busy;
  const accounts = new Set(
    (workspace.lightning?.ledgers ?? []).map((ledger) => ledger.counterpartyId),
  );
  const preview = useMemo(() => {
    if (!state.pending.length) return [];
    const after = withCurrentTaxSources(enableLightningHashTransfers(workspace));
    const remaining = new Set(
      after.trades?.entries.filter((trade) => trade.source).map((trade) => trade.id),
    );
    return (
      workspace.trades?.entries.filter((trade) => trade.source && !remaining.has(trade.id)) ?? []
    );
  }, [workspace, state.pending]);
  const any =
    state.pending.length +
    state.confirmed.length +
    state.likely.length +
    state.ambiguous.length +
    state.rejected.length;
  if (!any && accounts.size < 2) return null;
  const run = (decide: (current: Workspace) => Workspace, notice: string) => {
    try {
      decide(workspace);
    } catch (cause) {
      editing.onNotice(t(cause instanceof Error ? cause.message : 'Could not save the transfer.'));
      return;
    }
    editing.onChange(decide);
    editing.onNotice(notice);
  };
  const confirm = (match: LightningTransferMatch, basis: 'amount-time' | 'manual') =>
    run(
      (current) => confirmLightningTransfer(current, match.from.side, match.to.side, basis),
      t('Transfer between your accounts confirmed.'),
    );
  const reject = (match: LightningTransferMatch) =>
    run(
      (current) => rejectLightningTransfer(current, match.from.side, match.to.side, match.basis),
      t('Marked as not a transfer between your accounts.'),
    );
  const forget = (match: LightningTransferMatch) =>
    run((current) => forgetLightningTransfer(current, match.transferId!), t('Decision undone.'));
  const confirmed = more ? state.confirmed : state.confirmed.slice(-SHOWN).reverse();
  // Competing fits grouped by the side they share
  const groups = new Map<string, LightningTransferMatch[]>();
  for (const match of state.ambiguous) {
    const key = lightningTransferSideKey(match.from.side);
    groups.set(key, [...(groups.get(key) ?? []), match]);
  }
  return (
    <section className="lightning-transfers" aria-labelledby={headingId}>
      <h3 id={headingId} className="small">
        {t('Transfers between your accounts')}
      </h3>
      {state.pending.length > 0 && (
        <>
          <h4 className="small">{t('Review transfers from earlier imports')}</h4>
          <ul className="black-box-movements" aria-label={t('Proposed transfers')}>
            {state.pending.map((match) => (
              <TransferRow key={match.key} editing={editing} match={match}>
                <button
                  disabled={disabled}
                  aria-label={t('Not mine: {label}', {
                    label: transferLabel(workspace, match, t, reveal),
                  })}
                  onClick={() => reject(match)}
                >
                  {t('Not mine')}
                </button>
              </TransferRow>
            ))}
          </ul>
          <p className="small">
            {t('These transfers carry the origin of your bitcoin between accounts.')}
          </p>
          {preview.length ? (
            <ul>
              {preview.map((trade) => (
                <li key={trade.id}>
                  {trade.kind === 'buy'
                    ? t('Purchase removed from FIFO')
                    : t('Sale removed from FIFO')}{' '}
                  {trade.sats !== undefined && <Amount value={trade.sats} />}
                </li>
              ))}
            </ul>
          ) : (
            <p className="small">{t('No change to the purchases or sales counted for tax.')}</p>
          )}
          <button
            disabled={disabled}
            onClick={() => run(enableLightningHashTransfers, t('Automatic transfers enabled.'))}
          >
            {t('Apply transfers and enable automatic matching')}
          </button>
        </>
      )}
      {state.likely.length > 0 && (
        <>
          <h4 className="small">
            {t('Likely transfers ({count})', { count: state.likely.length.toLocaleString() })}
          </h4>
          <ul className="black-box-movements" aria-label={t('Likely transfers')}>
            {state.likely.map((match) => {
              const label = transferLabel(workspace, match, t, reveal);
              return (
                <TransferRow key={match.key} editing={editing} match={match}>
                  <button
                    disabled={disabled}
                    aria-label={t('Confirm transfer {label}', { label })}
                    onClick={() => confirm(match, 'amount-time')}
                  >
                    <Check size={13} aria-hidden="true" /> {t('Confirm')}
                  </button>
                  <button
                    className="text-button"
                    disabled={disabled}
                    aria-label={t('Not mine: {label}', { label })}
                    onClick={() => reject(match)}
                  >
                    <X size={13} aria-hidden="true" /> {t('Not mine')}
                  </button>
                </TransferRow>
              );
            })}
          </ul>
        </>
      )}
      {groups.size > 0 && (
        <>
          <h4 className="small">{t('Several possible transfers: pick the right one')}</h4>
          {[...groups.values()].map((group) => (
            <ul
              key={lightningTransferSideKey(group[0].from.side)}
              className="black-box-movements"
              aria-label={t('Possible transfers of {amount} on {date}', {
                amount: privacy ? PRIVATE_MASK : formatBitcoinAmount(group[0].from.sats),
                date: dayOf(group[0].from.time),
              })}
            >
              {group.map((match) => {
                const label = transferLabel(workspace, match, t, reveal);
                return (
                  <TransferRow key={match.key} editing={editing} match={match}>
                    <button
                      disabled={disabled}
                      aria-label={t('This one: {label}', { label })}
                      onClick={() =>
                        confirm(match, match.basis === 'amount-time' ? 'amount-time' : 'manual')
                      }
                    >
                      <Check size={13} aria-hidden="true" /> {t('This one')}
                    </button>
                  </TransferRow>
                );
              })}
            </ul>
          ))}
        </>
      )}
      {state.confirmed.length > 0 && (
        <>
          <h4 className="small">
            {t('Confirmed transfers ({count})', {
              count: state.confirmed.length.toLocaleString(),
            })}
          </h4>
          <ul className="black-box-movements" aria-label={t('Confirmed transfers')}>
            {confirmed.map((match) => {
              const label = transferLabel(workspace, match, t, reveal);
              return (
                <TransferRow key={match.key} editing={editing} match={match}>
                  <button
                    className="text-button"
                    disabled={disabled}
                    aria-label={t('Not mine: {label}', { label })}
                    onClick={() => reject(match)}
                  >
                    <X size={13} aria-hidden="true" /> {t('Not mine')}
                  </button>
                </TransferRow>
              );
            })}
          </ul>
          {state.confirmed.length > SHOWN && (
            <button className="provenance-more" onClick={() => setMore(!more)}>
              {more
                ? t('Show fewer')
                : t('Show all ({count})', { count: state.confirmed.length.toLocaleString() })}
            </button>
          )}
        </>
      )}
      {state.rejected.length > 0 && (
        <>
          <h4 className="small">
            {t('Not transfers ({count})', { count: state.rejected.length.toLocaleString() })}
          </h4>
          <ul className="black-box-movements" aria-label={t('Not transfers')}>
            {state.rejected.map((match) => {
              const label = transferLabel(workspace, match, t, reveal);
              return (
                <TransferRow key={match.key} editing={editing} match={match}>
                  <button
                    className="text-button"
                    disabled={disabled || !match.transferId}
                    aria-label={t('Undo for {label}', { label })}
                    onClick={() => forget(match)}
                  >
                    <RotateCcw size={13} aria-hidden="true" /> {t('Undo')}
                  </button>
                </TransferRow>
              );
            })}
          </ul>
        </>
      )}
      {accounts.size >= 2 && (
        <ManualPair
          editing={editing}
          state={state}
          onConfirm={(match) => confirm(match, 'manual')}
        />
      )}
    </section>
  );
}

interface PairSide {
  key: string;
  side: LightningTransferSide;
  accountId: string;
  time: number;
  sats: number;
}

/** Ledger payments and receipts not in a transfer in force, newest first. */
export function pairableSides(
  workspace: Pick<Workspace, 'lightning'>,
  state: LightningTransferState,
): { payments: PairSide[]; receipts: PairSide[] } {
  const busy = new Set(
    state.confirmed
      .flatMap((match) => [match.from.side, match.to.side])
      .map(lightningTransferSideKey),
  );
  const payments: PairSide[] = [];
  const receipts: PairSide[] = [];
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries) {
      if ((entry.kind !== 'payment' && entry.kind !== 'receipt') || !entry.msat) continue;
      const time = Date.parse(entry.time);
      if (!Number.isFinite(time)) continue;
      const side = { counterpartyId: ledger.counterpartyId, entryId: entry.id };
      if (busy.has(lightningTransferSideKey(side))) continue;
      (entry.msat < 0 ? payments : receipts).push({
        key: lightningEntryKey(side),
        side,
        accountId: ledger.counterpartyId,
        time,
        sats: Math.round(Math.abs(entry.msat) / 1000),
      });
    }
  const newest = (a: PairSide, b: PairSide) => b.time - a.time || a.key.localeCompare(b.key);
  return { payments: payments.sort(newest), receipts: receipts.sort(newest) };
}

/** Receipts on other accounts closest to a payment: by amount, then by time. */
export function closestReceipts(payment: PairSide, receipts: readonly PairSide[], limit = 50) {
  return receipts
    .filter((receipt) => receipt.accountId !== payment.accountId)
    .map((receipt) => ({
      receipt,
      score: [Math.abs(receipt.sats - payment.sats), Math.abs(receipt.time - payment.time)],
    }))
    .sort((a, b) => a.score[0] - b.score[0] || a.score[1] - b.score[1])
    .slice(0, limit)
    .map(({ receipt }) => receipt);
}

const MAX_PAYMENTS = 200;

/** Pick a payment and the receipt it became on another own account. */
function ManualPair({
  editing,
  state,
  onConfirm,
}: {
  editing: ProvenanceEditing;
  state: LightningTransferState;
  onConfirm: (match: LightningTransferMatch) => void;
}) {
  const t = useTranslation();
  const privacy = usePrivacyMode();
  const reveal = usePrivate();
  const [open, setOpen] = useState(false);
  const [paymentKey, setPaymentKey] = useState('');
  const [receiptKey, setReceiptKey] = useState('');
  const { workspace } = editing;
  const sides = useMemo(
    () => (open ? pairableSides(workspace, state) : { payments: [], receipts: [] }),
    [open, workspace, state],
  );
  const payment = sides.payments.find((side) => side.key === paymentKey);
  const receipts = payment ? closestReceipts(payment, sides.receipts) : [];
  const receipt = receipts.find((side) => side.key === receiptKey);
  const disabled = !editing.active || editing.busy;
  const text = (side: PairSide) =>
    `${minuteOf(side.time)} · ${privacy ? PRIVATE_MASK : formatBitcoinAmount(side.sats)} · ${reveal(counterpartyName(workspace, side.accountId))}`;
  if (!open)
    return (
      <button className="text-button" disabled={disabled} onClick={() => setOpen(true)}>
        {t('Pair a payment with a receipt by hand…')}
      </button>
    );
  const endpoint = (side: PairSide): LightningTransferEndpoint => ({
    side: side.side,
    counterpartyId: side.accountId,
    time: side.time,
    sats: side.sats,
  });
  return (
    <form
      className="black-box-form lightning-transfer-pair"
      aria-label={t('Pair a payment with a receipt')}
      onSubmit={(event) => {
        event.preventDefault();
        if (!payment || !receipt || isTradeTransferSide(payment.side)) return;
        onConfirm({
          key: `${payment.key}>${receipt.key}`,
          from: endpoint(payment),
          to: endpoint(receipt),
          basis: 'manual',
        });
        setPaymentKey('');
        setReceiptKey('');
        setOpen(false);
      }}
    >
      <select
        aria-label={t('Payment')}
        value={paymentKey}
        disabled={disabled}
        onChange={(event) => {
          setPaymentKey(event.target.value);
          setReceiptKey('');
        }}
      >
        <option value="">{t('Choose a payment')}</option>
        {sides.payments.slice(0, MAX_PAYMENTS).map((side) => (
          <option key={side.key} value={side.key}>
            {text(side)}
          </option>
        ))}
      </select>
      <select
        aria-label={t('Receipt on another account')}
        value={receiptKey}
        disabled={disabled || !payment}
        onChange={(event) => setReceiptKey(event.target.value)}
      >
        <option value="">{t('Choose a receipt')}</option>
        {receipts.map((side) => (
          <option key={side.key} value={side.key}>
            {text(side)}
          </option>
        ))}
      </select>
      <button type="submit" className="primary" disabled={disabled || !payment || !receipt}>
        {t('Confirm transfer')}
      </button>
      <button type="button" className="text-button" onClick={() => setOpen(false)}>
        {t('Cancel')}
      </button>
    </form>
  );
}
