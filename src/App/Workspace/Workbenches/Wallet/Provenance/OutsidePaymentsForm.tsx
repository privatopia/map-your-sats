import { useId, useState } from 'react';
import { P2P_PLATFORMS } from '../../../../../Core/Workspace/Counterparties/rampProfiles';
import {
  checkFiatPayment,
  type FiatPaymentInput,
} from '../../../../../Core/Workspace/FiatPayments/fiatPaymentEdits';
import {
  FIAT_CURRENCIES,
  MAX_FIAT_PAYMENT_NOTE,
  MAX_FIAT_PAYMENT_PLATFORM,
  type FiatCurrency,
  type FiatPayment,
  type FiatPaymentDirection,
} from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { Modal } from '../../../../Dialogs/Modal';
import { useTranslation } from '../../../../i18n';
import { counterpartyName } from './provenanceView';
import { readerMessage } from './OutsidePaymentsText';

/** Today's calendar date on this device. */
function today() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Platform names offered while typing; any other name is allowed. */
export const PLATFORM_SUGGESTIONS = [...P2P_PLATFORMS, 'Bisq Easy', 'Bisq 1'];

/**
 * Reads an amount typed with a decimal point or comma ("1.250,50", "1,250.50", "500"). With both
 * marks the last one is the decimal mark. With one kind only, a mark used several times, or once
 * before exactly three digits, groups thousands ("1.250.000", "1,000").
 */
export function parseTypedAmount(text: string): number {
  const cleaned = text.replace(/[\s'\u00a0]/g, '');
  if (!/^\d[\d.,]*$/.test(cleaned)) return Number.NaN;
  const commas = (cleaned.match(/,/g) ?? []).length;
  const dots = (cleaned.match(/\./g) ?? []).length;
  if (!commas && !dots) return Number(cleaned);
  const decimalAt = Math.max(cleaned.lastIndexOf(','), cleaned.lastIndexOf('.'));
  const decimals = cleaned.length - decimalAt - 1;
  if (!commas || !dots) {
    const count = commas || dots;
    if (count > 1 || decimals === 3) return Number(cleaned.replace(/[.,]/g, ''));
  }
  const whole = cleaned.slice(0, decimalAt).replace(/[.,]/g, '');
  return Number(`${whole}.${cleaned.slice(decimalAt + 1)}`);
}

/** The counterparties a payment can name, by name. */
export function counterpartyOptions(workspace: Workspace) {
  return (workspace.counterparties?.definitions ?? [])
    .filter((party) => party.rampKind !== 'own-account')
    .map((party) => ({
      id: party.id,
      name: counterpartyName(workspace, party.id),
      platform: party.platform,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The "Add payment" form, also used to change a payment. While a payment is matched its date,
 * amount, currency and direction are locked: the trade was made from them.
 */
export function OutsidePaymentForm({
  workspace,
  payment,
  onSave,
  onClose,
}: {
  workspace: Workspace;
  /** The payment to change; absent for a new one. */
  payment?: FiatPayment;
  /** Saves the input; a thrown error keeps the form open with the message. */
  onSave: (input: FiatPaymentInput) => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  const id = useId();
  const locked = payment?.status === 'matched';
  const [date, setDate] = useState(() => payment?.date ?? today());
  const [amount, setAmount] = useState(payment ? String(payment.amount) : '');
  const [currency, setCurrency] = useState<FiatCurrency>(payment?.currency ?? 'EUR');
  const [direction, setDirection] = useState<FiatPaymentDirection>(payment?.direction ?? 'paid');
  const [platform, setPlatform] = useState(payment?.platform ?? '');
  const [counterpartyId, setCounterpartyId] = useState(payment?.counterpartyId ?? '');
  const [note, setNote] = useState(payment?.note ?? '');
  const [error, setError] = useState('');
  const parties = counterpartyOptions(workspace);

  function save() {
    const input: FiatPaymentInput = {
      date: date.trim(),
      amount: parseTypedAmount(amount),
      currency,
      direction,
      platform: platform.trim() || undefined,
      counterpartyId: counterpartyId || undefined,
      note: note.trim() || undefined,
    };
    try {
      checkFiatPayment(input);
      onSave(input);
    } catch (cause) {
      setError(readerMessage(t, cause instanceof Error ? cause.message : 'Could not save.'));
      return;
    }
    onClose();
  }

  return (
    <Modal
      title={t(payment ? 'Change payment' : 'Add payment')}
      onClose={onClose}
      className="outside-payment-form"
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className="small muted">
          {t(
            'A payment you made or received in fiat for bitcoin outside an exchange, such as a bank transfer to a P2P seller.',
          )}
        </p>
        {locked && (
          <p className="small muted">
            {t('Undo the match before changing the date, amount, currency or direction.')}
          </p>
        )}
        <div className="outside-payment-fields">
          <label>
            {t('Date')}
            <input
              type="date"
              value={date.slice(0, 10)}
              disabled={locked}
              required
              data-autofocus
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            {t('Amount')}
            <input
              inputMode="decimal"
              value={amount}
              disabled={locked}
              required
              placeholder="500.00"
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <label>
            {t('Currency')}
            <select
              value={currency}
              disabled={locked}
              onChange={(event) => setCurrency(event.target.value as FiatCurrency)}
            >
              {FIAT_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="outside-payment-direction" disabled={locked}>
            <legend>{t('Direction')}</legend>
            <label>
              <input
                type="radio"
                name={`${id}-direction`}
                checked={direction === 'paid'}
                onChange={() => setDirection('paid')}
              />{' '}
              {t('I paid (a purchase)')}
            </label>
            <label>
              <input
                type="radio"
                name={`${id}-direction`}
                checked={direction === 'received'}
                onChange={() => setDirection('received')}
              />{' '}
              {t('I was paid (a sale)')}
            </label>
          </fieldset>
          <label>
            {t('Platform')}
            <input
              list={`${id}-platforms`}
              value={platform}
              maxLength={MAX_FIAT_PAYMENT_PLATFORM}
              placeholder={t('Optional, such as RoboSats')}
              onChange={(event) => setPlatform(event.target.value)}
            />
            <datalist id={`${id}-platforms`}>
              {PLATFORM_SUGGESTIONS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          {parties.length > 0 && (
            <label>
              {t('Counterparty')}
              <select
                value={counterpartyId}
                onChange={(event) => {
                  const chosen = parties.find((party) => party.id === event.target.value);
                  setCounterpartyId(event.target.value);
                  if (chosen?.platform && !platform.trim()) setPlatform(chosen.platform);
                }}
              >
                <option value="">{t('None')}</option>
                {parties.map((party) => (
                  <option key={party.id} value={party.id}>
                    {party.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="outside-payment-note">
            {t('Note')}
            <textarea
              value={note}
              rows={2}
              maxLength={MAX_FIAT_PAYMENT_NOTE}
              placeholder={t('Optional, such as the person or the trade')}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="primary">
            {t(payment ? 'Save' : 'Add payment')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
