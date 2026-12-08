import { useTranslation } from '../../../../i18n';
import { useMemo, type CSSProperties } from 'react';
import { ChevronRight, GitBranch } from 'lucide-react';
import type { PossibleOwnWalletResult } from '../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import { Amount } from '../../../../Controls/Display/Amount';
import { Private } from '../../../../Controls/Display/Private';
import { usePrivacyMode } from '../../../../privacyMode';
import { ProvenanceMark } from '../../../../Controls/Display/ProvenanceStatusBadge';
import {
  PROVENANCE_GROUP_DESCRIPTIONS,
  PROVENANCE_GROUP_NAMES,
  PROVENANCE_STATUS_GROUPS,
  provenanceGroupCssColor,
  type ProvenanceStatusGroup,
} from '../../../../Controls/Display/provenanceStatus';
import {
  coinTotals,
  sharePercent,
  walletCoinTotals,
  walletNames,
  type ProvenanceEditing,
  type ProvenanceTotals,
} from './provenanceView';

/** Sections the overview's next steps open. */
export type OverviewTarget = 'inflows' | 'outflows' | 'possible' | 'combined';

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

function ClassBar({
  totals,
  valueSats,
  label,
  compact = false,
}: {
  totals: Record<ProvenanceStatusGroup, ProvenanceTotals>;
  valueSats: number;
  label: string;
  compact?: boolean;
}) {
  const parts = PROVENANCE_STATUS_GROUPS.filter((group) => totals[group].valueSats > 0);
  const summary = parts
    .map(
      (group) =>
        `${PROVENANCE_GROUP_NAMES[group]} ${sharePercent(totals[group].valueSats, valueSats)}`,
    )
    .join(', ');
  return (
    <div
      className={`provenance-class-bar${compact ? ' compact' : ''}`}
      role="img"
      aria-label={`${label}: ${summary || 'no coins'}`}
    >
      {parts.map((group) => (
        <span
          key={group}
          className={`provenance-class-segment is-${group}`}
          title={`${PROVENANCE_GROUP_NAMES[group]} ${sharePercent(totals[group].valueSats, valueSats)}`}
          style={
            {
              flexGrow: totals[group].valueSats,
              '--provenance-status-color': provenanceGroupCssColor(group),
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Where the current coins came from, per class and wallet, with what is left to label. */
export function ProvenanceOverview({
  editing,
  possible,
  onOpenCoins,
  onOpenSection,
  onStartInFlow,
}: {
  editing: Pick<ProvenanceEditing, 'workspace' | 'result'>;
  possible: PossibleOwnWalletResult;
  onOpenCoins: (filter: { group?: ProvenanceStatusGroup; walletId?: string }) => void;
  onOpenSection: (section: OverviewTarget) => void;
  /** Opens the oldest transaction of that list in Flow, with its quick labels. */
  onStartInFlow?: (section: 'inflows' | 'outflows') => void;
}) {
  const t = useTranslation();
  const privacy = usePrivacyMode();
  const { workspace, result } = editing;
  const totals = useMemo(() => coinTotals(result.coins), [result.coins]);
  const wallets = useMemo(() => walletCoinTotals(workspace, result.coins), [workspace, result]);
  const valueSats = PROVENANCE_STATUS_GROUPS.reduce(
    (sum, group) => sum + totals[group].valueSats,
    0,
  );
  const unchecked = result.coins.filter((coin) => coin.spendState === 'unknown').length;
  const steps: { target: OverviewTarget; text: string }[] = [];
  if (result.worklists.inflows.length)
    steps.push({
      target: 'inflows',
      text: `Label ${plural(result.worklists.inflows.length, 'incoming payment')}`,
    });
  if (result.worklists.outflows.length)
    steps.push({
      target: 'outflows',
      text: `Name ${plural(result.worklists.outflows.length, 'recipient')}`,
    });
  if (possible.clusters.length)
    steps.push({
      target: 'possible',
      text: `Review ${plural(possible.clusters.length, 'possible own wallet')}`,
    });
  if (result.contaminationEvents.length)
    steps.push({
      target: 'combined',
      text: `Check ${plural(result.contaminationEvents.length, 'transaction')} that combined KYC and noKYC coins`,
    });

  return (
    <section aria-label={t('Overview')} className="provenance-overview">
      {!result.coins.length ? (
        <p className="provenance-empty">{t('No current coins in the loaded wallet history.')}</p>
      ) : (
        <>
          <div className="provenance-overview-total">
            <span className="provenance-field-label">{t('Your coins')}</span>
            <Amount value={valueSats} as="strong" />
            <span className="muted">
              {t('in')} {plural(result.coins.length, 'coin')}
            </span>
          </div>
          <ClassBar totals={totals} valueSats={valueSats} label={t('Your coins by class')} />
          <ul className="provenance-legend" aria-label={t('Coins by class')}>
            {PROVENANCE_STATUS_GROUPS.map((group) => (
              <li key={group}>
                <button
                  className="provenance-legend-item"
                  title={PROVENANCE_GROUP_DESCRIPTIONS[group]}
                  disabled={!totals[group].count}
                  aria-label={`${PROVENANCE_GROUP_NAMES[group]}: ${sharePercent(totals[group].valueSats, valueSats)}, ${plural(totals[group].count, 'coin')}. Show coins`}
                  onClick={() => onOpenCoins({ group })}
                  style={
                    {
                      '--provenance-status-color': provenanceGroupCssColor(group),
                    } as CSSProperties
                  }
                >
                  <span className="provenance-legend-name">
                    <span className="provenance-legend-swatch">
                      <ProvenanceMark status={group} />
                    </span>
                    {PROVENANCE_GROUP_NAMES[group]}
                  </span>
                  <span className="provenance-legend-share">
                    {sharePercent(totals[group].valueSats, valueSats)}
                  </span>
                  <Amount value={totals[group].valueSats} as="small" />
                  <span className="small muted">{plural(totals[group].count, 'coin')}</span>
                </button>
              </li>
            ))}
          </ul>
          {unchecked > 0 && (
            <p className="small muted provenance-overview-note">
              {t('Spend status not checked for')} {plural(unchecked, 'coin')}
              {t('; some may already be spent.')}
            </p>
          )}
          <h2 className="provenance-subheading">{t('By wallet')}</h2>
          <div className="provenance-table-scroll">
            <table className="provenance-wallet-table">
              <thead>
                <tr>
                  <th scope="col">{t('Wallet')}</th>
                  <th scope="col" className="provenance-wallet-bar-cell">
                    <span className="visually-hidden">{t('Share by class')}</span>
                  </th>
                  {PROVENANCE_STATUS_GROUPS.map((group) => (
                    <th key={group} scope="col" title={PROVENANCE_GROUP_DESCRIPTIONS[group]}>
                      <span
                        className="provenance-table-class"
                        style={
                          {
                            '--provenance-status-color': provenanceGroupCssColor(group),
                          } as CSSProperties
                        }
                      >
                        <ProvenanceMark status={group} />
                        {PROVENANCE_GROUP_NAMES[group]}
                      </span>
                    </th>
                  ))}
                  <th scope="col">{t('Total')}</th>
                </tr>
              </thead>
              <tbody>
                {wallets.map((wallet, index) => {
                  const name = walletNames(workspace, [wallet.walletId]);
                  // Privacy mode names the row by position so its controls stay distinguishable.
                  const accessibleName = privacy ? `wallet ${index + 1}` : name;
                  return (
                    <tr key={wallet.walletId}>
                      <th scope="row">
                        {wallet.count ? (
                          <button
                            className="text-button"
                            aria-label={`Show coins in ${accessibleName}`}
                            onClick={() => onOpenCoins({ walletId: wallet.walletId })}
                          >
                            <Private>{name}</Private>
                          </button>
                        ) : (
                          <span>
                            <Private>{name}</Private>
                          </span>
                        )}
                      </th>
                      <td className="provenance-wallet-bar-cell">
                        {wallet.count > 0 && (
                          <ClassBar
                            totals={wallet.totals}
                            valueSats={wallet.valueSats}
                            label={`${accessibleName} by class`}
                            compact
                          />
                        )}
                      </td>
                      {PROVENANCE_STATUS_GROUPS.map((group) => (
                        <td key={group}>
                          {wallet.totals[group].valueSats ? (
                            <Amount value={wallet.totals[group].valueSats} />
                          ) : (
                            <span className="muted" aria-label={t('None')}>
                              –
                            </span>
                          )}
                        </td>
                      ))}
                      <td>
                        {wallet.count ? (
                          <Amount value={wallet.valueSats} as="strong" />
                        ) : (
                          <span className="muted">{t('No current coins')}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h2 className="provenance-subheading">{t('Next steps')}</h2>
      {steps.length ? (
        <ul className="provenance-next" aria-label={t('Next steps')}>
          {steps.map((step) => (
            <li key={step.target} className="provenance-next-item">
              <button className="provenance-next-step" onClick={() => onOpenSection(step.target)}>
                {step.text}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
              {onStartInFlow && (step.target === 'inflows' || step.target === 'outflows') && (
                <button
                  className="provenance-next-flow"
                  onClick={() => onStartInFlow(step.target as 'inflows' | 'outflows')}
                >
                  <GitBranch size={14} aria-hidden="true" /> {t('Start in Flow')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="provenance-empty">{t('Nothing left to label or review.')}</p>
      )}
    </section>
  );
}
