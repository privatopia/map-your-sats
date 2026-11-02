// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { Crosshair, Loader2 } from 'lucide-react';
import {
  parseEndpoint,
  type AddressValidator,
  type useConnectionSearch,
} from '../../../hooks/useConnectionSearch';
import {
  DEFAULT_CONNECTION_OPTIONS,
  type ConnectionKind,
  type ConnectionPath,
} from '../../../lib/graph/connection-search';
import { scorePath, type LinkMatrix } from '../../../lib/graph/path-scoring';
import { CloseIcon } from './icons';
import { ConnectionResultCard, type AddResult } from './ConnectionResultCard';

interface ConnectionPanelProps {
  from: string;
  to: string;
  onFieldChange: (field: 'from' | 'to', value: string) => void;
  pickMode: boolean;
  onTogglePick: () => void;
  onClose: () => void;
  search: ReturnType<typeof useConnectionSearch>;
  /** Address check for the active network (replaces upstream's NetworkContext validation). */
  isAddress: AddressValidator;
  /** Adds paths in order and returns the totals. */
  onAddPaths: (paths: ConnectionPath[]) => Promise<AddResult>;
}

/** Below this width the panel is a bottom sheet (matches explorer.css). */
export const SM_BREAKPOINT = 640;
/** Canvas width the desktop panel covers (its 320px width plus offset and a gap). */
export const CONNECTION_PANEL_INSET = 336;

/** Budget fields: [default, min, max]. */
const BOUNDS = {
  maxHops: [DEFAULT_CONNECTION_OPTIONS.maxHops, 1, 8],
  maxTxs: [DEFAULT_CONNECTION_OPTIONS.maxTxs, 20, 600],
  seconds: [DEFAULT_CONNECTION_OPTIONS.timeoutMs / 1000, 10, 120],
} as const;
type BudgetKey = keyof typeof BOUNDS;
type Budget = Record<BudgetKey, number>;

const clamp = (k: BudgetKey, v: number) =>
  Math.min(BOUNDS[k][2], Math.max(BOUNDS[k][1], Math.round(v) || BOUNDS[k][0]));

const KIND_ORDER: ConnectionKind[] = [
  'direct',
  'a-funds-b',
  'b-funds-a',
  'shared-ancestor',
  'shared-descendant',
];

/** No link matrix is ever computed in this build, so path scores fall back to estimates. */
const NO_LINK_MATRICES: ReadonlyMap<string, LinkMatrix> = new Map();

