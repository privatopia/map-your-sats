import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { indexPreviousOutputs, type PreviousOutputIndex } from '../../../Core/ChainData';
import {
  allWalletScripthashes,
  fiatReferenceSats,
  walletTransactionShape,
} from '../../../Core/Workspace/Provenance/inheritance';
import { createWalletOutputEvidenceResolver } from '../../../Core/Workspace/Wallets/walletOutputEvidence';
import {
  addFiatEvidence,
  removeFiatEvidence,
  setTransactionFiat,
  transactionFiat,
} from '../../../Core/Workspace/Trades/transactionTrade';
import {
  FIAT_FEE_CURRENCIES,
  FIAT_METHODS,
  fiatPrices,
  parseFeeAmount,
  parseFiatAmount,
  parsePremiumPercent,
  sha256HexOfFile,
  type FiatChange,
  type FiatFeeCurrency,
  type FiatMethod,
  type FiatRecord,
} from '../../../Core/Workspace/Annotations/fiat';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { PRIVATE_MASK, usePrivacyMode, usePrivate } from '../../privacyMode';
import { Private } from '../Display/Private';

const plain = (value: number | string | undefined) => (value === undefined ? '' : String(value));
const priceFormat = (currency = 'EUR', hidden = false) =>
  hidden ? { format: (_value: number) => PRIVATE_MASK } : currencyFormat(currency);
const currencyFormat = (currency: string) =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  });

export const METHOD_NAMES: Record<FiatMethod, string> = {
  sepa: 'SEPA transfer',
  cash: 'Cash',
  card: 'Card',
  voucher: 'Voucher',
  other: 'Other',
};

type TextField = 'amount' | 'premiumPercent' | 'feeAmount' | 'externalRef';

/** Editable fiat value and premium of one purchase or sale, with the derived price per BTC
 * and the trade details (fee, method, date, reference, evidence) on demand. */
