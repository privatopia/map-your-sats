import { useId, useState, type ReactNode } from 'react';
import { Filter, RotateCcw, X } from 'lucide-react';
import {
  activeFilterChips,
  activeFilterKeys,
  clearFilterKey,
  type FilterKey,
} from './filterPresentation';
import { valueFilterError, selectedWalletFilterIds } from './graphFilters';
import type { GraphFilters } from '../../../../../Core/Workspace/view';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import { Amount } from '../../../../Controls/Display/Amount';
import { usePrivate } from '../../../../privacyMode';
import { WalletFilterOptions } from './GraphWalletFilter';
import { useTranslation } from '../../../../i18n';
import './graph-filters.css';

export function SatoshiBound({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: number;
  onChange: (value?: number) => void;
}) {
  const t = useTranslation();
  const [text, setText] = useState(value?.toString() ?? '');
  const [shown, setShown] = useState(value);
  // Adjusting during render rather than in an effect, so the field never paints
  // a stale entry for a frame. Object.is keeps an unparsable entry, which
  // reports NaN, from counting as a change on every render.
  if (!Object.is(shown, value)) {
    setShown(value);
    if (value === undefined || Number.isFinite(value)) setText(value?.toString() ?? '');
  }
  return (
    <input
      aria-label={label}
      type="number"
      data-private-field
      inputMode="numeric"
      min={0}
      max={2_100_000_000_000_000}
      step={1}
      placeholder={t('No limit')}
      value={text}
      aria-invalid={
        value !== undefined &&
        (!Number.isSafeInteger(value) || value < 0 || value > 2_100_000_000_000_000)
      }
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        onChange(
          raw === '' && !event.currentTarget.validity.badInput
            ? undefined
            : event.currentTarget.valueAsNumber,
        );
      }}
    />
  );
}

export interface FilterFieldProps {
  filters: GraphFilters;
  onChange: (filters: GraphFilters) => void;
  wallets?: readonly { id: string; name: string; color?: string }[];
  tags?: readonly { id: string; name: string }[];
}

