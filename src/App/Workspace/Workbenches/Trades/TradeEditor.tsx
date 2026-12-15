import { useTranslation, useLocale } from '../../../i18n';
import { isFiatMovement, isBtcCredit } from '../../../../Core/Workspace/Trades/tradeKinds';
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
import { currentCreditGross } from '../../../../Core/Workspace/Trades/ledgerLots';
import {
  suggestTradeMatches,
  type MatchReason,
} from '../../../../Core/Workspace/Trades/tradeMatching';
import {
  pairVenueTransfers,
  unpairVenueTransfer,
  linkTradeToTransaction,
  removeTrade,
  saveTrade,
  unlinkTrade,
} from '../../../../Core/Workspace/Trades/tradeEdits';
import { venueTransferChoices } from '../../../../Core/Workspace/Trades/venueTransferMatching';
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
  btcInput,
  displayDay,
  numberInput,
  issueSummary,
  parseBtcAmount,
  percent,
} from './tradesView';
import { useTradesFormat } from './useTradesFormat';
import { bitcoinWalletViews } from '../../../../Core/Workspace/Wallets/walletKinds';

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

type TextField =
  | 'sats'
  | 'fiatAmount'
  | 'creditBasisEur'
  | 'eurValue'
  | 'premiumPercent'
  | 'feeAmount'
  | 'externalRef'
  | 'note';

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
  const locale = useLocale();
  const t = useTranslation();
  // Amounts, names and identifiers below are masked while privacy mode is on.
  const { btc, fiat, privateText } = useTradesFormat();
  const { workspace, provenance, names, active, onChange } = editing;
  const trade = row.trade;
  const [draft, setDraft] = useState<{ field: TextField; text: string }>();
  const [error, setError] = useState('');
  const [manualTxid, setManualTxid] = useState('');
  const [peerId, setPeerId] = useState('');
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
          : t('Check this value.'),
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
      setError(cause instanceof Error ? cause.message : t('Could not change the trade.'));
    }
  };
  const [feeChoice, setFeeChoice] = useState<TradeFeeCurrency>();
  const feeCurrency: TradeFeeCurrency =
    trade.feeCurrency ?? feeChoice ?? trade.fiatCurrency ?? 'EUR';
  const shown = (field: TextField): string => {
    switch (field) {
      case 'sats':
        return trade.sats === undefined ? '' : btcInput(trade.sats, locale);
      case 'feeAmount':
        return trade.feeAmount === undefined
          ? ''
          : feeCurrency === 'BTC'
            ? btcInput(trade.feeAmount, locale)
            : numberInput(trade.feeAmount, locale);
      default:
        const value = trade[field];
        return typeof value === 'number' ? numberInput(value, locale) : (value ?? '');
    }
  };
  const parse = (field: TextField, text: string): Partial<Trade> => {
    switch (field) {
      case 'sats':
        return { sats: parseBtcAmount(text) };
      // A EUR value typed here is the user's own entry, like an answered EUR question. It covers
      // the credit's current gross receipt, fee bookings tied to it included.
      case 'creditBasisEur': {
        const creditBasisEur = parseFiatAmount(text);
        return {
          creditBasisEur,
          creditBasisSats:
            creditBasisEur === undefined
              ? undefined
              : currentCreditGross(workspace, provenance, trade.id),
          fiatAmountSource: creditBasisEur === undefined ? undefined : 'entered',
        };
      }
      case 'eurValue': {
        const eurValue = parseFiatAmount(text);
        return { eurValue, fiatAmountSource: eurValue === undefined ? undefined : 'entered' };
      }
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
      setError(cause instanceof Error ? cause.message : t('Check this value.'));
      return;
    }
    if (text === shown(field) || update(change, `trade:${trade.id}:${field}`)) setDraft(undefined);
  };
  const input = (field: TextField, label: string, placeholder = '', wide = false): ReactNode => (
    <label className={`trade-field${wide ? ' wide' : ''}`}>
      <span>{t(label)}</span>
      <input
        aria-label={t(label)}
        inputMode={field === 'externalRef' || field === 'note' ? 'text' : 'decimal'}
        data-private-field
        placeholder={t(placeholder)}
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
  const instant =
    trade.occurredAt && trade.occurredAt.length > 10
      ? new Date(trade.occurredAt).toISOString()
      : undefined;
  const date = (instant ?? trade.occurredAt)?.slice(0, 10) ?? '';
  const time = instant?.slice(11, -1) ?? '';
  const setDate = (nextDate: string, nextTime: string) => {
    if (!nextDate) return update({ occurredAt: undefined });
    update({
      occurredAt: nextTime ? new Date(`${nextDate}T${nextTime}Z`).toISOString() : nextDate,
    });
  };
  const parties = workspace.counterparties?.definitions ?? [];
  const sortName = (id: string) => names.counterparty(id) || t('Unnamed counterparty');
  const partyName = (id: string) =>
    privateText(names.counterparty(id)) || t('Unnamed counterparty');
  const sortedParties = [...parties].sort((a, b) => sortName(a.id).localeCompare(sortName(b.id)));
  const counterparty = parties.find(
    (party) => party.id === (trade.counterpartyId ?? row.counterpartyId),
  );
  const accounts = workspace.trades?.venueAccounts ?? [];
  const paired =
    row.transferPeerId &&
    workspace.trades?.entries.find((entry) => entry.id === row.transferPeerId);
  const candidates = useMemo(() => venueTransferChoices(workspace, trade), [trade, workspace]);
  const nearbyCount = candidates.filter((choice) => choice.nearby).length;
  const describeTransfer = (entry: Trade) => {
    const withdrawal = entry.kind === 'withdrawal' ? entry : trade;
    const deposit = entry.kind === 'deposit' ? entry : trade;
    return [
      privateText(names.account(entry.accountId)),
      entry.occurredAt,
      btc(entry.sats, locale) + ' BTC',
      withdrawal.sats !== deposit.sats &&
        t('Received {amount} BTC after the recorded fee of {fee} BTC', {
          amount: btc(deposit.sats, locale),
          fee: btc(withdrawal.feeAmount, locale),
        }),
      privateText(entry.externalRef || entry.id),
    ]
      .filter(Boolean)
      .join(' · ');
  };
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
          ? t('Could not add the evidence file: {reason}', { reason: t(cause.message) })
          : t('Could not add the evidence file.'),
      );
    }
  };
  const fiatOnly = isFiatMovement(row.kind);
  const credit = isBtcCredit(row.kind);
  const derivedKind = !trade.kind && row.kind ? ` (${t(KIND_NAMES[row.kind])})` : '';
  return (
    <section className="trade-editor compact-controls" aria-labelledby={headingId}>
      <header className="trade-editor-header">
        <h3 id={headingId}>
          {row.kind ? t(KIND_NAMES[row.kind]) : t('Trade')}
          {row.occurredAt ? ' ' + t('on {date}', { date: displayDay(row.occurredAt, locale) }) : ''}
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
          aria-label={t('Close editor')}
          title={t('Close')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <div className="trade-editor-grid">
        <label className="trade-field">
          <span>{t('Type')}</span>
          <select
            aria-label={t('Type')}
            value={trade.kind ?? ''}
            disabled={disabled}
            onChange={(event) => {
              const kind = (event.target.value || undefined) as TradeKind | undefined;
              if (trade.creditBasisEur !== undefined && !isBtcCredit(kind)) {
                setError(t('Clear the credit acquisition basis before changing the type.'));
                return;
              }
              if (isFiatMovement(kind)) {
                if (!trade.fiatAmount) {
                  setError('Enter the fiat amount before choosing this type.');
                  return;
                }
                if (trade.sats || trade.feeCurrency === 'BTC' || trade.txid) {
                  setError(
                    'Remove the BTC amount, BTC fee and transaction link before choosing a fiat movement.',
                  );
                  return;
                }
                update({ kind, sats: 0, fiatCurrency: trade.fiatCurrency ?? 'EUR' });
              } else update({ kind, ...(fiatOnly && { sats: undefined }) });
            }}
          >
            {trade.txid && (
              <option value="">
                {t('From the transaction')}
                {derivedKind}
              </option>
            )}
            {!trade.txid && !trade.kind && <option value="">{t('Not recorded')}</option>}
            {TRADE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(KIND_NAMES[kind])}
              </option>
            ))}
          </select>
        </label>
        <label className="trade-field">
          <span>{t('Date')}</span>
          <input
            type="date"
            aria-label={t('Date')}
            value={date}
            disabled={disabled}
            onChange={(event) => setDate(event.target.value, time)}
          />
        </label>
        <label className="trade-field">
          <span>{t('Time (UTC)')}</span>
          <input
            type="time"
            step="0.001"
            aria-label={t('Time (UTC)')}
            value={time}
            disabled={disabled || !date}
            onChange={(event) => setDate(date, event.target.value)}
          />
        </label>
        {!fiatOnly &&
          input(
            'sats',
            credit ? t('BTC credited after fees') : 'BTC',
            trade.txid && row.sats !== undefined
              ? t('{amount} from transaction', {
                  amount: privateText(btcInput(row.sats, locale)),
                })
              : btcInput(0, locale),
          )}
        {credit && (
          <div className="trade-field">
            {input('creditBasisEur', t('Acquisition basis (EUR)'), t('Unknown'))}
            <small className="muted">
              {t(
                'Total for the full credit before any BTC fee, including applicable acquisition fees. Leave blank if unknown.',
              )}
            </small>
          </div>
        )}
        {!credit && (
          <span className="trade-field trade-field-pair">
            {input(
              'fiatAmount',
              fiatOnly ? t('Fiat amount') : row.kind === 'sell' ? t('Received') : t('Paid'),
              'Not recorded',
            )}
            <select
              aria-label={t('Fiat currency')}
              value={trade.fiatCurrency ?? 'EUR'}
              disabled={disabled}
              onChange={(event) => update({ fiatCurrency: event.target.value as FiatCurrency })}
            >
              {FIAT_CURRENCIES.map((currency) => (
                <option key={currency}>{currency}</option>
              ))}
            </select>
          </span>
        )}
        {(row.kind === 'buy' || row.kind === 'sell') &&
          trade.fiatAmount !== undefined &&
          (trade.fiatCurrency ?? 'EUR') !== 'EUR' && (
            <div className="trade-field">
              {input('eurValue', t('Value in EUR'), t('Not confirmed'))}
              {trade.fiatAmountSource === 'market-price' && (
                <small className="muted">{t('market price')}</small>
              )}
            </div>
          )}
        <span className="trade-field trade-field-pair">
          {input('feeAmount', 'Fee', 'None recorded')}
          <select
            aria-label={t('Fee currency')}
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
            {(fiatOnly ? FIAT_CURRENCIES : [...FIAT_CURRENCIES, 'BTC' as const]).map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </span>
        {!fiatOnly && !credit && (
          <>
            {' '}
            {input(
              'premiumPercent',
              'Premium %',
              row.premiumSource === 'derived'
                ? t('{amount} from market price', { amount: percent(row.premiumPercent, locale) })
                : '',
            )}
            <span className="trade-field trade-derived">
              <span>{t('Price')}</span>
              <output>
                {row.price === undefined
                  ? t('Unknown')
                  : fiat(row.price, row.fiatCurrency, 0, locale)}
                {row.premiumFiat !== undefined && (
                  <small className="muted">
                    {' '}
                    {t('· premium') + ' '}
                    {fiat(row.premiumFiat, row.fiatCurrency, undefined, locale)}
                  </small>
                )}
              </output>
            </span>
          </>
        )}
        <label className="trade-field">
          <span>{t('Wallet or account')}</span>
          {trade.txid ? (
            <output>{privateText(names.holder(row)) || t('Unknown')}</output>
          ) : (
            <select
              aria-label={t('Wallet or account')}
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
              <option value="">{t('Not recorded')}</option>
              {accounts.length > 0 && (
                <optgroup label={t('Venue accounts')}>
                  {accounts.map((account) => (
                    <option key={account.id} value={`account:${account.id}`}>
                      {privateText(names.account(account.id))}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Wallets">
                {bitcoinWalletViews(workspace.wallets).map((wallet) => (
                  <option key={wallet.id} value={`wallet:${wallet.id}`}>
                    {privateText(wallet.name)}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
        </label>
        {trade.accountId &&
          !trade.txid &&
          !paired &&
          (row.kind === 'withdrawal' || row.kind === 'deposit') && (
            <label className="trade-field">
              <span>{row.kind === 'withdrawal' ? t('Receiving wallet') : t('Sending wallet')}</span>
              <select
                disabled={disabled}
                value={trade.walletId ?? ''}
                onChange={(event) => update({ walletId: event.target.value || undefined })}
              >
                <option value="">{t('Choose wallet or link transaction')}</option>
                {bitcoinWalletViews(workspace.wallets).map((wallet) => (
                  <option key={wallet.id} value={wallet.id}>
                    {privateText(wallet.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        {trade.skipAutomaticTransfer && !paired && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => update({ skipAutomaticTransfer: undefined })}
          >
            {t('Allow automatic transfer matching')}
          </button>
        )}
        {(paired || candidates.length > 0) && (
          <div className="trade-field wide">
            {paired ? (
              <>
                <span>
                  {t(
                    trade.pairedTransferId
                      ? 'Direct venue transfer'
                      : 'Automatically matched from the statements',
                  )}
                </span>
                <output>{describeTransfer(paired)}</output>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    trade.pairedTransferId
                      ? run((current) => unpairVenueTransfer(current, trade.id))
                      : update({ skipAutomaticTransfer: true })
                  }
                >
                  {t('Unlink venue transfer')}
                </button>
              </>
            ) : (
              <>
                <label>
                  <span>{t('Direct venue transfer')}</span>
                  {nearbyCount > 0 && (
                    <small>
                      {t(
                        nearbyCount === 1
                          ? '{account}, {date}: the amount matches within 72 hours. Check both statements.'
                          : 'Several bookings match the amount within 72 hours. Check which one belongs to this transfer.',
                        {
                          account: privateText(names.account(candidates[0].entry.accountId)),
                          date: candidates[0].entry.occurredAt ?? '',
                        },
                      )}
                    </small>
                  )}
                  <select
                    aria-label={t('Direct venue transfer')}
                    value={candidates.some(({ entry }) => entry.id === peerId) ? peerId : ''}
                    disabled={disabled}
                    onChange={(event) => setPeerId(event.target.value)}
                  >
                    <option value="">{t('Choose the corresponding booking')}</option>
                    {[true, false].map((nearby) => {
                      const choices = candidates.filter((choice) => choice.nearby === nearby);
                      return (
                        choices.length > 0 && (
                          <optgroup
                            key={String(nearby)}
                            label={t(nearby ? 'Within 72 hours' : 'Other matching bookings')}
                          >
                            {choices.map(({ entry }) => (
                              <option key={entry.id} value={entry.id}>
                                {describeTransfer(entry)}
                              </option>
                            ))}
                          </optgroup>
                        )
                      );
                    })}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={disabled || !candidates.some(({ entry }) => entry.id === peerId)}
                  onClick={() => run((current) => pairVenueTransfers(current, trade.id, peerId))}
                >
                  {t('Confirm direct transfer')}
                </button>
              </>
            )}
          </div>
        )}
        <label className="trade-field">
          <span>{t('Counterparty')}</span>
          <select
            aria-label={t('Counterparty')}
            value={trade.counterpartyId ?? ''}
            disabled={disabled}
            onChange={(event) => update({ counterpartyId: event.target.value || undefined })}
          >
            <option value="">
              {row.counterpartyId && !trade.counterpartyId
                ? t('{name} (from the transaction)', { name: partyName(row.counterpartyId) })
                : t('Not recorded')}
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
            <span>{t('Trade partner')}</span>
            <select
              aria-label={t('Trade partner')}
              value={trade.partnerId ?? ''}
              disabled={disabled}
              onChange={(event) => update({ partnerId: event.target.value || undefined })}
            >
              <option value="">{t('Not recorded')}</option>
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
          <span>
            {t('Payment account')}
            {trade.reportedBankLast4 && (
              <small>
                {' '}
                ·{' '}
                {t('Reported bank ending {suffix}', {
                  suffix: privateText(trade.reportedBankLast4),
                })}
              </small>
            )}
          </span>
          <select
            aria-label={t('Payment account')}
            value={trade.paymentAccountId ?? ''}
            disabled={disabled}
            onChange={(event) => update({ paymentAccountId: event.target.value || undefined })}
          >
            <option value="">{t('Not recorded')}</option>
            {(workspace.trades?.paymentAccounts ?? []).map((account) => (
              <option key={account.id} value={account.id}>
                {privateText(account.name)}
                {account.ibanLast4 ? ` ··${privateText(account.ibanLast4)}` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="trade-field">
          <span>{t('Method')}</span>
          <select
            aria-label={t('Method')}
            value={trade.method ?? ''}
            disabled={disabled}
            onChange={(event) =>
              update({ method: (event.target.value || undefined) as Trade['method'] })
            }
          >
            <option value="">{t('Not recorded')}</option>
            {FIAT_METHODS.map((method) => (
              <option key={method} value={method}>
                {t(METHOD_NAMES[method])}
              </option>
            ))}
          </select>
        </label>
        {input('externalRef', 'Reference', 'Order or withdrawal ID')}
        {input('note', 'Note', '', true)}
      </div>
      <div className="trade-editor-row" role="group" aria-label={t('Evidence')}>
        <span className="trade-editor-label">{t('Evidence')}</span>
        {(trade.evidence ?? []).map((entry) => (
          <span key={entry.sha256} className="trade-evidence">
            {privateText(entry.name)}{' '}
            <code title={privateText(`SHA-256 ${entry.sha256}`)}>
              {privateText(entry.sha256.slice(0, 12) + '…')}
            </code>
            <button
              type="button"
              className="icon-button"
              aria-label={t('Remove {name}', { name: privateText(entry.name) })}
              title={t('Remove')}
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
          {t('Add file…')}
          <input
            type="file"
            className="visually-hidden"
            aria-label={t('Add evidence file')}
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void addEvidence(file);
            }}
          />
        </label>
        <span className="small muted">
          {t('Only a fingerprint is kept; the file stays on your device.')}
        </span>
      </div>
      {!fiatOnly && !paired && (!credit || trade.txid) && (
        <div
          className="trade-editor-row trade-link"
          role="group"
          aria-label={t('Transaction link')}
        >
          <span className="trade-editor-label">{t('Transaction')}</span>
          {trade.txid ? (
            <>
              <code title={privateText(trade.txid)}>
                {privateText(trade.txid.slice(0, 16) + '…')}
              </code>
              <button
                type="button"
                disabled={disabled}
                onClick={() => editing.onOpenRecord([`tx:${trade.txid}`])}
              >
                <ArrowUpRight size={13} aria-hidden="true" />
                {' ' + t('Show in Graph')}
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
                <Unlink size={13} aria-hidden="true" />
                {' ' + t('Unlink')}
              </button>
            </>
          ) : (
            <>
              {matches.length ? (
                <ul className="trade-matches" aria-label={t('Suggested transactions')}>
                  {matches.map((match) => (
                    <li key={match.txid}>
                      <code title={privateText(match.txid)}>
                        {privateText(match.txid.slice(0, 12) + '…')}
                      </code>
                      <span>{btc(match.sats, locale)} BTC</span>
                      <span className="muted">
                        {match.time
                          ? new Date(match.time).toISOString().slice(0, 10)
                          : t('Unconfirmed')}
                      </span>
                      <span className="small muted">
                        {t('Matches') + ' '}
                        {match.reasons.map((reason) => t(REASON_TEXT[reason])).join(', ')}
                      </span>
                      <button type="button" disabled={disabled} onClick={() => link(match.txid)}>
                        <Link2 size={13} aria-hidden="true" />
                        {' ' + t('Link')}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="small muted">
                  {provenance
                    ? t('No matching transaction found in your wallets.')
                    : t('Add wallets to find matching transactions.')}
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
                  aria-label={t('Transaction ID to link')}
                  placeholder={t('Transaction ID')}
                  value={manualTxid}
                  disabled={disabled}
                  onChange={(event) => setManualTxid(event.target.value)}
                />
                <button type="submit" disabled={disabled || !manualTxid.trim()}>
                  {t('Link')}
                </button>
              </form>
            </>
          )}
        </div>
      )}
      <footer className="trade-editor-footer">
        {error && (
          <span role="alert" className="small warning">
            {t(error)}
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
          <Trash2 size={13} aria-hidden="true" />
          {' ' + t('Delete trade')}
        </button>
      </footer>
    </section>
  );
}
