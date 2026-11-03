import { ArrowRight, X } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { BRIDGE_PROVIDER_NAMES } from '../../../../../Core/Workspace/Annotations/bridges';
import { BLACK_BOX_KIND_NAMES } from '../../../../../Core/Workspace/Counterparties/ownAccounts';
import type { AccountMovement, BlackBox } from '../../../../../Core/Workspace/Trades/blackBoxes';
import { BlackBoxKindIcon } from '../../../../Controls/Display/blackBoxKind';
import { ProvenanceStatusBadge } from '../../../../Controls/Display/ProvenanceStatusBadge';

/** What a movement of an own account was, in words. */
function movementName(movement: AccountMovement): string {
  const swap = movement.provider && (movement.kind === 'deposit' || movement.kind === 'withdrawal');
  if (swap) {
    const into = movement.kind === 'deposit';
    if (movement.provider === 'peg') return into ? 'Peg-in' : 'Peg-out';
    const provider =
      movement.provider === 'other' ? '' : `, ${BRIDGE_PROVIDER_NAMES[movement.provider!]}`;
    return `${into ? 'Swap in' : 'Swap out'}${provider}`;
  }
  const names: Record<AccountMovement['kind'], string> = {
    deposit: 'Deposit',
    withdrawal: 'Withdrawal',
    buy: 'Buy',
    sell: 'Sell',
    fee: 'Fee',
    'spent-inside': 'Spent inside',
    'received-inside': 'Received inside',
  };
  return names[movement.kind];
}

/** Each movement with the balance right after it. */
function withBalances(movements: readonly AccountMovement[]) {
  const rows: { movement: AccountMovement; balance: number }[] = [];
  let balance = 0;
  for (const movement of movements) {
    balance += movement.sats;
    rows.push({ movement, balance });
  }
  return rows;
}

const dayOf = (time: number | undefined) =>
  time === undefined ? 'Unconfirmed' : new Date(time).toISOString().slice(0, 10);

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
  const signed = (sats: number) => `${sats < 0 ? '−' : '+'}${formatAmount(Math.abs(sats))}`;
  const rows = withBalances(box.movements);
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
      aria-label={`Account ${box.name}`}
      data-testid="flow-box-panel"
    >
      <header className="flow-box-panel-header">
        <BlackBoxKindIcon kind={box.kind} size={16} />
        <h3>{box.name}</h3>
        <button
          type="button"
          className="icon-button"
          aria-label="Close account details"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <p className="small muted">
        {BLACK_BOX_KIND_NAMES[box.kind]} · coins out are{' '}
        <ProvenanceStatusBadge status={box.status} />
      </p>
      <dl className="flow-box-panel-totals">
        {totals.map(([label, sats]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{label === 'Net' ? signed(sats) : formatAmount(sats)}</dd>
          </div>
        ))}
        <div>
          <dt>Balance</dt>
          <dd>
            {formatAmount(box.balanceSats)}
            {box.incomplete && <span className="muted"> (incomplete)</span>}
          </dd>
        </div>
      </dl>
      <h4 className="flow-box-panel-subheading">Movements</h4>
      {rows.length ? (
        <ol className="flow-box-panel-movements">
          {rows.map(({ movement, balance: after }) => (
            <li key={movement.id}>
              <span className="muted">{dayOf(movement.time)}</span>
              <span>{movementName(movement)}</span>
              <strong>{signed(movement.sats)}</strong>
              <span className="muted">→ {formatAmount(after)}</span>
              {movement.txid && (
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Show transaction ${movement.txid} in Flow`}
                  onClick={() => onShowTransaction(movement.txid!)}
                >
                  <code>{short(movement.txid)}</code>
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">Nothing moved through this account yet.</p>
      )}
      <button type="button" className="text-button" onClick={onOpenProvenance}>
        Open in Provenance <ArrowRight size={13} aria-hidden="true" />
      </button>
    </aside>
  );
}
