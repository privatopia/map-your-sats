// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// CoinJoin and entity entries (and their filters) are removed with the classification they
// described. The host's provenance legend is shown when its styles are active.
import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { CHANGE_MARKED_COLOR } from '../../../lib/palette';
import { SCRIPT_TYPE_LEGEND } from './scriptStyles';
import type { GraphLegendEntry } from '../../../../explorerContract';

interface GraphLegendProps {
  fingerprintMode: boolean;
  changeOutputs: Set<string>;
  /** GraphStyleProvider.legend, shown while provenance edges are active. */
  provenanceLegend?: readonly GraphLegendEntry[];
}

function LineSwatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width="16" height="6" aria-hidden className="cgx-legend__line">
      <line
        x1="0"
        y1="3"
        x2="16"
        y2="3"
        stroke={color}
        strokeWidth="2"
        strokeDasharray={dash || undefined}
      />
    </svg>
  );
}

export function GraphLegend({
  fingerprintMode,
  changeOutputs,
  provenanceLegend,
}: GraphLegendProps) {
  const { t } = useTranslation();
  const [legendOpen, setLegendOpen] = useState(false);

  return (
    <div className="cgx-legend" data-testid="graph-legend">
      <button
        type="button"
        onClick={() => setLegendOpen(!legendOpen)}
        aria-expanded={legendOpen}
        className="cgx-legend__toggle"
      >
        <span>{t('graphLegend.title', { defaultValue: 'Legend' })}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden
          className={legendOpen ? 'cgx-rotate' : undefined}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {legendOpen && (
        <div className="cgx-legend__body">
          {provenanceLegend && provenanceLegend.length > 0 && (
            <>
              <div className="cgx-legend__heading">
                {t('graphLegend.provenance', { defaultValue: 'Provenance' })}
              </div>
              <ul className="cgx-legend__grid">
                {provenanceLegend.map((entry) => (
                  <li key={entry.label} className="cgx-legend__item">
                    <LineSwatch color={entry.color} dash={entry.dash} />
                    {entry.label}
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="cgx-legend__heading">
            {t('graphLegend.nodes', { defaultValue: 'Nodes' })}
          </div>
          <ul className="cgx-legend__grid">
            <li className="cgx-legend__item">
              <span className="cgx-legend__box" style={{ borderColor: SVG_COLORS.bitcoin }} />
              {t('graphLegend.rootTx', { defaultValue: 'Root tx' })}
            </li>
            <li className="cgx-legend__item">
              <span className="cgx-legend__box" style={{ borderColor: SVG_COLORS.low }} />
              {t('graphLegend.standard', { defaultValue: 'Transaction' })}
            </li>
          </ul>

          <div className="cgx-legend__heading">
            {t('graphLegend.edges', { defaultValue: 'Edges' })}
          </div>
          <ul className="cgx-legend__grid">
            {SCRIPT_TYPE_LEGEND.map((s) => (
              <li key={s.type} className="cgx-legend__item">
                <LineSwatch color={s.color} dash={s.dash} />
                {s.label}
              </li>
            ))}
            <li className="cgx-legend__item">
              <LineSwatch color={SVG_COLORS.critical} />
              {t('graphLegend.consolidation', { defaultValue: 'Consolidation' })}
            </li>
            {changeOutputs.size > 0 && (
              <li className="cgx-legend__item">
                <LineSwatch color={CHANGE_MARKED_COLOR} />
                {t('graphLegend.change', { defaultValue: 'Change' })}
              </li>
            )}
          </ul>

          {fingerprintMode && (
            <>
              <div className="cgx-legend__heading">
                {t('graphLegend.fingerprint', { defaultValue: 'Fingerprint' })}
              </div>
              <ul className="cgx-legend__grid">
                <li className="cgx-legend__item">
                  <span
                    className="cgx-legend__fp"
                    style={{ background: SVG_COLORS.cardBorder, borderRadius: 4 }}
                  />
                  {t('graph.legend.v2Lock0', { defaultValue: 'v2, lock=0' })}
                </li>
                <li className="cgx-legend__item">
                  <span
                    className="cgx-legend__fp"
                    style={{ background: SVG_COLORS.surfaceInset, borderRadius: 4 }}
                  />
                  {t('graph.legend.v2LockNonzero', { defaultValue: 'v2, lock!=0' })}
                </li>
                <li className="cgx-legend__item">
                  <span
                    className="cgx-legend__fp"
                    style={{ background: SVG_COLORS.cardBorder, borderRadius: 0 }}
                  />
                  {t('graph.legend.v1Lock0', { defaultValue: 'v1, lock=0' })}
                </li>
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
