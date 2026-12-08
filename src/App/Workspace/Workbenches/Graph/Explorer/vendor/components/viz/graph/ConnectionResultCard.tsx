// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { Fragment, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import type { ConnectionPath } from '../../../lib/graph/connection-search';
import type { PathScore } from '../../../lib/graph/path-scoring';
import { usePrivate } from '../../../../../../../../privacyMode';

export type AddResult = { added: number; skipped: number };

interface ConnectionResultCardProps {
  path: ConnectionPath;
  score: PathScore;
  onAdd: (path: ConnectionPath) => Promise<AddResult>;
}

/** Arrow between hops i and i+1, pointing the way the coins moved; diagonal next to a bend. */
function arrow(path: ConnectionPath, i: number): string {
  const { kind, pivot } = path;
  if (pivot === undefined) return '→';
  // shared-ancestor: coins flow away from the pivot; shared-descendant: toward it
  const towardRight = kind === 'shared-ancestor' ? i >= pivot : i < pivot;
  if (i === pivot - 1) return kind === 'shared-ancestor' ? '↙' : '↘';
  if (i === pivot) return kind === 'shared-ancestor' ? '↘' : '↙';
  return towardRight ? '→' : '←';
}

const pct = (p: number) => `${p >= 0.995 ? 100 : p < 0.01 && p > 0 ? '<1' : Math.round(p * 100)}%`;

/** Three-step colour for a link probability (upstream used its Boltzmann colour ramp). */
const probColor = (p: number) =>
  p >= 0.995 ? SVG_COLORS.critical : p >= 0.5 ? SVG_COLORS.medium : SVG_COLORS.muted;

export function ConnectionResultCard({ path, score, onAdd }: ConnectionResultCardProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const [added, setAdded] = useState<AddResult | null>(null);
  const [adding, setAdding] = useState(false);
  const byTxid = new Map(score.hops.map((h) => [h.txid, h]));
  const links = path.hops.length - 1;
  // Bent paths: the pivot sits a row above (common ancestor) or below (common descendant) the rest
  const bend = path.pivot === undefined ? 0 : path.kind === 'shared-ancestor' ? -1 : 1;

  const tierLabel = {
    deterministic: t('graph.connection.tierDeterministic', { defaultValue: 'Deterministic' }),
    likely: t('graph.connection.tierLikely', { defaultValue: 'Likely' }),
    weak: t('graph.connection.tierWeak', { defaultValue: 'Weak' }),
    ambiguous: t('graph.connection.tierAmbiguous', { defaultValue: 'Ambiguous' }),
  }[score.tier];

  // Promise chain rather than try/finally, which React Compiler cannot lower
  const handleAdd = () => {
    setAdding(true);
    void onAdd(path)
      .then(setAdded, () => undefined)
      .then(() => setAdding(false));
  };

  return (
    <li className="cgx-card" data-testid="connection-card">
      <div className="cgx-row cgx-text-sm">
        <span className="cgx-strong">
          {t('graph.connection.links', {
            count: links,
            defaultValue: '{{count}} hop',
            defaultValue_other: '{{count}} hops',
          })}
        </span>
        <span className="cgx-row cgx-muted">
          <span
            className="cgx-dot"
            style={{ backgroundColor: probColor(score.compound) }}
            aria-hidden
          />
          {tierLabel}
          <span className="cgx-mono cgx-strong">{pct(score.compound)}</span>
        </span>
      </div>

      <ol
        className={`cgx-hops${bend ? ' cgx-hops--bent' : ''}`}
        aria-label={t('graph.connection.hopStrip', { defaultValue: 'Transactions on this path' })}
      >
        {path.hops.map((hop, i) => {
          const s = byTxid.get(hop.txid);
          const atPivot = i === path.pivot;
          const shift = atPivot ? (bend < 0 ? ' cgx-hop--up' : ' cgx-hop--down') : '';
          return (
            <Fragment key={hop.txid}>
              {i > 0 && (
                <li aria-hidden className="cgx-muted">
                  {arrow(path, i - 1)}
                </li>
              )}
              <li
                className={`cgx-hop${shift}`}
                title={s ? `${mask(hop.txid)} - ${pct(s.probability)}` : mask(hop.txid)}
              >
                <span
                  className={`cgx-hop__id${atPivot ? ' cgx-hop__id--pivot' : ''}`}
                  style={{ borderColor: s ? probColor(s.probability) : undefined }}
                >
                  {mask(hop.txid.slice(0, 6))}
                </span>
                {s && <span className="cgx-hop__pct">{pct(s.probability)}</span>}
              </li>
            </Fragment>
          );
        })}
      </ol>

      {(score.estimated || path.unverified) && (
        <ul className="cgx-notes">
          {score.estimated && (
            <li>
              {t('graph.connection.estimated', {
                defaultValue: 'Some hops are estimates from their input and output counts.',
              })}
            </li>
          )}
          {path.unverified && (
            <li className="cgx-warn">
              {t('graph.connection.unverified', {
                defaultValue: 'One hop was not checked because the budget ran out.',
              })}
            </li>
          )}
        </ul>
      )}

      <div className="cgx-row">
        <button
          type="button"
          onClick={handleAdd}
          disabled={adding || (added !== null && added.skipped === 0)}
          className="cgx-btn"
        >
          {added && added.skipped === 0
            ? t('graph.connection.added', { defaultValue: 'Added' })
            : t('graph.connection.addToGraph', { defaultValue: 'Add to graph' })}
        </button>
        {added && added.skipped > 0 && (
          <span className="cgx-warn cgx-text-xs" role="status">
            {t('graph.connection.skipped', {
              count: added.skipped,
              defaultValue: '{{count}} transaction not added (node limit or fetch error)',
              defaultValue_other: '{{count}} transactions not added (node limit or fetch error)',
            })}
          </span>
        )}
      </div>
    </li>
  );
}