/** One implementation of the filter fields, shared by the popover and entity list. */
export function FilterFields({ filters, onChange, wallets = [], tags = [] }: FilterFieldProps) {
  const mask = usePrivate();
  const t = useTranslation();
  const patch = (change: Partial<GraphFilters>) => onChange({ ...filters, ...change });
  const selectedWallets = selectedWalletFilterIds(filters);
  const tagValue = filters.tagId ? `id:${filters.tagId}` : (filters.tagState ?? 'all');
  const error = valueFilterError(filters);
  return (
    <div className="filter-fields">
      <label>
        {t('Entity type')}
        <select
          aria-label={t('Entity type filter')}
          value={filters.kind ?? 'all'}
          onChange={(event) => patch({ kind: event.target.value as GraphFilters['kind'] })}
        >
          <option value="all">{t('All types')}</option>
          <option value="transaction">{t('Transactions')}</option>
          <option value="output">{t('Outputs')}</option>
          <option value="address">{t('Addresses')}</option>
        </select>
      </label>
      <label>
        {t('Labels')}
        <select
          aria-label={t('Entity label state')}
          value={filters.label ?? 'all'}
          onChange={(event) => patch({ label: event.target.value as GraphFilters['label'] })}
        >
          <option value="all">{t('Any label state')}</option>
          <option value="labeled">{t('Has a user label')}</option>
          <option value="unlabeled">{t('No user label')}</option>
        </select>
      </label>
      <label>
        {t('Tags')}
        <select
          aria-label={t('Tag membership')}
          value={tagValue}
          onChange={(event) => {
            const value = event.target.value;
            patch(
              value.startsWith('id:')
                ? { tagId: value.slice(3), tagState: undefined }
                : {
                    tagId: undefined,
                    tagState: value === 'all' ? undefined : (value as GraphFilters['tagState']),
                  },
            );
          }}
        >
          <option value="all">{t('Any tag state')}</option>
          <option value="tagged">{t('Has any tag')}</option>
          <option value="untagged">{t('No tags')}</option>
          {tags.map((tag) => (
            <option key={tag.id} value={`id:${tag.id}`}>
              {t('Tag: {name}', { name: mask(tag.name) })}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('Wallet membership')}
        <select
          aria-label={t('Wallet membership')}
          value={filters.walletMatch ?? 'all'}
          onChange={(event) =>
            patch({
              walletMatch:
                event.target.value === 'all'
                  ? undefined
                  : (event.target.value as GraphFilters['walletMatch']),
            })
          }
        >
          <option value="all">{t('Any wallet state')}</option>
          <option value="matched">{t('Matches an imported wallet')}</option>
          <option value="unmatched">{t('No wallet match')}</option>
        </select>
      </label>
      <details className="wallet-filter-details">
        <summary>
          {selectedWallets.length
            ? t('Wallets · {count} selected', { count: selectedWallets.length })
            : t('Wallets')}
        </summary>
        <WalletFilterOptions filters={filters} wallets={wallets} onChange={onChange} />
      </details>
      <div className="filter-field-pair">
        <label>
          {t('Min sats')}
          <SatoshiBound
            label={t('Minimum entity value in sats')}
            value={filters.minSats}
            onChange={(minSats) => patch({ minSats })}
          />
        </label>
        <label>
          {t('Max sats')}
          <SatoshiBound
            label={t('Maximum entity value in sats')}
            value={filters.maxSats}
            onChange={(maxSats) => patch({ maxSats })}
          />
        </label>
      </div>
      {error && (
        <p className="filter-field-error" role="alert">
          {error}
        </p>
      )}
      <label>
        {t('Loaded spend evidence')}
        <select
          aria-label={t('Output spend evidence')}
          value={filters.spend ?? 'all'}
          onChange={(event) => patch({ spend: event.target.value as GraphFilters['spend'] })}
        >
          <option value="all">{t('Any entity')}</option>
          <option value="observed">{t('Outputs with a loaded spend')}</option>
          <option value="unknown">{t('Outputs without a loaded spend')}</option>
        </select>
      </label>
      <label>
        {t('Funding data')}
        <select
          aria-label={t('Output funding data')}
          value={filters.funding ?? 'all'}
          onChange={(event) => patch({ funding: event.target.value as GraphFilters['funding'] })}
        >
          <option value="all">{t('Any entity')}</option>
          <option value="missing">{t('Outputs missing funding data')}</option>
          <option value="loaded">{t('Outputs with funding data')}</option>
        </select>
      </label>
      <p>
        {t(
          'Spend and funding filters select outputs only. No loaded spend means unknown, not unspent. Value limits exclude unknown amounts. Wallet membership comes from derived addresses and is not proof of ownership.',
        )}
      </p>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={filters.bookmarkedOnly ?? false}
          onChange={(event) => patch({ bookmarkedOnly: event.target.checked })}
        />
        {t('Bookmarked only')}
      </label>
    </div>
  );
}

/** Context is an action on filtered results, not a filter or selection expansion. */
export function GraphConnectionsAction({
  filters,
  onChange,
  extraNodeCount = 0,
  pending = false,
}: {
  filters: GraphFilters;
  onChange: (filters: GraphFilters) => void;
  extraNodeCount?: number;
  pending?: boolean;
}) {
  const t = useTranslation();
  const enabled = filters.preserveContext ?? false;
  if (!enabled && extraNodeCount === 0) return null;
  return (
    <button
      type="button"
      className="text-button graph-connections-action"
      disabled={!enabled && pending}
      title={
        enabled
          ? t('Return to filter matches and cancel any unfinished connection layout.')
          : t(
              'Also list loaded entities one connection from these filter matches. Does not fetch more data.',
            )
      }
      onClick={(event) => {
        // Turning context off can remove this action after the result count settles.
        if (enabled) event.currentTarget.parentElement?.focus();
        onChange({ ...filters, preserveContext: !enabled });
      }}
    >
      {enabled
        ? t('Hide connections')
        : pending
          ? t('Show connections')
          : t('Show connections (+{count})', { count: extraNodeCount.toLocaleString() })}
    </button>
  );
}

/** Removable chips for every active filter, plus a filters-only reset. */
export function FilterChips({
  filters,
  onChange,
  names,
  hiddenCount = 0,
  onShowAllHidden,
  onReset,
  children,
}: {
  filters: GraphFilters;
  onChange: (filters: GraphFilters) => void;
  names?: { walletName?: string; walletNames?: string[]; tagName?: string };
  hiddenCount?: number;
  onShowAllHidden?: () => void;
  onReset?: () => void;
  children?: ReactNode;
}) {
  const mask = usePrivate();
  const t = useTranslation();
  // Privacy mode keeps what a chip filters by and hides the searched text, names and amounts.
  const chips = activeFilterChips(filters, names, { t, mask });
  if (!chips.length && !hiddenCount && !children) return null;
  return (
    <div className="filter-chips" aria-label={t('Active entity filters')} tabIndex={-1}>
      {chips.map((chip) => (
        <span key={chip.key} className={`filter-chip filter-chip-${chip.kind}`}>
          <span title={chip.key === 'value' ? chip.label : undefined}>
            {chip.key !== 'value' ? (
              chip.label
            ) : filters.minSats !== undefined && filters.maxSats !== undefined ? (
              <>
                <Amount value={filters.minSats} /> – <Amount value={filters.maxSats} />
              </>
            ) : filters.minSats !== undefined ? (
              <>
                {t('Min')} <Amount value={filters.minSats} />
              </>
            ) : (
              <>
                {t('Max')} <Amount value={filters.maxSats} />
              </>
            )}
          </span>
          <button
            type="button"
            aria-label={t('Remove filter: {label}', { label: chip.label })}
            title={t('Remove filter: {label}', { label: chip.label })}
            onClick={() => onChange(clearFilterKey(filters, chip.key as FilterKey))}
          >
            <X size={11} />
          </button>
        </span>
      ))}
      {children}
      {chips.length > 0 && (
        <button
          type="button"
          className="text-button filter-reset"
          title={t('Clear every entity filter. Manually hidden entities stay hidden.')}
          onClick={() => (onReset ? onReset() : onChange({}))}
        >
          <RotateCcw size={11} /> {t('Reset filters')}
        </button>
      )}
      {hiddenCount > 0 && onShowAllHidden && (
        <span className="filter-chip filter-chip-hidden">
          <span>
            {t('{count} hidden manually', { count: hiddenCount.toLocaleString('en-US') })}
          </span>
          <button
            type="button"
            aria-label={t('Show all {count} manually hidden entities', { count: hiddenCount })}
            title={t('Manual hiding is separate from filters and survives Reset filters.')}
            onClick={onShowAllHidden}
          >
            {t('Show')}
          </button>
        </span>
      )}
    </div>
  );
}

/** Popover trigger consolidating the entity filter controls. */
export function GraphFilterButton({
  triggerLabel = 'Filters',
  className,
  onReset,
  title = 'Filter the entity list',
  ...props
}: FilterFieldProps & {
  className?: string;
  triggerLabel?: string;
  onReset?: () => void;
  title?: string;
}) {
  const t = useTranslation();
  const label = t(triggerLabel);
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const id = useId();
  const count = activeFilterKeys(props.filters).filter((key) => key !== 'preserveContext').length;
  return (
    <>
      <button
        ref={setTrigger}
        type="button"
        className={`graph-filter-trigger ${count ? 'active' : ''} ${className ?? ''}`}
        aria-label={count ? t('{label}, {count} active', { label, count }) : label}
        title={t(title)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Filter size={14} />
        <span className="graph-nav-caption">{label}</span>
        {count > 0 && <span className="graph-filter-count">{count}</span>}
      </button>
      {open && trigger && (
        <AnchoredPopover
          id={id}
          anchor={trigger}
          title={triggerLabel === 'Filters' ? t('Entity filters') : label}
          width={318}
          className="graph-filter-popover"
          onClose={() => setOpen(false)}
        >
          <FilterFields {...props} />
          <div className="filter-popover-actions">
            <button
              type="button"
              disabled={!count}
              title={t('Clear every entity filter. Manually hidden entities stay hidden.')}
              onClick={() => (onReset ? onReset() : props.onChange({}))}
            >
              <RotateCcw size={12} /> {t('Reset filters')}
            </button>
          </div>
        </AnchoredPopover>
      )}
    </>
  );
}
