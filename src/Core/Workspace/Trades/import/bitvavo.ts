import type { TradeDraftKind, TradeImporter } from '../tradeDraft';
import { fiatCurrency, parseCents, parseSats, satsTimesPrice } from './amounts';
import { detectDelimiter, hasHeaders, readCsvTable, type CsvRow } from './csv';
import { isTimeZone, parseTimestamp } from './dates';
import { ImportCollector } from './drafts';

const headers = [
  'Timezone',
  'Date',
  'Time',
  'Type',
  'Currency',
  'Amount',
  'Received / Paid Amount',
  'Transaction ID',
  'Fee amount',
];
function timestamp(date: string, time: string, zone: string, reference: string) {
  const options = { milliseconds: !!reference };
  const value = date + ' ' + time;
  if (!time) return parseTimestamp(date);
  if (!zone) return undefined;
  const fixed = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(zone);
  if (fixed && Number(fixed[2]) <= 14 && Number(fixed[3] ?? 0) < 60)
    return parseTimestamp(
      value + fixed[1] + fixed[2].padStart(2, '0') + ':' + (fixed[3] ?? '00'),
      options,
    );
  if (zone === 'CET' || zone === 'CEST')
    return parseTimestamp(value + (zone === 'CET' ? '+01:00' : '+02:00'), options);
  return isTimeZone(zone) ? parseTimestamp(value, { timeZone: zone, ...options }) : undefined;
}
const decimal = (value: string) =>
  value.lastIndexOf(',') > value.lastIndexOf('.') ? (',' as const) : ('.' as const);
const settled = new Set([
  'completed',
  'complete',
  'filled',
  'processed',
  'success',
  'successful',
  'succeeded',
  'credited',
  'confirmed',
  'finished',
  // Staking rewards are paid out as "Distributed".
  'distributed',
]);
const movementKinds = new Map<string, [TradeDraftKind, TradeDraftKind]>([
  ['withdrawal', ['withdrawal', 'fiat-withdrawal']],
  ['withdrawals', ['withdrawal', 'fiat-withdrawal']],
  ['deposit', ['deposit', 'fiat-deposit']],
  ['deposits', ['deposit', 'fiat-deposit']],
  ['affiliate', ['affiliate-credit', 'fiat-affiliate']],
  ['affiliates', ['affiliate-credit', 'fiat-affiliate']],
  ['rebate', ['rebate-credit', 'fiat-rebate']],
  ['rebates', ['rebate-credit', 'fiat-rebate']],
]);

