import { ArrowRight, X } from 'lucide-react';
import { short } from '../../../../../Core/Formatting';
import { classifyLiquidAsset } from '../../../../../Core/Liquid/assets';
import type { LiquidNetwork } from '../../../../../Core/Liquid/network';
import { BlackBoxKindIcon } from '../../../../Controls/Display/blackBoxKind';
import { useLocale, useTranslation } from '../../../../i18n';
import { usePrivate } from '../../../../privacyMode';
import { LiquidBalanceTable } from '../../../Wallets/LiquidBalanceTable';
import { formatLiquidAmount } from '../../../Wallets/liquidFormat';
import type { LiquidLane } from './adapter/liquidLanes';

const dayOf = (time: number | undefined) =>
  time === undefined ? undefined : new Date(time).toISOString().slice(0, 10);

/**
 * A Liquid wallet lane's details beside Flow: its balance per asset and what moved, with the
 * Bitcoin transaction a confirmed peg or swap link joins a movement to.
 */
export function FlowLiquidPanel({
  lane,
  network,
  formatAmount,
  onClose,
  onOpenWallet,
  onShowTransaction,
}: {
  lane: LiquidLane;
  network: LiquidNetwork;
  /** Formats L-BTC sats as Flow does, masked in privacy mode. */
  formatAmount: (sats: number) => string;
  onClose: () => void;
  onOpenWallet: () => void;
  onShowTransaction: (txid: string) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const mask = usePrivate();
  const name = mask(lane.name);
  const asset = (id: string, amount: bigint) => {
    const known = classifyLiquidAsset(network, id);
    // No BigInt literal here: the React Compiler turns `0n` in a component into `undefined`,
    // which made every outgoing amount read "+−". A bigint compares with the number 0 alike.
    const negative = amount < 0;
    const sign = negative ? '−' : '+';
    const absolute = negative ? -amount : amount;
    return known.kind === 'known'
      ? `${sign}${formatLiquidAmount(absolute, known.asset.precision, locale)} ${known.asset.ticker}`
      : `${sign}${formatLiquidAmount(absolute, 0, locale, 0)} ${t('of another asset')}`;
  };
  return (
    <aside
      className="flow-box-panel"
      aria-label={t('Liquid wallet {name}', { name })}
      data-testid="flow-liquid-panel"
    >
      <header className="flow-box-panel-header">
        <BlackBoxKindIcon kind="liquid" size={16} />
        <h3>{name}</h3>
        <button
          type="button"
          className="icon-button"
          aria-label={t('Close Liquid wallet details')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <LiquidBalanceTable balance={lane.balance} name={name} />
      <h4 className="flow-box-panel-subheading">{t('Movements')}</h4>
      {lane.movements.length ? (
        <ol className="flow-box-panel-movements">
          {lane.movements.map((movement) => (
            <li key={movement.txid}>
              <span className="muted">{dayOf(movement.time) ?? t('Unconfirmed')}</span>
              <strong>
                {movement.lbtcSats === undefined
                  ? t('Amount unknown')
                  : movement.lbtcSats
                    ? `${movement.lbtcSats < 0 ? '−' : '+'}${formatAmount(Math.abs(movement.lbtcSats))}`
                    : ''}
              </strong>
              {movement.assets.length > 0 && (
                <span>
                  {mask(
                    movement.assets.map((entry) => asset(entry.asset, entry.amount)).join(', '),
                  )}
                </span>
              )}
              <code className="muted" title={mask(movement.txid)}>
                {mask(short(movement.txid))}
              </code>
              {movement.bitcoinTxid && (
                <button
                  type="button"
                  className="text-button"
                  aria-label={t('Show linked Bitcoin transaction {txid} in Flow', {
                    txid: mask(movement.bitcoinTxid),
                  })}
                  onClick={() => onShowTransaction(movement.bitcoinTxid!)}
                >
                  <code>{mask(short(movement.bitcoinTxid))}</code>
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">{t('Nothing moved in this wallet yet.')}</p>
      )}
      <button type="button" className="text-button" onClick={onOpenWallet}>
        {t('Open in Wallet')} <ArrowRight size={13} aria-hidden="true" />
      </button>
    </aside>
  );
}
