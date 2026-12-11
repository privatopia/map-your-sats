import type { TradeDraftKind, TradeImporter } from '../tradeDraft';
import { fiatCurrency, parseCents, parseSats } from './amounts';
import { detectDelimiter, hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { ImportCollector } from './drafts';

const headers = [
  'Datum',
  'Typ',
  'Währung',
  'BTC vor Gebühr',
  'Menge nach Bitcoin.de-Gebühr',
  'Zu- / Abgang',
];
const kinds = new Map<string, TradeDraftKind>([
  ['kauf', 'buy'],
  ['verkauf', 'sell'],
  ['einzahlung', 'deposit'],
  ['auszahlung', 'withdrawal'],
  ['netzwerk-gebühr', 'fee'],
  // Bitcoin credited by Bitcoin.de: acquired at its value on receipt.
  ['partnerprogramm', 'affiliate-credit'],
  ['welcome btc', 'affiliate-credit'],
  ['kickback', 'rebate-credit'],
]);
const credits = new Set<TradeDraftKind>(['affiliate-credit', 'rebate-credit']);
const amountColumns = [
  'Zu- / Abgang',
  'BTC vor Gebühr',
  'Menge vor Gebühr',
  'BTC nach Bitcoin.de-Gebühr',
  'Menge nach Bitcoin.de-Gebühr',
];
const isZero = (value: string) => /^[+-]?[0., ]*$/.test(value);

/** Bitcoin.de charges well below this share of a trade; a larger remainder is a misread rate. */
const MAX_FEE_SHARE = 0.05;

/** Positive readings of a number whose separators may be German or English ("50.000"). */
function readings(raw: string, parse: typeof parseCents): number[] {
  const values = (['.', ','] as const).map((decimal) => {
    try {
      return Math.abs(parse(raw, decimal) ?? 0);
    } catch {
      return 0; // Out of range in this reading.
    }
  });
  return [...new Set(values.filter((value) => value > 0))];
}

/**
 * The offer's `Kurs` in cents per BTC. A rate such as "50.000" reads two ways: the pre-fee
 * columns (BTC before fee times `Kurs` is the amount before fee) decide, and the fee it
 * leaves must be plausible against the settlement. Undefined when no single reading fits.
 */
function offerRate(
  row: { get: (name: string) => string },
  currency: string,
  sats: number,
  settled: number,
  buy: boolean,
): number | undefined {
  if (row.get('Einheit (Kurs)').toUpperCase().replace(/\s/g, '') !== 'BTC/' + currency)
    return undefined;
  const rates = readings(row.get('Kurs'), parseCents);
  const preUnit = row.get('Einheit (Menge vor Gebühr)').toUpperCase();
  const preFiat =
    !preUnit || fiatCurrency(preUnit) === currency
      ? readings(row.get('Menge vor Gebühr'), parseCents)
      : [];
  const preSats = readings(row.get('BTC vor Gebühr'), parseSats);
  const consistent = rates.filter((rate) =>
    preSats.some((btc) =>
      preFiat.some(
        (fiat) => Math.abs(Math.round((rate * btc) / 1e8) - fiat) <= Math.max(1, fiat / 1000),
      ),
    ),
  );
  const plausible = (consistent.length ? consistent : rates).filter((rate) => {
    const gross = Math.round((rate * sats) / 1e8);
    const fee = buy ? settled - gross : gross - settled;
    return gross > 0 && fee >= 0 && fee <= settled * MAX_FEE_SHARE;
  });
  return plausible.length === 1 ? plausible[0] : undefined;
}

export const bitcoinDeImporter: TradeImporter = {
  id: 'bitcoin-de',
  label: 'Bitcoin.de',
  detect: (text) => hasHeaders(text, headers),
  parse(text) {
    const out = new ImportCollector('bitcoin-de', 'Europe/Berlin');
    for (const row of readCsvTable(text, headers, detectDelimiter(text))?.rows ?? [])
      out.row(row.line, () => {
        const asset = row.get('Währung').toUpperCase();
        const type = row.get('Typ').toLowerCase();
        const refund = type === 'rücküberweisung der einzahlung';
        const movement = row.get('Zu- / Abgang');
        // Account entries such as Registrierung book no bitcoin and no money.
        if (!kinds.has(type) && !refund && amountColumns.every((name) => isZero(row.get(name))))
          return out.leaveOut(row.line, { accountEntry: row.get('Typ') });
        if (!asset) return out.skip(row.line, 'Currency is missing');
        const decimal = movement.lastIndexOf(',') > movement.lastIndexOf('.') ? ',' : '.';
        const ref = row.get('Referenz');
        const occurredAt =
          parseTimestamp(row.get('Datum'), { timeZone: 'Europe/Berlin', milliseconds: !!ref }) ??
          '';
        const cash = fiatCurrency(asset);
        if (cash && (type === 'einzahlung' || type === 'auszahlung')) {
          const cents = parseCents(movement, decimal);
          const incoming = type === 'einzahlung';
          if (!cents || cents > 0 !== incoming)
            return out.skip(row.line, 'Check the signed amount of this movement');
          const kind = incoming ? 'fiat-deposit' : 'fiat-withdrawal';
          return out.add(row.line, {
            kind,
            sats: 0,
            fiatCurrency: cash,
            fiatAmount: Math.abs(cents) / 100,
            occurredAt,
            externalRef: ref ? kind + ':' + ref : undefined,
          });
        }
        if (refund) {
          const fiat = cash;
          if (!fiat && asset !== 'BTC') return out.leaveOut(row.line, { asset });
          const units = fiat ? parseCents(movement, decimal) : parseSats(movement, decimal);
          if (!units)
            return out.skip(row.line, 'Check the signed movement of the returned deposit');
          return out.add(row.line, {
            kind: fiat
              ? units < 0
                ? 'fiat-withdrawal'
                : 'fiat-deposit'
              : units < 0
                ? 'withdrawal'
                : 'deposit',
            sats: fiat ? 0 : Math.abs(units),
            ...(fiat
              ? { fiatAmount: Math.abs(units) / 100, fiatCurrency: fiat }
              : { address: row.get('BTC-Adresse') }),
            externalRef: ref ? 'refund:' + (units < 0 ? 'out:' : 'in:') + ref : undefined,
            occurredAt,
            note: 'Rücküberweisung der Einzahlung',
          });
        }
        if (asset !== 'BTC')
          return cash
            ? out.skip(row.line, 'Unsupported asset: ' + asset)
            : out.leaveOut(row.line, { asset });
        const kind = kinds.get(type);
        if (!kind) return out.skip(row.line, 'Review Bitcoin.de entry type: ' + type);
        const delta = parseSats(movement, decimal);
        if (!delta || delta > 0 !== (kind === 'buy' || kind === 'deposit' || credits.has(kind)))
          return out.skip(row.line, 'Check the signed BTC movement');
        const sats = Math.abs(delta);
        // Withdrawals and their separate network fee can share a reference.
        const base = {
          kind,
          sats,
          occurredAt,
          externalRef: ref ? kind + ':' + ref : undefined,
          address: row.get('BTC-Adresse'),
        };
        if (kind === 'fee')
          return out.add(row.line, { ...base, feeAmount: sats, feeCurrency: 'BTC' });
        if (kind === 'deposit' || kind === 'withdrawal') return out.add(row.line, base);
        if (credits.has(kind)) return out.add(row.line, { ...base, note: row.get('Typ') });
        // The actual BTC booked and actual payment settle the two sides, already net of the venue fee.
        const net = row.get('Menge nach Bitcoin.de-Gebühr');
        const settlementCode = row.get('Einheit (Menge nach Bitcoin.de-Gebühr)').toUpperCase();
        const currency = fiatCurrency(settlementCode);
        if (settlementCode && !currency)
          return out.skip(row.line, 'Unsupported settlement currency: ' + settlementCode);
        const cents = parseCents(net, net.lastIndexOf(',') > net.lastIndexOf('.') ? ',' : '.');
        if (!currency || !cents)
          return out.skip(row.line, 'Check the settlement currency and amount after fees');
        const settled = Math.abs(cents);
        // `Kurs` is the price per BTC before the Bitcoin.de fee. At that price the BTC booked
        // is worth `gross`; the rest of the settlement is the fee, so cost and proceeds stay
        // the settlement amount while the trade price is the offer's.
        const rateCents = offerRate(row, currency, sats, settled, kind === 'buy');
        const gross = rateCents === undefined ? undefined : Math.round((rateCents * sats) / 1e8);
        const fee =
          gross === undefined ? undefined : kind === 'buy' ? settled - gross : gross - settled;
        if (gross === undefined || fee === undefined)
          return out.add(row.line, {
            ...base,
            fiatAmount: settled / 100,
            fiatCurrency: currency,
            note: 'Settlement amounts include the Bitcoin.de fee.',
          });
        out.add(row.line, {
          ...base,
          fiatAmount: gross / 100,
          fiatCurrency: currency,
          ...(fee > 0 && { feeAmount: fee / 100, feeCurrency: currency }),
        });
      });
    return out.result();
  },
};
