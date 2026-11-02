import { useMemo, useState, type ReactNode } from 'react';
import { indexPreviousOutputs, type PreviousOutputIndex } from '../../../Core/ChainData';
import {
  allWalletScripthashes,
  fiatReferenceSats,
  walletTransactionShape,
} from '../../../Core/Workspace/Provenance/inheritance';
import { createWalletOutputEvidenceResolver } from '../../../Core/Workspace/Wallets/walletOutputEvidence';
import {
  fiatPricePerBtc,
  parseFiatAmount,
  parsePremiumPercent,
  setTransactionFiat,
  transactionFiat,
} from '../../../Core/Workspace/Annotations/fiat';
import type { Workspace } from '../../../Core/Workspace/workspace';

const plain = (value: number | undefined) => (value === undefined ? '' : String(value));
const priceFormat = () =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  });

/** Editable fiat value and premium of one purchase or sale, with the derived price per BTC. */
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
  const [draft, setDraft] = useState<{ field: 'amount' | 'premiumPercent'; text: string }>();
  const [error, setError] = useState('');
  const price = fiatPricePerBtc(record?.amount, referenceSats);
  const commit = (field: 'amount' | 'premiumPercent', text: string) => {
    try {
      const value = field === 'amount' ? parseFiatAmount(text) : parsePremiumPercent(text);
      if (value !== record?.[field]) {
        const update = (current: Workspace) =>
          setTransactionFiat(current, txid, { [field]: value });
        update(workspace);
        onChange(update, `fiat:${txid}:${field}`);
      }
      setError('');
      setDraft(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check this value.');
    }
  };
  const input = (field: 'amount' | 'premiumPercent', label: string, placeholder: string) => (
    <label className="fiat-field">
      <span>{label}</span>
      <input
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        disabled={disabled}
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
  return (
    <span className="fiat-fields" role="group" aria-label="Fiat value">
      {input('amount', direction === 'paid' ? 'EUR paid' : 'EUR received', 'Not recorded')}
      {input('premiumPercent', 'Premium %', '—')}
      <span className="fiat-price" title="Derived from the recorded amount and the BTC moved">
        <span className="muted">€/BTC</span>{' '}
        {price === undefined ? '—' : priceFormat().format(price)}
      </span>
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