function bookMovement(
  out: ImportCollector,
  row: CsvRow,
  kind: TradeDraftKind,
  currency: string,
  confirmSettlement: boolean,
  note?: string,
) {
  const cash = fiatCurrency(currency);
  const amount = row.get('Amount');
  const units = cash ? parseCents(amount, decimal(amount)) : parseSats(amount, decimal(amount));
  if (!units || (units < 0 && kind !== 'withdrawal' && kind !== 'fiat-withdrawal'))
    return out.skip(row.line, 'Check the signed amount of this movement');
  const feeRaw = row.get('Fee amount').replace(/^-$/, '');
  const feeCurrency = row.get('Fee currency').toUpperCase();
  const feeFiat = fiatCurrency(feeCurrency);
  const feeUnits = !feeRaw
    ? 0
    : feeCurrency === 'BTC'
      ? parseSats(feeRaw, decimal(feeRaw))
      : parseCents(feeRaw, decimal(feeRaw));
  if (
    feeUnits === undefined ||
    (feeUnits &&
      ((!feeFiat && feeCurrency !== 'BTC') ||
        (cash && feeCurrency !== cash) ||
        (feeFiat && !cash && feeFiat !== 'EUR')))
  )
    return out.skip(row.line, 'Review the fee amount and currency for this movement');
  // A separate fee on a BTC credit leaves its bitcoin amount open; a fiat credit is recorded as shown.
  if (feeUnits && (kind === 'affiliate-credit' || kind === 'rebate-credit'))
    return out.skip(
      row.line,
      'Check whether the credited amount includes the separate fee before recording this credit',
    );
  // A bitcoin withdrawal's Amount is the whole debit with the fee in it: the bitcoin sent is the
  // rest. Bitvavo's API states the same withdrawal that way.
  const btcFee = feeUnits && feeCurrency === 'BTC' ? Math.abs(feeUnits) : 0;
  const withdrawn = !cash && kind === 'withdrawal' ? btcFee : 0;
  if (withdrawn && withdrawn >= Math.abs(units))
    return out.skip(row.line, 'Review the fee amount and currency for this movement');
  const endpoint = row.get('Address');
  const compact = endpoint.replace(/\s/g, '').toUpperCase();
  const iban = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact);
  out.add(row.line, {
    kind,
    sats: cash ? 0 : Math.abs(units) - withdrawn,
    ...(cash && { fiatCurrency: cash, fiatAmount: Math.abs(units) / 100 }),
    ...(feeUnits && feeCurrency === 'BTC'
      ? { feeCurrency: 'BTC', feeAmount: Math.abs(feeUnits) }
      : feeUnits && feeFiat
        ? { feeCurrency: feeFiat, feeAmount: Math.abs(feeUnits) / 100 }
        : {}),
    ...(iban && cash
      ? { reportedBankLast4: compact.slice(-4) }
      : !iban && !cash && endpoint
        ? { address: endpoint }
        : {}),
    occurredAt:
      timestamp(row.get('Date'), row.get('Time'), row.get('Timezone'), row.get('Transaction ID')) ??
      '',
    externalRef: row.get('Transaction ID'),
    // Only rows that move bitcoin wait for a settlement check.
    confirmSettlement: confirmSettlement && !cash,
    note,
  });
}
const touchesBtc = (row: CsvRow) =>
  ['Quote Currency', 'Received / Paid Currency', 'Fee currency'].some(
    (name) => row.get(name).toUpperCase() === 'BTC',
  );
