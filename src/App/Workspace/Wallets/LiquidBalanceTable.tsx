import { short } from '../../../Core/Formatting';
import type {
  LiquidAssetBalance,
  LiquidWalletBalance,
} from '../../../Core/Workspace/Wallets/liquidBalances';
import { Private } from '../../Controls/Display/Private';
import { useLocale, useTranslation } from '../../i18n';
import { formatAssetAmount, formatLiquidAmount } from './liquidFormat';

/**
 * A Liquid wallet's balance per asset, with what keeps it from being complete. Unknown outputs
 * and transactions that are not loaded are counted, never shown as zero.
 */
export function LiquidBalanceTable({
  balance,
  name,
}: {
  balance: LiquidWalletBalance;
  name: string;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const unknown = [
    balance.unknownOutputs > 0 &&
      t(
        balance.unknownOutputs === 1
          ? '{count} output could not be unblinded'
          : '{count} outputs could not be unblinded',
        { count: balance.unknownOutputs },
      ),
    balance.missingTransactions > 0 &&
      t(
        balance.missingTransactions === 1
          ? '{count} transaction not loaded'
          : '{count} transactions not loaded',
        { count: balance.missingTransactions },
      ),
  ].filter(Boolean);
  return (
    <div className="liquid-wallet-balances">
      {balance.assets.length ? (
        <table className="liquid-balance-table">
          <caption className="visually-hidden">{t('Balances of {name}', { name })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('Asset')}</th>
              <th scope="col" className="numeric">
                {t('Confirmed')}
              </th>
              <th scope="col" className="numeric">
                {t('Unconfirmed')}
              </th>
            </tr>
          </thead>
          <tbody>
            {balance.assets.map((asset) => (
              <AssetRow key={asset.asset} asset={asset} locale={locale} />
            ))}
          </tbody>
        </table>
      ) : (
        balance.complete && <small className="muted">{t('No coins')}</small>
      )}
      {unknown.length > 0 && <small className="muted">{unknown.join(' · ')}</small>}
    </div>
  );
}

function AssetRow({ asset, locale }: { asset: LiquidAssetBalance; locale: string }) {
  const t = useTranslation();
  const amount = (value: bigint) =>
    asset.known
      ? formatAssetAmount(value, asset.known, locale)
      : formatLiquidAmount(value, 0, locale, 0);
  return (
    <tr>
      <th scope="row">
        {asset.known ? (
          asset.known.ticker
        ) : (
          <span title={asset.asset}>
            {t('Other asset')} <code>{short(asset.asset)}</code>
          </span>
        )}
      </th>
      <td className="numeric">
        <Private>{amount(asset.confirmed)}</Private>
      </td>
      <td className="numeric">
        {asset.unconfirmed ? <Private>{amount(asset.unconfirmed)}</Private> : '–'}
      </td>
    </tr>
  );
}