export function ConnectionPanel(props: ConnectionPanelProps) {
  const {
    from,
    to,
    onFieldChange,
    pickMode,
    onTogglePick,
    onClose,
    search,
    isAddress,
    onAddPaths,
  } = props;
  const { t } = useTranslation();
  const [budget, setBudget] = useState<Budget>({
    maxHops: BOUNDS.maxHops[0],
    maxTxs: BOUNDS.maxTxs[0],
    seconds: BOUNDS.seconds[0],
  });
  const [errors, setErrors] = useState<{ from?: string; to?: string }>({});
  const [stopAtCoinJoins, setStopAtCoinJoins] = useState(true);
  const running = search.status === 'running';
  const [addAllResult, setAddAllResult] = useState<AddResult | null>(null);

  // Focus moves into the panel on open (the panel itself, so a phone keyboard does not pop up)
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => sectionRef.current?.focus(), []);

  const invalid = t('graph.connection.invalidInput', {
    defaultValue: 'Enter a txid or an address for this network.',
  });

  const run = (b: Budget) => {
    const a = parseEndpoint(from, isAddress);
    const z = parseEndpoint(to, isAddress);
    const same = a && z && a.value === z.value;
    setErrors({
      from: a ? undefined : invalid,
      to: !z
        ? invalid
        : same
          ? t('graph.connection.sameEndpoints', { defaultValue: 'From and To are the same.' })
          : undefined,
    });
    if (!a || !z || same) return;
    setBudget(b);
    setAddAllResult(null);
    void search.start(a, z, {
      ...DEFAULT_CONNECTION_OPTIONS,
      maxHops: b.maxHops,
      maxTxs: b.maxTxs,
      timeoutMs: b.seconds * 1000,
      stopAtCoinJoins,
    });
  };

  const deeper = () =>
    run({
      maxHops: clamp('maxHops', budget.maxHops * 2),
      maxTxs: clamp('maxTxs', budget.maxTxs * 2),
      seconds: clamp('seconds', budget.seconds * 2),
    });

  // Grouped by kind, shortest first within each (pruning can emit out of order)
  const groups = useMemo(
    () =>
      KIND_ORDER.map((kind) => ({
        kind,
        items: search.results
          .filter((p) => p.kind === kind)
          .sort((x, y) => x.hops.length - y.hops.length)
          .map((path) => ({ path, score: scorePath(path, search.txs, NO_LINK_MATRICES) })),
      })).filter((g) => g.items.length > 0),
    [search.results, search.txs],
  );

  const addAll = async () => {
    setAddAllResult(await onAddPaths(groups.flatMap((g) => g.items.map((i) => i.path))));
  };
  const addOne = (path: ConnectionPath) => onAddPaths([path]);

  const kindLabel: Record<ConnectionKind, string> = {
    direct: t('graph.connection.kindDirect', { defaultValue: 'Direct spend' }),
    'a-funds-b': t('graph.connection.kindAFundsB', { defaultValue: 'From funds To' }),
    'b-funds-a': t('graph.connection.kindBFundsA', { defaultValue: 'To funds From' }),
    'shared-ancestor': t('graph.connection.kindSharedAncestor', { defaultValue: 'Common source' }),
    'shared-descendant': t('graph.connection.kindSharedDescendant', {
      defaultValue: 'Spent together later',
    }),
  };

  const summary = search.summary;
  const stopReason =
    summary &&
    {
      done: t('graph.connection.stopDone', {
        defaultValue: 'Every branch was followed to its end.',
      }),
      hops: t('graph.connection.stopHops', {
        count: budget.maxHops,
        defaultValue: 'Stopped at {{count}} hop per side.',
        defaultValue_other: 'Stopped at {{count}} hops per side.',
      }),
      budget: t('graph.connection.stopBudget', {
        count: budget.maxTxs,
        defaultValue: 'Stopped at the budget of {{count}} transaction.',
        defaultValue_other: 'Stopped at the budget of {{count}} transactions.',
      }),
      time: t('graph.connection.stopTime', {
        count: budget.seconds,
        defaultValue: 'Stopped at the time limit of {{count}} second.',
        defaultValue_other: 'Stopped at the time limit of {{count}} seconds.',
      }),
      aborted: t('graph.connection.stopAborted', { defaultValue: 'Search cancelled.' }),
    }[summary.stoppedBy];
  const canGoDeeper =
    !!summary &&
    (summary.stoppedBy === 'hops' ||
      summary.stoppedBy === 'budget' ||
      summary.stoppedBy === 'time') &&
    (budget.maxHops < BOUNDS.maxHops[2] ||
      budget.maxTxs < BOUNDS.maxTxs[2] ||
      budget.seconds < BOUNDS.seconds[2]);

  const field = (key: 'from' | 'to', label: string) => (
    <div className="cgx-field">
      <label htmlFor={`connection-${key}`} className="cgx-muted">
        {label}
      </label>
      <div className="cgx-row">
        <input
          id={`connection-${key}`}
          value={key === 'from' ? from : to}
          onChange={(e) => onFieldChange(key, e.target.value)}
          placeholder={t('graph.connection.placeholder', { defaultValue: 'txid or address' })}
          aria-invalid={!!errors[key]}
          aria-describedby={errors[key] ? `connection-${key}-error` : undefined}
          className="cgx-input cgx-mono"
          spellCheck={false}
          autoComplete="off"
          disabled={running}
        />
        {key === 'to' && (
          <button
            type="button"
            onClick={onTogglePick}
            aria-pressed={pickMode}
            disabled={running}
            className="cgx-btn cgx-btn--icon"
            title={t('graph.connection.pick', { defaultValue: 'Pick a node in the graph' })}
            aria-label={t('graph.connection.pick', { defaultValue: 'Pick a node in the graph' })}
          >
            <Crosshair size={14} />
          </button>
        )}
      </div>
      {errors[key] && (
        <p id={`connection-${key}-error`} className="cgx-error">
          {errors[key]}
        </p>
      )}
    </div>
  );

  const budgetField = (key: BudgetKey, label: string) => (
    <label className="cgx-row cgx-row--between cgx-muted">
      <span>{label}</span>
      <input
        type="number"
        min={BOUNDS[key][1]}
        max={BOUNDS[key][2]}
        value={budget[key]}
        onChange={(e) => setBudget((b) => ({ ...b, [key]: Number(e.target.value) }))}
        onBlur={() => setBudget((b) => ({ ...b, [key]: clamp(key, b[key]) }))}
        disabled={running}
        className="cgx-input cgx-input--number cgx-mono"
      />
    </label>
  );

  return (
    <section
      aria-label={t('graph.connection.title', { defaultValue: 'Find connection' })}
      data-testid="connection-panel"
      ref={sectionRef}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (pickMode) onTogglePick();
        else onClose();
      }}
      className={`cgx-panel cgx-connection${pickMode ? ' cgx-connection--picking' : ''}`}
    >
      <div className="cgx-panel__header">
        <h2 className="cgx-panel__title">
          {t('graph.connection.title', { defaultValue: 'Find connection' })}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="cgx-icon-btn"
          aria-label={t('common.close', { defaultValue: 'Close' })}
        >
          <CloseIcon size={14} />
        </button>
      </div>

      {/* Phone: in pick mode the sheet shrinks to this row so the graph can be tapped */}
      {pickMode && (
        <div className="cgx-connection__pick-touch cgx-accent" role="status">
          <span>
            {t('graph.connection.pickHintTouch', {
              defaultValue: 'Tap a node in the graph to use it as To.',
            })}
          </span>
          <button type="button" onClick={onTogglePick} className="cgx-btn">
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </button>
        </div>
      )}

      <div className="cgx-panel__body cgx-connection__body">
        <form
          className="cgx-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!running) run(budget);
          }}
        >
          {field('from', t('graph.connection.from', { defaultValue: 'From' }))}
          {field('to', t('graph.connection.to', { defaultValue: 'To' }))}
          {pickMode && (
            <p className="cgx-accent cgx-text-xs" role="status">
              {t('graph.connection.pickHint', {
                defaultValue: 'Click a node in the graph to use it as To. Esc cancels.',
              })}
            </p>
          )}

          <details className="cgx-details">
            <summary>{t('graph.connection.budgets', { defaultValue: 'Budgets' })}</summary>
            <div className="cgx-stack">
              {budgetField(
                'maxHops',
                t('graph.connection.maxHops', { defaultValue: 'Max hops per side' }),
              )}
              {budgetField(
                'maxTxs',
                t('graph.connection.maxTxs', { defaultValue: 'Max transactions fetched' }),
              )}
              {budgetField(
                'seconds',
                t('graph.connection.seconds', { defaultValue: 'Time limit (seconds)' }),
              )}
              <label className="cgx-row cgx-muted">
                <input
                  type="checkbox"
                  checked={stopAtCoinJoins}
                  onChange={(e) => setStopAtCoinJoins(e.target.checked)}
                  disabled={running}
                />
                {t('graph.connection.stopAtCoinJoins', { defaultValue: 'Stop at CoinJoins' })}
              </label>
              <p className="cgx-muted cgx-text-xs">
                {t('graph.connection.requestHint', {
                  defaultValue: 'Each fetched transaction is a lookup on your node.',
                })}
              </p>
            </div>
          </details>

          {running ? (
            <button type="button" onClick={search.cancel} className="cgx-btn cgx-btn--block">
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
          ) : (
            <button type="submit" className="cgx-btn cgx-btn--primary cgx-btn--block">
              {t('graph.connection.start', { defaultValue: 'Find connection' })}
            </button>
          )}
        </form>

        {running && (
          <div
            className="cgx-row cgx-muted cgx-text-xs"
            role="status"
            data-testid="connection-progress"
          >
            <Loader2 size={12} className="cgx-spin cgx-accent" />
            <span className="cgx-mono">
              {t('graph.connection.progress', {
                fetched: search.progress?.txsFetched ?? 0,
                max: budget.maxTxs,
                hopsA: search.progress?.depthA ?? 0,
                hopsB: search.progress?.depthB ?? 0,
                seconds: Math.floor((search.progress?.elapsedMs ?? 0) / 1000),
                defaultValue:
                  '{{fetched}}/{{max}} transactions, hops {{hopsA}} + {{hopsB}}, {{seconds}} s',
              })}
            </span>
          </div>
        )}

        {search.resolveError && (
          <p className="cgx-warn cgx-text-xs" role="status">
            {search.resolveError === 'failed'
              ? t('graph.connection.resolveFailed', {
                  defaultValue: 'The address history could not be loaded.',
                })
              : t('graph.connection.resolveEmpty', {
                  defaultValue: 'The address has no transactions.',
                })}
          </p>
        )}

        {search.addressFallback && (
          <p className="cgx-warn cgx-text-xs" role="status">
            {t('graph.connection.addressFallback', {
              defaultValue:
                'The address history could not be loaded, so only transactions that pay or spend the address along the way were matched.',
            })}
          </p>
        )}

        {summary && (
          <div
            className="cgx-stack cgx-muted cgx-text-xs"
            role="status"
            data-testid="connection-summary"
          >
            {groups.length === 0 && summary.stoppedBy !== 'aborted' && (
              <p className="cgx-strong cgx-text-sm">
                {t('graph.connection.noPath', {
                  count: budget.maxHops,
                  defaultValue: 'No path found within {{count}} hop per side.',
                  defaultValue_other: 'No path found within {{count}} hops per side.',
                })}
              </p>
            )}
            <p>
              {stopReason}{' '}
              {t('graph.connection.fetched', {
                count: summary.txsFetched,
                defaultValue: '{{count}} transaction fetched.',
                defaultValue_other: '{{count}} transactions fetched.',
              })}
            </p>
            {summary.coinJoinStops > 0 && (
              <p>
                {t('graph.connection.coinJoinStops', {
                  count: summary.coinJoinStops,
                  defaultValue: '{{count}} CoinJoin was not followed through.',
                  defaultValue_other: '{{count}} CoinJoins were not followed through.',
                })}
              </p>
            )}
            {summary.branchLimited > 0 && (
              <p>
                {t('graph.connection.branchLimited', {
                  count: summary.branchLimited,
                  defaultValue: '{{count}} transaction was too wide to expand.',
                  defaultValue_other: '{{count}} transactions were too wide to expand.',
                })}
              </p>
            )}
            {summary.fetchErrors > 0 && (
              <p className="cgx-warn">
                {t('graph.connection.fetchErrors', {
                  count: summary.fetchErrors,
                  defaultValue: '{{count}} request failed, so the results may be incomplete.',
                  defaultValue_other:
                    '{{count}} requests failed, so the results may be incomplete.',
                })}
              </p>
            )}
            {summary.unknownSpenders > 0 && (
              <p className="cgx-warn" data-testid="connection-unknown-spenders">
                {t('graph.connection.unknownSpenders', {
                  count: summary.unknownSpenders,
                  defaultValue:
                    '{{count}} output has an unknown spender, so the results may be incomplete.',
                  defaultValue_other:
                    '{{count}} outputs have an unknown spender, so the results may be incomplete.',
                })}
              </p>
            )}
            {canGoDeeper && (
              <button type="button" onClick={deeper} className="cgx-btn">
                {t('graph.connection.deeper', { defaultValue: 'Search deeper' })}
              </button>
            )}
          </div>
        )}

        {groups.length > 0 && (
          <div className="cgx-stack">
            {!running && (
              <div className="cgx-row cgx-row--wrap">
                <button type="button" onClick={() => void addAll()} className="cgx-btn">
                  {t('graph.connection.addAll', { defaultValue: 'Add all to graph' })}
                </button>
                {addAllResult && (
                  <span className="cgx-muted cgx-text-xs" role="status">
                    {t('graph.connection.addedCount', {
                      count: addAllResult.added,
                      defaultValue: '{{count}} transaction added.',
                      defaultValue_other: '{{count}} transactions added.',
                    })}
                    {addAllResult.skipped > 0 && (
                      <span className="cgx-warn">
                        {' '}
                        {t('graph.connection.skipped', {
                          count: addAllResult.skipped,
                          defaultValue:
                            '{{count}} transaction not added (node limit or fetch error)',
                          defaultValue_other:
                            '{{count}} transactions not added (node limit or fetch error)',
                        })}
                      </span>
                    )}
                  </span>
                )}
              </div>
            )}
            {groups.map((g) => (
              <div key={g.kind} className="cgx-stack">
                <h3 className="cgx-section-title">{kindLabel[g.kind]}</h3>
                <ul className="cgx-stack">
                  {g.items.map(({ path, score }) => (
                    <ConnectionResultCard
                      key={path.hops.map((h) => h.txid).join()}
                      path={path}
                      score={score}
                      onAdd={addOne}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