export const bitvavoImporter: TradeImporter = {
  id: 'bitvavo',
  label: 'Bitvavo',
  detect: (text) => hasHeaders(text, headers),
  parse(text) {
    const out = new ImportCollector('bitvavo');
    for (const row of readCsvTable(text, headers, detectDelimiter(text))?.rows ?? [])
      out.row(row.line, () => {
        const currencyCode = row.get('Currency').toUpperCase();
        // Rows of other assets have no place in a bitcoin ledger unless BTC paid for or settled them.
        if (
          currencyCode &&
          currencyCode !== 'BTC' &&
          !fiatCurrency(currencyCode) &&
          !touchesBtc(row)
        )
          return out.leaveOut(row.line, { asset: currencyCode });
        // Plain amount readers accept currency suffixes. Reject unsupported notation before
        // they could strip an exponent or a sign from an exchange's numeric field.
        const kind = row.get('Type').toLowerCase();
        const numericColumns =
          kind === 'buy' || kind === 'sell'
            ? ['Amount', 'Fee amount', 'Quote Price', 'Received / Paid Amount']
            : ['Amount', 'Fee amount'];
        if (
          numericColumns.some((name) => {
            const value = row.get(name);
            return value && value !== '-' && !/^[+-]?(?:[0-9][0-9., ]*|[.,][0-9]+)$/.test(value);
          })
        )
          return out.skip(row.line, 'Check the number format in the amount, fee and price columns');
        if (!currencyCode) return out.skip(row.line, 'Currency is missing');
        const status = row.get('Status').toLowerCase();
        if (status && !settled.has(status))
          return out.skip(
            row.line,
            'Check transaction status: ' + row.get('Status'),
            ['cancelled', 'canceled', 'failed', 'rejected'].includes(status),
          );
        const movement = movementKinds.get(kind);
        if (movement && (currencyCode === 'BTC' || fiatCurrency(currencyCode)))
          return bookMovement(
            out,
            row,
            movement[currencyCode === 'BTC' ? 0 : 1],
            currencyCode,
            !status,
          );
        // Bitcoin paid as a staking reward: acquired at its value on receipt, like other credits.
        if (kind === 'staking' && currencyCode === 'BTC')
          return bookMovement(
            out,
            row,
            'affiliate-credit',
            currencyCode,
            !status,
            'Staking reward',
          );
        if (currencyCode !== 'BTC')
          return out.skip(
            row.line,
            (touchesBtc(row)
              ? 'Review the BTC side of this row. Other currency: '
              : 'Unsupported asset: ') + currencyCode,
          );
        if (kind !== 'buy' && kind !== 'sell')
          return out.skip(row.line, 'Review Bitvavo entry type: ' + kind);
        const amount = row.get('Amount'),
          feeRaw = row.get('Fee amount').replace(/^-$/, ''),
          feeCode = row.get('Fee currency').toUpperCase();
        const sats = Math.abs(parseSats(amount, decimal(amount)) ?? 0);
        const base = {
          kind,
          sats,
          occurredAt:
            timestamp(
              row.get('Date'),
              row.get('Time'),
              row.get('Timezone'),
              row.get('Transaction ID'),
            ) ?? '',
          externalRef: row.get('Transaction ID'),
          confirmSettlement: !status,
        } as const;
        const settlement = row.get('Received / Paid Amount'),
          currency = fiatCurrency(row.get('Received / Paid Currency')),
          quote = row.get('Quote Price');
        const settlementCode = row.get('Received / Paid Currency').toUpperCase();
        if (settlementCode && !currency)
          return out.skip(row.line, 'Unsupported settlement currency: ' + settlementCode);
        if (!currency || row.get('Quote Currency').toUpperCase() !== currency)
          return out.skip(row.line, 'Check the settlement and quote currencies');
        const paid = Math.abs(parseCents(settlement, decimal(settlement)) ?? 0),
          rate = parseCents(quote, decimal(quote));
        if (!paid || !rate || rate < 0)
          return out.skip(row.line, 'Check the cash amount and executed price');
        if (feeCode === 'BTC') {
          const feeSats = Math.abs(parseSats(feeRaw, decimal(feeRaw)) ?? 0);
          if (feeSats) {
            // Reconcile whether Amount is the traded quantity or the booked change after the BTC fee.
            const adjusted = sats + (kind === 'buy' ? feeSats : -feeSats);
            const matches = [sats, adjusted].filter(
              (quantity) =>
                quantity > 0 &&
                Math.abs(satsTimesPrice(quantity, rate) - paid) <= 1 + Math.ceil(quantity / 2e8),
            );
            if (matches.length !== 1)
              return out.skip(row.line, 'Reconcile the BTC amount before and after the fee');
            return out.add(row.line, {
              ...base,
              sats: matches[0],
              fiatAmount: paid / 100,
              fiatCurrency: currency,
              feeAmount: feeSats,
              feeCurrency: 'BTC',
            });
          }
        }
        if (feeRaw && Number(feeRaw.replace(',', '.')) !== 0 && feeCode !== currency)
          return out.skip(
            row.line,
            feeCode ? 'Review the fee currency: ' + feeCode : 'Fee currency is missing',
          );
        const fee = feeRaw ? parseCents(feeRaw, decimal(feeRaw)) : 0;
        if (fee === undefined) return out.skip(row.line, 'Check the fee amount');
        const feeCents = Math.abs(fee);
        const quoted = satsTimesPrice(sats, rate);
        const netToGross = paid + (kind === 'buy' ? -feeCents : feeCents);
        // Some exports show the booked cash flow, others the gross value. Reconcile to the quote.
        const gross = Math.abs(netToGross - quoted) <= Math.abs(paid - quoted) ? netToGross : paid;
        if (gross <= 0 || Math.abs(gross - quoted) > 1 + Math.ceil(sats / 2e8))
          return out.skip(row.line, 'Cash, quantity, quote price and fee do not reconcile');
        out.add(row.line, {
          ...base,
          fiatAmount: gross / 100,
          fiatCurrency: currency,
          ...(feeCents ? { feeAmount: feeCents / 100, feeCurrency: currency } : {}),
        });
      });
    return out.result();
  },
};
