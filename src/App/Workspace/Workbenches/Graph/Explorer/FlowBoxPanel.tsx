import { useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { BRIDGE_PROVIDER_NAMES } from '../../../../../Core/Workspace/Annotations/bridges';
import { BLACK_BOX_KIND_NAMES } from '../../../../../Core/Workspace/Counterparties/ownAccounts';
import type { AccountMovement, BlackBox } from '../../../../../Core/Workspace/Trades/blackBoxes';
import {
  groupedMovements,
  type MovementRow,
} from '../../../../../Core/Workspace/Trades/blackBoxGroups';
import { LIGHTNING_KIND_NAMES } from '../../../../Controls/Display/lightningEntryKind';
import { BlackBoxKindIcon } from '../../../../Controls/Display/blackBoxKind';
import { ProvenanceStatusBadge } from '../../../../Controls/Display/ProvenanceStatusBadge';
import { useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';

/** What a movement of an own account was, in words. */
function movementName(movement: AccountMovement, t: ReturnType<typeof useTranslation>): string {
  const swap = movement.provider && (movement.kind === 'deposit' || movement.kind === 'withdrawal');
  if (swap) {
    const into = movement.kind === 'deposit';
    if (movement.provider === 'peg') return t(into ? 'Peg-in' : 'Peg-out');
    const provider =
      movement.provider === 'other' ? '' : `, ${BRIDGE_PROVIDER_NAMES[movement.provider!]}`;
    return `${t(into ? 'Swap in' : 'Swap out')}${provider}`;
  }
  const names: Record<AccountMovement['kind'], string> = {
    deposit: 'Deposit',
    withdrawal: 'Withdrawal',
    buy: 'Buy',
    sell: 'Sell',
    fee: 'Fee',
    'spent-inside': 'Spent inside',
    'affiliate-credit': 'BTC affiliate credit',
    'rebate-credit': 'BTC rebate',
    'received-inside': 'Received inside',
  };
  return t(names[movement.kind]);
}

/** A row's name: the movement, a Lightning entry by its kind, or a day of Lightning entries. */
function rowName({ movement, count }: MovementRow, t: ReturnType<typeof useTranslation>): string {
  const kind = movement.lightningKind;
  if (count > 1)
    return kind === 'payment'
      ? t('{count} Lightning payments', { count: count.toLocaleString() })
      : kind === 'receipt'
        ? t('{count} Lightning receipts', { count: count.toLocaleString() })
        : t('{count} Lightning entries', { count: count.toLocaleString() });
  if (kind && movement.id.startsWith('lightning')) return t(LIGHTNING_KIND_NAMES[kind]);
  return movementName(movement, t);
}

/** Rows the panel lists at first, newest last; earlier ones on request. */
const SHOWN_ROWS = 100;

const dayOf = (time: number | undefined) =>
  time === undefined ? undefined : new Date(time).toISOString().slice(0, 10);

/**
 * A black box lane's details beside Flow: what moved in and out, what the recorded balances say
 * happened inside, and the way to Provenance's Accounts and swaps, where the account is edited.
 */
export function FlowBoxPanel({
  box,
  formatAmount,
  onClose,
  onOpenProvenance,
  onShowTransaction,
}: {
  box: BlackBox;
  formatAmount: (sats: number) => string;
  onClose: () => void;
  onOpenProvenance: () => void;
  onShowTransaction: (txid: string) => void;
}) {
  const t = useTranslation();
  const mask = usePrivate();
  const name = mask(box.name);
  const signed = (sats: number) => `${sats < 0 ? '−' : '+'}${formatAmount(Math.abs(sats))}`;
  const [shown, setShown] = useState(SHOWN_ROWS);
  // A Lightning history becomes one row per day, so tens of thousands of payments stay a list.
  const all = groupedMovements(box.movements);
  const rows = all.slice(-shown);
  const totals: [string, number][] = [
    ['In', box.inSats],
    ['Out', box.outSats],
    ['Net', box.netSats],
    ...(box.spentInsideSats ? ([['Spent inside', box.spentInsideSats]] as [string, number][]) : []),
    ...(box.receivedInsideSats
      ? ([['Received inside', box.receivedInsideSats]] as [string, number][])
      : []),
  ];
  return (
    <aside
      className="flow-box-panel"
      aria-label={t('Account {name}', { name })}
      data-testid="flow-box-panel"
    >
      <header className="flow-box-panel-header">
        <BlackBoxKindIcon kind={box.kind} size={16} />
        <h3>{name}</h3>
        <button
          type="button"
          className="icon-button"
          aria-label={t('Close account details')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <p className="small muted">
        {t(BLACK_BOX_KIND_NAMES[box.kind])} · {t('coins out are')}{' '}
        <ProvenanceStatusBadge status={box.status} />
      </p>
      <dl className="flow-box-panel-totals">
        {totals.map(([label, sats]) => (
          <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{label === 'Net' ? signed(sats) : formatAmount(sats)}</dd>
          </div>
        ))}
        <div>
          <dt>{t('Balance')}</dt>
          <dd>
            {formatAmount(box.balanceSats)}
            {box.incomplete && <span className="muted"> ({t('incomplete')})</span>}
          </dd>
        </div>
      </dl>
      <h4 className="flow-box-panel-subheading">{t('Movements')}</h4>
      {all.length > rows.length && (
        <button
          type="button"
          className="text-button"
          onClick={() => setShown((current) => current + SHOWN_ROWS)}
        >
          {t('Show earlier ({count})', { count: (all.length - rows.length).toLocaleString() })}
        </button>
      )}
      {rows.length ? (
        <ol className="flow-box-panel-movements">
          {rows.map((row) => {
            const { movement, balanceSats: after } = row;
            return (
              <li key={movement.id}>
                <span className="muted">{dayOf(movement.time) ?? t('Unconfirmed')}</span>
                <span>{rowName(row, t)}</span>
                <strong>{signed(movement.sats)}</strong>
                <span className="muted">→ {formatAmount(after)}</span>
                {movement.txid && (
                  <button
                    type="button"
                    className="text-button"
                    aria-label={t('Show transaction {txid} in Flow', { txid: mask(movement.txid) })}
                    onClick={() => onShowTransaction(movement.txid!)}
                  >
                    <code>{mask(short(movement.txid))}</code>
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="small muted">{t('Nothing moved through this account yet.')}</p>
      )}
      <button type="button" className="text-button" onClick={onOpenProvenance}>
        {t('Open in Provenance')} <ArrowRight size={13} aria-hidden="true" />
      </button>
    </aside>
  );
}
