import { useId, useState } from 'react';
import { SELF_HOSTING_URL } from '../../../../../buildMode';
import {
  DEEP_SEARCH_BUDGET,
  DEEP_SEARCH_DEPTH,
  type DeepSearchRecords,
} from '../../../../../Core/Workspace/Provenance/possibleOwnWalletsDeepSearchRecords';
import type { PossibleOwnWalletDeepSearchController } from '../../../usePossibleOwnWalletsDeepSearch';
import { usePrivateText } from '../../../../Controls/Display/usePrivateText';

const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString()} ${value === 1 ? one : many}`;

function lastRunText(lastRun: NonNullable<DeepSearchRecords['lastRun']>): string {
  const date = new Date(lastRun.finishedAt);
  const when = Number.isNaN(date.getTime())
    ? 'Last search'
    : `Last search ${date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
  return [
    `${when}: ${count(lastRun.found, 'suggestion')} found`,
    `${count(lastRun.counters.fetched, 'transaction')} fetched`,
    ...(lastRun.outcome === 'budget' ? ['stopped at the budget'] : []),
    ...(lastRun.outcome === 'failed' ? ['ended early'] : []),
  ].join(' · ');
}

/** Clamps a typed budget to the allowed range in steps of 100. */
function budgetOf(value: string): number {
  const parsed = Math.round(Number(value) / 100) * 100;
  if (!Number.isFinite(parsed)) return DEEP_SEARCH_BUDGET.default;
  return Math.min(DEEP_SEARCH_BUDGET.max, Math.max(DEEP_SEARCH_BUDGET.min, parsed));
}

/** "Search deeper": the possible own wallets deep search with its controls and progress. */
export function DeepSearchPanel({
  search,
  records,
  active,
}: {
  search: PossibleOwnWalletDeepSearchController;
  records?: DeepSearchRecords;
  /** Accepts actions (not locking, not previewing a tour). */
  active: boolean;
}) {
  const revealText = usePrivateText();
  const { snapshot } = search;
  const lastRun = records?.lastRun;
  const initial = snapshot.options ?? lastRun?.options;
  const [depth, setDepth] = useState(initial?.depth ?? DEEP_SEARCH_DEPTH.default);
  const [budget, setBudget] = useState(String(initial?.budget ?? DEEP_SEARCH_BUDGET.default));
  const depthId = useId();
  const budgetId = useId();
  const running = snapshot.status === 'running';
  const paused = snapshot.status === 'paused';
  const unavailable = !!search.unavailableReason;
  const progress = snapshot.progress;
  const options = snapshot.options;
  return (
    <section className="provenance-deep-search" aria-label="Search deeper">
      <h2 className="provenance-subheading">Search deeper (uses your node)</h2>
      <p className="small muted provenance-deep-search-about">
        Follows coins your wallets received back through earlier transactions that are not loaded,
        to find transfers through wallets you have not added. It only queries your own node.
      </p>
      {search.hosted ? (
        <p className="small provenance-deep-search-unavailable">
          {search.unavailableReason}{' '}
          <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
            How to self-host
          </a>
        </p>
      ) : (
        unavailable &&
        !running && (
          <p className="small muted provenance-deep-search-unavailable">
            {search.unavailableReason}
          </p>
        )
      )}
      <div className="provenance-deep-search-controls">
        <label htmlFor={depthId}>Depth</label>
        <select
          id={depthId}
          value={depth}
          disabled={running || paused || unavailable || !active}
          onChange={(event) => setDepth(Number(event.target.value))}
        >
          {Array.from(
            { length: DEEP_SEARCH_DEPTH.max - DEEP_SEARCH_DEPTH.min + 1 },
            (_, index) => DEEP_SEARCH_DEPTH.min + index,
          ).map((value) => (
            <option key={value} value={value}>
              {count(value, 'level')}
            </option>
          ))}
        </select>
        <label htmlFor={budgetId}>Up to</label>
        <input
          id={budgetId}
          type="number"
          inputMode="numeric"
          min={DEEP_SEARCH_BUDGET.min}
          max={DEEP_SEARCH_BUDGET.max}
          step={100}
          value={budget}
          disabled={running || paused || unavailable || !active}
          onChange={(event) => setBudget(event.target.value)}
          onBlur={(event) => setBudget(String(budgetOf(event.target.value)))}
        />
        <span className="small muted">transactions</span>
        <span className="provenance-deep-search-actions">
          {running ? (
            <>
              <button disabled={!active} onClick={search.pause}>
                Pause
              </button>
              <button disabled={!active} onClick={search.cancel}>
                Cancel
              </button>
            </>
          ) : paused ? (
            <>
              <button className="primary" disabled={!active || unavailable} onClick={search.resume}>
                Resume
              </button>
              <button disabled={!active} onClick={search.cancel}>
                Cancel
              </button>
            </>
          ) : (
            <button
              className="primary"
              disabled={!active || unavailable}
              onClick={() => search.start({ depth, budget: budgetOf(budget), forward: true })}
            >
              Start
            </button>
          )}
        </span>
      </div>
      {(running || paused) && progress && options && (
        <p className="small provenance-deep-search-progress" role="status">
          {paused ? 'Paused · ' : ''}
          {progress.phase === 'forward'
            ? 'One hop forward'
            : `Depth ${Math.min(progress.level, options.depth)} of ${options.depth}`}
          {' · '}
          {progress.counters.fetched.toLocaleString()} of {options.budget.toLocaleString()}{' '}
          transactions fetched · {count(progress.candidates, 'connection')} found
        </p>
      )}
      {snapshot.notice && <p className="small provenance-notice">{revealText(snapshot.notice)}</p>}
      {lastRun && !running && <p className="small muted">{lastRunText(lastRun)}</p>}
    </section>
  );
}
