import { useId, useMemo, useState, useSyncExternalStore } from 'react';
import { PanelRightClose, PanelRightOpen, ChevronRight } from 'lucide-react';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import { venueAccountSummaries } from '../../../../Core/Workspace/Trades/venueAccounts';
import { buildTradeLedger } from '../../../../Core/Workspace/Trades/ledger';
import { useWorkspaceProvenance } from '../../useWorkspaceProvenance';
import {
  holdingsByLocation,
  type HoldingLocation,
} from '../../../../Core/Workspace/Trades/holdingsByLocation';
import { liquidWalletBalances } from '../../../../Core/Workspace/Wallets/liquidBalances';
import { useLocale, useTranslation } from '../../../i18n';
import { usePrivacyMode } from '../../../privacyMode';
import { LiquidBalanceTable } from '../../Wallets/LiquidBalanceTable';
import { displayDay } from './tradesView';
import { useTradesFormat } from './useTradesFormat';
import './holdings-view.css';
import { hasBitcoinWallets } from '../../../../Core/Workspace/Wallets/walletViews';

type SelectLocation = (location: Pick<HoldingLocation, 'id' | 'kind'>) => void;
const desktopQuery = '(min-width: 68rem)';

function subscribeWidth(onChange: () => void) {
  const media = window.matchMedia?.(desktopQuery);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

function isDesktop() {
  return window.matchMedia?.(desktopQuery).matches ?? false;
}

function Balances({ rows, onSelect }: { rows: HoldingLocation[]; onSelect: SelectLocation }) {
  const t = useTranslation();
  const locale = useLocale();
  // Names and balances are masked while privacy mode is on.
  const { btc, privateText } = useTradesFormat();
  return (
    <ul className="holdings-balances">
      {rows.map((row) => {
        const name =
          privateText(row.name) ||
          t(row.kind === 'wallet' ? 'Confirmed wallet' : 'Unnamed account');
        return (
          <li key={row.id}>
            <button
              className="holding-balance"
              type="button"
              title={t('Transactions for {location}', { location: name })}
              onClick={() => onSelect({ id: row.id, kind: row.kind })}
            >
              <span>
                <strong>{name}</strong>
                {row.asOf && (
                  <small>
                    {t(
                      row.kind === 'venue'
                        ? 'Last account activity: {date}'
                        : 'Oldest address check: {date}',
                      {
                        date: displayDay(row.asOf, locale),
                      },
                    )}
                  </small>
                )}
                {row.shared && <small>{t('Shares addresses with another wallet')}</small>}
              </span>
              <span className="holdings-amount">
                <strong>
                  {row.sats === undefined ? t('Balance unknown') : btc(row.sats, locale) + ' BTC'}
                </strong>
                {row.status === 'partial' && (
                  <small>
                    {t(
                      row.kind === 'venue'
                        ? 'Account records incomplete'
                        : 'Wallet check incomplete',
                    )}
                  </small>
                )}
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function HoldingBalances({
  workspace,
  onSelect,
}: {
  workspace: Workspace;
  onSelect: SelectLocation;
}) {
  const t = useTranslation();
  const provenance = useWorkspaceProvenance(workspace, hasBitcoinWallets(workspace.wallets));
  const rows = useMemo(() => {
    const { rows } = buildTradeLedger(workspace, provenance);
    return holdingsByLocation(workspace, venueAccountSummaries(workspace, rows, provenance));
  }, [workspace, provenance]);
  const venues = rows.filter((row) => row.kind === 'venue');
  const wallets = rows.filter((row) => row.kind === 'wallet');
  const positive = wallets.filter((row) => (row.sats ?? 0) > 0);
  const unresolved = wallets.filter((row) => (row.sats ?? 0) <= 0 && row.status !== 'recorded');
  const empty = wallets.filter((row) => row.sats === 0 && row.status === 'recorded');
  return (
    <>
      <section aria-label={t('Exchange balances')}>
        <h2>{t('Exchange balances')}</h2>
        {venues.length ? (
          <>
            <p>{t('BTC balances from the account activity saved in this workspace.')}</p>
            <Balances rows={venues} onSelect={onSelect} />
          </>
        ) : (
          <p>{t('Add an exchange account in Trades to see its BTC balance.')}</p>
        )}
      </section>
      <section aria-label={t('Wallets')}>
        <h2>{t('Wallets')}</h2>
        {wallets.length ? (
          <>
            {positive.length ? (
              <>
                <p>
                  {t(
                    'BTC balances from saved wallet checks. Refresh in Wallet for a newer reading.',
                  )}
                </p>
                <Balances rows={positive} onSelect={onSelect} />
              </>
            ) : (
              <p>{t('No positive wallet balance in the saved checks.')}</p>
            )}
            {empty.length > 0 && (
              <details>
                <summary>
                  {t('Wallets with a zero balance ({count})', { count: empty.length })}
                </summary>
                <Balances rows={empty} onSelect={onSelect} />
              </details>
            )}
            {unresolved.length > 0 && (
              <details>
                <summary>
                  {t('Wallet balances to check ({count})', { count: unresolved.length })}
                </summary>
                <Balances rows={unresolved} onSelect={onSelect} />
              </details>
            )}
          </>
        ) : (
          <p>
            {t(
              workspace.wallets.liquid?.length
                ? 'Add a Bitcoin watch-only wallet in Wallet and refresh it to see its BTC balance here.'
                : 'Add a watch-only wallet in Wallet and refresh it to see its balance here.',
            )}
          </p>
        )}
      </section>
      <LiquidHoldings workspace={workspace} />
    </>
  );
}

/** Each scanned Liquid wallet's balance per asset, as Wallet shows it. */
function LiquidHoldings({ workspace }: { workspace: Workspace }) {
  const t = useTranslation();
  const hidden = usePrivacyMode();
  const wallets = workspace.wallets.liquid;
  const chain = workspace.chainData.liquid;
  const balances = useMemo(() => liquidWalletBalances(wallets, chain), [wallets, chain]);
  if (!wallets?.length) return null;
  return (
    <section aria-label={t('Liquid wallets')} className="holdings-liquid">
      <h2>{t('Liquid wallets')}</h2>
      <ul className="holdings-balances">
        {wallets.map((wallet, index) => {
          const name = hidden ? t('Liquid wallet {number}', { number: index + 1 }) : wallet.name;
          return (
            <li key={wallet.id}>
              <strong>{name}</strong>
              {wallet.scannedAt ? (
                <LiquidBalanceTable balance={balances[index]} name={name} />
              ) : (
                <small>{t('Not scanned')}</small>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function HoldingsView({
  workspace,
  onLocationSelected,
}: {
  workspace: Workspace;
  onLocationSelected: SelectLocation;
}) {
  const t = useTranslation();
  const desktop = useSyncExternalStore(subscribeWidth, isDesktop, () => false);
  const [preference, setPreference] = useState<boolean>();
  const expanded = preference ?? desktop;
  const balancesId = useId();
  const ToggleIcon = expanded ? PanelRightClose : PanelRightOpen;
  return (
    <aside className="workspace-holdings" aria-label={t('Holdings')} data-expanded={expanded}>
      <button
        type="button"
        className="holdings-toggle"
        aria-label={t('Holdings')}
        title={t('Holdings')}
        aria-expanded={expanded}
        aria-controls={balancesId}
        onClick={() => setPreference(!expanded)}
      >
        <ToggleIcon size={17} aria-hidden="true" />
        <span>{t('Holdings')}</span>
      </button>
      <div id={balancesId} className="holdings-content" hidden={!expanded}>
        {expanded && (
          <HoldingBalances
            workspace={workspace}
            onSelect={(location) => {
              onLocationSelected(location);
              if (!desktop) setPreference(false);
            }}
          />
        )}
      </div>
    </aside>
  );
}
