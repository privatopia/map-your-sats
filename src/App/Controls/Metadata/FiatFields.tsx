import { useId, useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { indexPreviousOutputs, type PreviousOutputIndex } from '../../../Core/ChainData';
import {
  allWalletScripthashes,
  fiatReferenceSats,
  walletTransactionShape,
} from '../../../Core/Workspace/Provenance/inheritance';
import { createWalletOutputEvidenceResolver } from '../../../Core/Workspace/Wallets/walletOutputEvidence';
import {
  addFiatEvidence,
  FIAT_FEE_CURRENCIES,
  FIAT_METHODS,
  fiatPrices,
  parseFeeAmount,
  parseFiatAmount,
  parsePremiumPercent,
  removeFiatEvidence,
  setTransactionFiat,
  sha256Hex,
  transactionFiat,
  type FiatChange,
  type FiatFeeCurrency,
  type FiatMethod,
} from '../../../Core/Workspace/Annotations/fiat';
import type { Workspace } from '../../../Core/Workspace/workspace';

const plain = (value: number | string | undefined) => (value === undefined ? '' : String(value));
const priceFormat = () =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  });

const METHOD_NAMES: Record<FiatMethod, string> = {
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
      const sha256 = await sha256Hex(await file.arrayBuffer());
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
      {input('amount', direction === 'paid' ? 'EUR paid' : 'EUR received', 'Not recorded')}
      {input('premiumPercent', 'Premium %', '—')}
      <span className="fiat-price" title="Derived from the recorded amount and the BTC moved">
        <span className="muted">€/BTC</span>{' '}
        {prices.price === undefined ? '—' : priceFormat().format(prices.price)}
        {prices.netPrice !== undefined && (
          <span className="small muted"> · incl. fee {priceFormat().format(prices.netPrice)}</span>
        )}
        {prices.marketPrice !== undefined && (
          <span className="small muted"> · market {priceFormat().format(prices.marketPrice)}</span>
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
                <span>{entry.name}</span>
                <code title={`SHA-256 ${entry.sha256}`}>{entry.sha256.slice(0, 12)}…</code>
                <input
                  key={entry.note ?? ''}
                  aria-label={`Note for ${entry.name}`}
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
                  aria-label={`Remove ${entry.name}`}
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
  const transactions = workspace.chainData.transactions;
  const scripts = useMemo(
    () => allWalletScripthashes({ network, wallets: { definitions } }),
    [network, definitions],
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
