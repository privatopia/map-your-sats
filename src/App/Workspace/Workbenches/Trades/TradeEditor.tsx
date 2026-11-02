import { useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowUpRight, Link2, Trash2, Unlink, X } from 'lucide-react';
import {
  FIAT_CURRENCIES,
  FIAT_METHODS,
  parseFeeAmount,
  parseFiatAmount,
  parsePremiumPercent,
  sha256HexOfFile,
  type FiatCurrency,
} from '../../../../Core/Workspace/Annotations/fiat';
import type { ProvenanceResult } from '../../../../Core/Workspace/Provenance/provenance';
import type { LedgerRow } from '../../../../Core/Workspace/Trades/ledger';
import {
  suggestTradeMatches,
  type MatchReason,
} from '../../../../Core/Workspace/Trades/tradeMatching';
import {
  linkTradeToTransaction,
  removeTrade,
  saveTrade,
  unlinkTrade,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import {
  MAX_TRADE_SATS,
  TRADE_KINDS,
  type Trade,
  type TradeFeeCurrency,
  type TradeKind,
} from '../../../../Core/Workspace/Trades/tradeRecords';
import type { TradeNames } from '../../../../Core/Workspace/Trades/tradeExports';
import type { Workspace } from '../../../../Core/Workspace/workspace';
import {
  KIND_NAMES,
  METHOD_NAMES,
  btc,
  btcInput,
  fiat,
  issueSummary,
  parseBtcAmount,
  percent,
} from './tradesView';

const REASON_TEXT: Record<MatchReason, string> = {
  txid: 'reported txid',
  address: 'address',
  amount: 'amount',
  time: 'time',
};

export interface TradeEditing {
  workspace: Workspace;
  provenance: ProvenanceResult | undefined;
  names: TradeNames;
  active: boolean;
  onChange: (update: (workspace: Workspace) => Workspace, group?: string) => void;
  onOpenRecord: (ids: string[]) => void;
}

type TextField = 'sats' | 'fiatAmount' | 'premiumPercent' | 'feeAmount' | 'externalRef' | 'note';

/** Editor for one trade, shown under its ledger row. Every change is one undoable edit. */
export function TradeEditor({
  row,
  editing,
  onClose,
}: {
  row: LedgerRow;
  editing: TradeEditing;
  onClose: () => void;
}) {
  const { workspace, provenance, names, active, onChange } = editing;
  const trade = row.trade;
  const [draft, setDraft] = useState<{ field: TextField; text: string }>();
  const [error, setError] = useState('');
  const [manualTxid, setManualTxid] = useState('');
  const headingId = useId();
  const disabled = !active;
  const update = (next: Partial<Trade>, group?: string) => {
    const changed = { ...trade, ...next };
    try {
      const apply = (current: Workspace) => {
        const latest = current.trades?.entries.find((entry) => entry.id === trade.id);
        return latest ? saveTrade(current, { ...latest, ...next }) : current;
      };
      // Validate against the current snapshot first so a rejected value reports here.
      saveTrade(workspace, changed);
      onChange(apply, group);
      setError('');
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error && !cause.message.startsWith('[')
          ? cause.message
          : 'Check this value.',
      );
      return false;
    }
  };
  const run = (change: (current: Workspace) => Workspace) => {
    try {
      change(workspace);
      onChange(change);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the trade.');
    }
  };
  const [feeChoice, setFeeChoice] = useState<TradeFeeCurrency>();
  const feeCurrency: TradeFeeCurrency =
    trade.feeCurrency ?? feeChoice ?? trade.fiatCurrency ?? 'EUR';
  const shown = (field: TextField): string => {
    switch (field) {
      case 'sats':
        return trade.sats === undefined ? '' : btcInput(trade.sats);
      case 'feeAmount':
        return trade.feeAmount === undefined
          ? ''
          : feeCurrency === 'BTC'
            ? btcInput(trade.feeAmount)
            : String(trade.feeAmount);
      default:
        return trade[field] === undefined ? '' : String(trade[field]);
    }
  };
  const parse = (field: TextField, text: string): Partial<Trade> => {
    switch (field) {
      case 'sats':
        return { sats: parseBtcAmount(text) };
      case 'fiatAmount': {
        const amount = parseFiatAmount(text);
        return {
          fiatAmount: amount,
          fiatCurrency: amount === undefined ? trade.fiatCurrency : (trade.fiatCurrency ?? 'EUR'),
        };
      }
      case 'premiumPercent':
        return { premiumPercent: parsePremiumPercent(text) };
      case 'feeAmount': {
        if (feeCurrency === 'BTC') {
          const sats = text.trim() ? parseBtcAmount(text) : undefined;
          if (sats !== undefined && sats > MAX_TRADE_SATS) throw new Error('Fee is too large.');
          return { feeAmount: sats, feeCurrency: sats === undefined ? undefined : 'BTC' };
        }
        const fee = parseFeeAmount(text, feeCurrency);
        return { feeAmount: fee, feeCurrency: fee === undefined ? undefined : feeCurrency };
      }
      default:
        return { [field]: text.trim() || undefined };
    }
  };
  const commit = (field: TextField, text: string) => {
    let change: Partial<Trade>;
    try {
      change = parse(field, text);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check this value.');
      return;
    }
    if (text === shown(field) || update(change, `trade:${trade.id}:${field}`)) setDraft(undefined);
  };
  const input = (field: TextField, label: string, placeholder = '', wide = false): ReactNode => (
    <label className={`trade-field${wide ? ' wide' : ''}`}>
      <span>{label}</span>
      <input
        aria-label={label}
        inputMode={field === 'externalRef' || field === 'note' ? 'text' : 'decimal'}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={field === 'note' ? 1000 : 200}
        aria-invalid={draft?.field === field && !!error}
        value={draft?.field === field ? draft.text : shown(field)}
        onFocus={() => setDraft({ field, text: shown(field) })}
        onChange={(event) => setDraft({ field, text: event.target.value })}
        onBlur={(event) => commit(field, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit(field, event.currentTarget.value);
          } else if (event.key === 'Escape') {
            setDraft(undefined);
            setError('');
          }
        }}
      />
    </label>
  );
  const date = trade.occurredAt?.slice(0, 10) ?? '';
  const time =
    trade.occurredAt && trade.occurredAt.length > 10
      ? new Date(Date.parse(trade.occurredAt)).toISOString().slice(11, 16)
      : '';
  const setDate = (nextDate: string, nextTime: string) => {
    if (!nextDate) return update({ occurredAt: undefined });
    update({
      occurredAt: nextTime ? new Date(`${nextDate}T${nextTime}:00Z`).toISOString() : nextDate,
    });
  };
  const parties = workspace.counterparties?.definitions ?? [];
  const partyName = (id: string) => names.counterparty(id) || 'Unnamed counterparty';
  const sortedParties = [...parties].sort((a, b) => partyName(a.id).localeCompare(partyName(b.id)));
  const counterparty = parties.find(
    (party) => party.id === (trade.counterpartyId ?? row.counterpartyId),
  );
  const accounts = workspace.trades?.venueAccounts ?? [];
  const holder = trade.accountId
    ? `account:${trade.accountId}`
    : trade.walletId
      ? `wallet:${trade.walletId}`
      : '';
  const matches = useMemo(
    () => (provenance && !trade.txid ? suggestTradeMatches(workspace, provenance, row) : []),
    [workspace, provenance, row, trade.txid],
  );
  const link = (txid: string) => run((current) => linkTradeToTransaction(current, trade.id, txid));
  const addEvidence = async (file: File) => {
    try {
      const sha256 = await sha256HexOfFile(file);
      const entry = { name: file.name.slice(0, 200) || 'Unnamed file', sha256 };
      const kept = (trade.evidence ?? []).filter((item) => item.sha256 !== sha256);
      update({ evidence: [...kept, entry] });
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? `Could not add the evidence file: ${cause.message}`
          : 'Could not add the evidence file.',
      );
    }
  };
  const derivedKind = !trade.kind && row.kind ? ` (${KIND_NAMES[row.kind]})` : '';
  return (
    <section className="trade-editor compact-controls" aria-labelledby={headingId}>
      <header className="trade-editor-header">
        <h3 id={headingId}>
          {row.kind ? KIND_NAMES[row.kind] : 'Trade'}
          {row.occurredAt ? ` on ${row.occurredAt.slice(0, 10)}` : ''}
        </h3>
        {row.issues.length > 0 && (
          <p className="trade-editor-issues small">
            <span className="trade-marker is-missing" aria-hidden="true">
              ?
            </span>{' '}
            {issueSummary(row)}
          </p>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Close editor"
          title="Close"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <div className="trade-editor-grid">
        <label className="trade-field">
          <span>Type</span>
          <select
            aria-label="Type"
            value={trade.kind ?? ''}
            disabled={disabled}
            onChange={(event) =>
              update({ kind: (event.target.value || undefined) as TradeKind | undefined })
            }
          >
            {trade.txid && <option value="">From the transaction{derivedKind}</option>}
            {!trade.txid && !trade.kind && <option value="">Not recorded</option>}
            {TRADE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_NAMES[kind]}
              </option>
            ))}
          </select>
        </label>
        <label className="trade-field">
          <span>Date</span>
          <input
            type="date"
            aria-label="Date"
            value={date}
            disabled={disabled}
            onChange={(event) => setDate(event.target.value, time)}
          />
        </label>
        <label className="trade-field">
          <span>Time (UTC)</span>
          <input
            type="time"
            aria-label="Time (UTC)"
            value={time}
            disabled={disabled || !date}
            onChange={(event) => setDate(date, event.target.value)}
          />
        </label>
        {input(
          'sats',
          'BTC',
          trade.txid && row.sats !== undefined
            ? `${btcInput(row.sats)} from transaction`
            : '0.00000000',
        )}
        <span className="trade-field trade-field-pair">
          {input('fiatAmount', row.kind === 'sell' ? 'Received' : 'Paid', 'Not recorded')}
          <select
            aria-label="Fiat currency"
            value={trade.fiatCurrency ?? 'EUR'}
            disabled={disabled}
            onChange={(event) => update({ fiatCurrency: event.target.value as FiatCurrency })}
          >
            {FIAT_CURRENCIES.map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </span>
        <span className="trade-field trade-field-pair">
          {input('feeAmount', 'Fee', 'None recorded')}
          <select
            aria-label="Fee currency"
            value={feeCurrency}
            disabled={disabled}
            onChange={(event) => {
              const next = event.target.value as TradeFeeCurrency;
              setFeeChoice(next);
              if (trade.feeAmount === undefined) return;
              // Bitcoin fees are kept in sats, so switching to or from BTC clears the amount.
              if ((next === 'BTC') !== (trade.feeCurrency === 'BTC'))
                update({ feeAmount: undefined, feeCurrency: undefined });
              else update({ feeCurrency: next });
            }}
          >
            {[...FIAT_CURRENCIES, 'BTC' as const].map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </span>
        {input(
          'premiumPercent',
          'Premium %',
          row.premiumSource === 'derived' ? `${percent(row.premiumPercent)} from market price` : '',
        )}
        <span className="trade-field trade-derived">
          <span>Price</span>
          <output>
            {row.price === undefined ? 'Unknown' : fiat(row.price, row.fiatCurrency, 0)}
            {row.premiumFiat !== undefined && (
              <small className="muted"> · premium {fiat(row.premiumFiat, row.fiatCurrency)}</small>
            )}
          </output>
        </span>
        <label className="trade-field">
          <span>Wallet or account</span>
          {trade.txid ? (
            <output>{names.holder(row) || 'Unknown'}</output>
          ) : (
            <select
              aria-label="Wallet or account"
              value={holder}
              disabled={disabled}
              onChange={(event) => {
                const [kind, id] = event.target.value.split(':');
                update({
                  accountId: kind === 'account' ? id : undefined,
                  walletId: kind === 'wallet' ? id : undefined,
                });
              }}
            >
              <option value="">Not recorded</option>
              {accounts.length > 0 && (
                <optgroup label="Venue accounts">
                  {accounts.map((account) => (
                    <option key={account.id} value={`account:${account.id}`}>
                      {names.account(account.id)}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Wallets">
                {workspace.wallets.definitions.map((wallet) => (
                  <option key={wallet.id} value={`wallet:${wallet.id}`}>
                    {wallet.name}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
        </label>
        <label className="trade-field">
          <span>Counterparty</span>
          <select
            aria-label="Counterparty"
            value={trade.counterpartyId ?? ''}
            disabled={disabled}
            onChange={(event) => update({ counterpartyId: event.target.value || undefined })}
          >
            <option value="">
              {row.counterpartyId && !trade.counterpartyId
                ? `${partyName(row.counterpartyId)} (from the transaction)`
                : 'Not recorded'}
            </option>
            {sortedParties.map((party) => (
              <option key={party.id} value={party.id}>
                {partyName(party.id)}
              </option>
            ))}
          </select>
        </label>
        {counterparty?.rampKind === 'p2p-online' && (
          <label className="trade-field">
            <span>Trade partner</span>
            <select
              aria-label="Trade partner"
              value={trade.partnerId ?? ''}
              disabled={disabled}
              onChange={(event) => update({ partnerId: event.target.value || undefined })}
            >
              <option value="">Not recorded</option>
              {sortedParties
                .filter((party) => party.id !== counterparty.id)
                .map((party) => (
                  <option key={party.id} value={party.id}>
                    {partyName(party.id)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="trade-field">
          <span>Payment account</span>
          <select
            aria-label="Payment account"
            value={trade.paymentAccountId ?? ''}
            disabled={disabled}
            onChange={(event) => update({ paymentAccountId: event.target.value || undefined })}
          >
            <option value="">Not recorded</option>
            {(workspace.trades?.paymentAccounts ?? []).map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
                {account.ibanLast4 ? ` ··${account.ibanLast4}` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="trade-field">
          <span>Method</span>
          <select
            aria-label="Method"
            value={trade.method ?? ''}
            disabled={disabled}
            onChange={(event) =>
              update({ method: (event.target.value || undefined) as Trade['method'] })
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
        {input('externalRef', 'Reference', 'Order or withdrawal ID')}
        {input('note', 'Note', '', true)}
      </div>
      <div className="trade-editor-row" role="group" aria-label="Evidence">
        <span className="trade-editor-label">Evidence</span>
        {(trade.evidence ?? []).map((entry) => (
          <span key={entry.sha256} className="trade-evidence">
            {entry.name} <code title={`SHA-256 ${entry.sha256}`}>{entry.sha256.slice(0, 12)}…</code>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${entry.name}`}
              title="Remove"
              disabled={disabled}
              onClick={() =>
                update({ evidence: trade.evidence!.filter((item) => item.sha256 !== entry.sha256) })
              }
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <label className="text-button">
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
      </div>
      <div className="trade-editor-row trade-link" role="group" aria-label="Transaction link">
        <span className="trade-editor-label">Transaction</span>
        {trade.txid ? (
          <>
            <code title={trade.txid}>{trade.txid.slice(0, 16)}…</code>
            <button
              type="button"
              disabled={disabled}
              onClick={() => editing.onOpenRecord([`tx:${trade.txid}`])}
            >
              <ArrowUpRight size={13} aria-hidden="true" /> Show in Graph
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                run((current) =>
                  unlinkTrade(current, trade.id, {
                    kind: row.kind,
                    sats: row.sats,
                    occurredAt: row.occurredAt,
                  }),
                )
              }
            >
              <Unlink size={13} aria-hidden="true" /> Unlink
            </button>
          </>
        ) : (
          <>
            {matches.length ? (
              <ul className="trade-matches" aria-label="Suggested transactions">
                {matches.map((match) => (
                  <li key={match.txid}>
                    <code title={match.txid}>{match.txid.slice(0, 12)}…</code>
                    <span>{btc(match.sats)} BTC</span>
                    <span className="muted">
                      {match.time ? new Date(match.time).toISOString().slice(0, 10) : 'Unconfirmed'}
                    </span>
                    <span className="small muted">
                      Matches {match.reasons.map((reason) => REASON_TEXT[reason]).join(', ')}
                    </span>
                    <button type="button" disabled={disabled} onClick={() => link(match.txid)}>
                      <Link2 size={13} aria-hidden="true" /> Link
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="small muted">
                {provenance
                  ? 'No matching transaction found in your wallets.'
                  : 'Add wallets to find matching transactions.'}
              </span>
            )}
            <form
              className="trade-manual-link"
              onSubmit={(event) => {
                event.preventDefault();
                const txid = manualTxid.trim().toLowerCase();
                if (!/^[0-9a-f]{64}$/.test(txid)) {
                  setError('Enter a 64-character transaction ID.');
                  return;
                }
                link(txid);
                setManualTxid('');
              }}
            >
              <input
                aria-label="Transaction ID to link"
                placeholder="Transaction ID"
                value={manualTxid}
                disabled={disabled}
                onChange={(event) => setManualTxid(event.target.value)}
              />
              <button type="submit" disabled={disabled || !manualTxid.trim()}>
                Link
              </button>
            </form>
          </>
        )}
      </div>
      <footer className="trade-editor-footer">
        {error && (
          <span role="alert" className="small warning">
            {error}
          </span>
        )}
        <button
          type="button"
          className="danger-text"
          disabled={disabled}
          onClick={() => {
            onChange((current) => removeTrade(current, trade.id));
            onClose();
          }}
        >
          <Trash2 size={13} aria-hidden="true" /> Delete trade
        </button>
      </footer>
    </section>
  );
}
