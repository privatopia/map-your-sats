// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// CoinJoin and entity entries (and their filters) are removed with the classification they
// described. The host's provenance legend replaces the node and edge sections while its styles
// are active. The host chooses whether the legend starts open.
import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { changeMarkedColor } from '../../../lib/palette';
import { SCRIPT_TYPE_LEGEND } from './scriptStyles';
import type { GraphLegendEntry } from '../../../../explorerContract';

interface GraphLegendProps {
  fingerprintMode: boolean;
  changeOutputs: Set<string>;
  /** GraphStyleProvider.legend, shown while provenance edges are active. */
  provenanceLegend?: readonly GraphLegendEntry[];
  /** Whether the legend starts open. */
  defaultOpen?: boolean;
  /** Called when the user opens or closes the legend. */
  onOpenChange?: (open: boolean) => void;
}

function LineSwatch({ color, dash, width = 2 }: { color: string; dash?: string; width?: number }) {
  return (
    <svg width="18" height="8" aria-hidden className="cgx-legend__line">
      <line
        x1="0"
        y1="4"
        x2="18"
        y2="4"
        stroke={color}
        strokeWidth={width}
        strokeDasharray={dash || undefined}
      />
    </svg>
  );
}

/** Host entries under their headings, in the order the headings first appear. */
function groupEntries(entries: readonly GraphLegendEntry[], fallback: string) {
  const groups = new Map<string, GraphLegendEntry[]>();
  for (const entry of entries) {
    const heading = entry.group ?? entries[0]?.group ?? fallback;
    groups.set(heading, [...(groups.get(heading) ?? []), entry]);
  }
  return [...groups];
}

export function GraphLegend({
  fingerprintMode,
  changeOutputs,
  provenanceLegend,
  defaultOpen = false,
  onOpenChange,
}: GraphLegendProps) {
  const { t } = useTranslation();
  const [legendOpen, setLegendOpen] = useState(defaultOpen);
  const hostLegend = provenanceLegend && provenanceLegend.length > 0 ? provenanceLegend : undefined;

  return (
    <div className="cgx-legend" data-testid="graph-legend">
      <button
        type="button"
        onClick={() => {
          setLegendOpen(!legendOpen);
          onOpenChange?.(!legendOpen);
        }}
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
          {hostLegend ? (
            groupEntries(
              hostLegend,
              t('graphLegend.provenance', { defaultValue: 'Provenance' }),
            ).map(([heading, entries]) => (
              <section key={heading} aria-label={t(heading)}>
                <div className="cgx-legend__heading">{t(heading)}</div>
                <ul
                  className={`cgx-legend__grid${entries.some((entry) => t(entry.label).length > 14) ? ' cgx-legend__grid--single' : ''}`}
                >
                  {entries.map((entry) => (
                    <li key={entry.label} className="cgx-legend__item">
                      {entry.badge ? (
                        <span
                          className="cgx-legend__badge"
                          style={{
                            borderColor: entry.color,
                            background: `color-mix(in srgb, ${entry.color} 20%, transparent)`,
                          }}
                        >
                          {entry.badge}
                        </span>
                      ) : (
                        <LineSwatch color={entry.color} dash={entry.dash} width={entry.width} />
                      )}
                      {t(entry.label)}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          ) : (
            <>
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
                    <LineSwatch color={changeMarkedColor()} />
                    {t('graphLegend.change', { defaultValue: 'Change output' })}
                  </li>
                )}
              </ul>
            </>
          )}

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