export function FiatFields({
  workspace,
  txid,
  direction,
  referenceSats,
  disabled,
  onChange,
}: {
  workspace: Workspace;
  txid: string;
  /** Inflows record what was paid, outflows what was received. */
  direction: 'paid' | 'received';
  /** BTC amount the fiat value refers to; the price stays unknown without it. */
  referenceSats?: number;
  disabled?: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
}) {
  const record = transactionFiat(workspace, txid);
  const hidden = usePrivacyMode();
  const reveal = usePrivate();
  const [draft, setDraft] = useState<{ field: TextField; text: string }>();
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [feeCurrency, setFeeCurrency] = useState<FiatFeeCurrency>('EUR');
  const detailsId = useId();
  const prices = fiatPrices(record, referenceSats, direction);
  const currentFeeCurrency = record?.feeCurrency ?? feeCurrency;
  const apply = (change: FiatChange, group?: string) => {
    try {
      const update = (current: Workspace) => setTransactionFiat(current, txid, change);
      if (update(workspace) !== workspace) onChange(update, group);
      setError('');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check this value.');
      return false;
    }
  };
  const parse = (field: TextField, text: string) => {
    if (field === 'amount') return parseFiatAmount(text);
    if (field === 'premiumPercent') return parsePremiumPercent(text);
    if (field === 'feeAmount') return parseFeeAmount(text, currentFeeCurrency);
    return text.trim() || undefined;
  };
  const commit = (field: TextField, text: string) => {
    let value: number | string | undefined;
    try {
      value = parse(field, text);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check this value.');
      return;
    }
    const change: FiatChange =
      field === 'feeAmount'
        ? { feeAmount: value as number | undefined, feeCurrency: currentFeeCurrency }
        : { [field]: value };
    if (value === record?.[field] || apply(change, `fiat:${txid}:${field}`)) {
      setError('');
      setDraft(undefined);
    }
  };
  const input = (field: TextField, label: string, placeholder: string, wide = false) => (
    <label className={`fiat-field${wide ? ' wide' : ''}`}>
      <span>{label}</span>
      <input
        inputMode={field === 'externalRef' ? 'text' : 'decimal'}
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={field === 'externalRef' ? 200 : undefined}
        aria-invalid={draft?.field === field && !!error}
        value={draft?.field === field ? draft.text : plain(record?.[field])}
        onFocus={() => setDraft({ field, text: plain(record?.[field]) })}
        onChange={(event) => setDraft({ field, text: event.target.value })}
        onBlur={(event) => commit(field, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(field, event.currentTarget.value);
          } else if (event.key === 'Escape') {
            setDraft({ field, text: plain(record?.[field]) });
            setError('');
          }
        }}
      />
    </label>
  );
  const details = [
    record?.feeAmount,
    record?.method,
    record?.tradeDate,
    record?.externalRef,
    record?.evidence?.length,
  ].filter((value) => value !== undefined).length;
  const addEvidence = async (file: File) => {
    try {
      const sha256 = await sha256HexOfFile(file);
      const entry = { name: file.name.slice(0, 200) || 'Unnamed file', sha256 };
      addFiatEvidence(workspace, txid, entry);
      onChange((current) => addFiatEvidence(current, txid, entry));
      setError('');
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? `Could not add the evidence file: ${cause.message}`
          : 'Could not add the evidence file.',
      );
    }
  };
  return (
    <span className="fiat-fields" role="group" aria-label="Fiat value">
      {input(
        'amount',
        `${record?.currency ?? 'EUR'} ${direction === 'paid' ? 'paid' : 'received'}`,
        'Not recorded',
      )}
      {input('premiumPercent', 'Premium %', '—')}
      <span className="fiat-price" title="Derived from the recorded amount and the BTC moved">
        <span className="muted">€/BTC</span>{' '}
        {prices.price === undefined
          ? '—'
          : priceFormat(record?.currency, hidden).format(prices.price)}
        {prices.netPrice !== undefined && (
          <span className="small muted">
            {' '}
            · incl. fee {priceFormat(record?.currency, hidden).format(prices.netPrice)}
          </span>
        )}
        {prices.marketPrice !== undefined && (
          <span className="small muted">
            {' '}
            · market {priceFormat(record?.currency, hidden).format(prices.marketPrice)}
          </span>
        )}
      </span>
      <button
        type="button"
        className="text-button"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        Trade details{details ? ` (${details})` : ''}
      </button>
      {open && (
        <span className="fiat-details" id={detailsId} role="group" aria-label="Trade details">
          <span className="fiat-field">
            {input('feeAmount', 'Fee', 'None recorded')}
            <select
              aria-label="Fee currency"
              value={currentFeeCurrency}
              disabled={disabled}
              onChange={(event) => {
                const next = event.target.value as FiatFeeCurrency;
                setFeeCurrency(next);
                if (record?.feeAmount !== undefined) apply({ feeCurrency: next });
              }}
            >
              {FIAT_FEE_CURRENCIES.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </span>
          <label className="fiat-field">
            <span>Method</span>
            <select
              aria-label="Payment method"
              value={record?.method ?? ''}
              disabled={disabled}
              onChange={(event) =>
                apply({ method: (event.target.value || undefined) as FiatMethod | undefined })
              }
            >
              <option value="">Not recorded</option>
              {FIAT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {METHOD_NAMES[method]}
                </option>
              ))}
            </select>
          </label>
          <label className="fiat-field">
            <span>Trade date</span>
            <input
              type="date"
              aria-label="Trade date"
              value={record?.tradeDate ?? ''}
              disabled={disabled}
              onChange={(event) => apply({ tradeDate: event.target.value || undefined })}
            />
          </label>
          {input('externalRef', 'Reference', 'Order or withdrawal ID', true)}
          <span className="fiat-evidence" role="group" aria-label="Evidence">
            <span className="fiat-field">
              <span>Evidence</span>
            </span>
            {(record?.evidence ?? []).map((entry) => (
              <span key={entry.sha256} className="fiat-evidence-entry">
                <span>
                  <Private>{entry.name}</Private>
                </span>
                <code title={`SHA-256 ${reveal(entry.sha256)}`}>
                  <Private>{entry.sha256.slice(0, 12)}…</Private>
                </code>
                <input
                  key={entry.note ?? ''}
                  aria-label={`Note for ${reveal(entry.name)}`}
                  placeholder="Note"
                  maxLength={1000}
                  defaultValue={entry.note ?? ''}
                  disabled={disabled}
                  onBlur={(event) => {
                    const note = event.currentTarget.value.trim() || undefined;
                    if (note === entry.note) return;
                    const next = {
                      name: entry.name,
                      sha256: entry.sha256,
                      ...(note ? { note } : {}),
                    };
                    onChange((current) => addFiatEvidence(current, txid, next));
                  }}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${reveal(entry.name)}`}
                  title="Remove"
                  disabled={disabled}
                  onClick={() =>
                    onChange((current) => removeFiatEvidence(current, txid, entry.sha256))
                  }
                >
                  <X size={13} />
                </button>
              </span>
            ))}
            <label className="text-button fiat-evidence-add">
              Add file…
              <input
                type="file"
                className="visually-hidden"
                aria-label="Add evidence file"
                disabled={disabled}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void addEvidence(file);
                }}
              />
            </label>
            <span className="small muted">
              Only a fingerprint is kept; the file stays on your device.
            </span>
          </span>
        </span>
      )}
      {error && (
        <span role="alert" className="small warning">
          {error}
        </span>
      )}
    </span>
  );
}

/** "€3,000 paid · 6% premium · SEPA transfer", or undefined when nothing is recorded. */
export function fiatSummary(
  record: FiatRecord | undefined,
  direction: 'paid' | 'received',
  hideAmount = false,
): string | undefined {
  if (!record) return undefined;
  const parts: string[] = [];
  if (record.amount !== undefined)
    parts.push(
      `${hideAmount ? PRIVATE_MASK : new Intl.NumberFormat(undefined, { style: 'currency', currency: record.currency }).format(record.amount)} ${direction}`,
    );
  if (record.premiumPercent !== undefined) parts.push(`${record.premiumPercent}% premium`);
  if (record.method) parts.push(METHOD_NAMES[record.method]);
  const more = [
    record.feeAmount,
    record.tradeDate,
    record.externalRef,
    record.evidence?.length,
  ].filter((value) => value !== undefined).length;
  if (more) parts.push(`${more} more detail${more === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : undefined;
}

/** Fiat fields behind "Add trade details" for dense lists: a compact summary with an edit
 * action once something is recorded. */
export function CollapsedFiatFields({
  label,
  ...props
}: Parameters<typeof FiatFields>[0] & {
  /** Names the record in the accessible names of the add and edit actions. */
  label: string;
}) {
  const hidden = usePrivacyMode();
  const summary = fiatSummary(
    transactionFiat(props.workspace, props.txid),
    props.direction,
    hidden,
  );
  const [open, setOpen] = useState(false);
  const fieldsRef = useRef<HTMLSpanElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (open) fieldsRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    else toggleRef.current?.focus();
  }, [open]);
  const toggle = (next: boolean) => {
    moveFocus.current = true;
    setOpen(next);
  };
  if (open)
    return (
      <span className="fiat-disclosure" ref={fieldsRef}>
        <FiatFields {...props} />
        <button type="button" className="text-button" onClick={() => toggle(false)}>
          Done
        </button>
      </span>
    );
  return summary ? (
    <span className="fiat-summary">
      <span className="fiat-summary-text">{summary}</span>
      <button
        ref={toggleRef}
        type="button"
        className="icon-button"
        aria-label={`Edit trade details of ${label}`}
        title="Edit trade details"
        disabled={props.disabled}
        onClick={() => toggle(true)}
      >
        <Pencil size={13} />
      </button>
    </span>
  ) : (
    <button
      ref={toggleRef}
      type="button"
      className="text-button fiat-add"
      aria-label={`Add trade details to ${label}`}
      disabled={props.disabled}
      onClick={() => toggle(true)}
    >
      <Plus size={13} aria-hidden="true" /> Add trade details
    </button>
  );
}

/**
 * Fiat fields for a transaction in record details: shown for purchases (wallets receive
 * without spending) and sales (wallets pay outside outputs), not for moves between wallets.
 */
export function TransactionFiatFields({
  workspace,
  txid,
  prevouts,
  disabled,
  onChange,
  frame,
}: {
  workspace: Workspace;
  txid: string;
  prevouts?: PreviousOutputIndex;
  /** Wraps the fields in the caller's layout; nothing renders when they do not apply. */
  frame?: (fields: ReactNode) => ReactNode;
  disabled?: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
}) {
  const network = workspace.network;
  const definitions = workspace.wallets.definitions;
  const multisig = workspace.wallets.multisig;
  const addressSets = workspace.wallets.addressSets;
  const transactions = workspace.chainData.transactions;
  const scripts = useMemo(
    () => allWalletScripthashes({ network, wallets: { definitions, multisig, addressSets } }),
    [network, definitions, multisig, addressSets],
  );
  const index = useMemo(
    () => prevouts ?? indexPreviousOutputs({ network, transactions }),
    [prevouts, network, transactions],
  );
  const transaction = transactions[txid];
  const shape = useMemo(
    () =>
      transaction && scripts.size
        ? walletTransactionShape(transaction, {
            prevouts: index,
            scripthashes: scripts,
            evidence: createWalletOutputEvidenceResolver(network),
            network,
          })
        : undefined,
    [transaction, scripts, index, network],
  );
  const recorded = !!transactionFiat(workspace, txid);
  if (!shape || (!recorded && fiatReferenceSats(shape) === undefined)) return null;
  const fields = (
    <FiatFields
      workspace={workspace}
      txid={txid}
      direction={shape.ownInputs ? 'received' : 'paid'}
      referenceSats={fiatReferenceSats(shape)}
      disabled={disabled}
      onChange={onChange}
    />
  );
  return frame ? frame(fields) : fields;
}
