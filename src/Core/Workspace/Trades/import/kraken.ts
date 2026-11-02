// Kraken trades importer adapted from BTC-Tracker (https://github.com/wilqq-the/BTC-Tracker)
// @ f7c63dfa, src/app/api/transactions/import/parsers/kraken.ts.
// MIT License, Copyright (c) 2025 wilqq-the. See VENDOR.md.
//
// The ledger importer below is written for this project from Kraken's documented ledger export.

import type { TradeImporter } from '../tradeDraft';
import { parseCents, parseSats } from './amounts';
import { hasHeaders, readCsvTable } from './csv';
import { parseTimestamp } from './dates';
import { amounts, feeFields, fiatFields, ImportCollector, isBitcoin } from './drafts';

/** Kraken asset codes without their legacy X/Z class prefix: XXBT is XBT, ZEUR is EUR. */
export function krakenAsset(code: string): string {
  const upper = code.trim().toUpperCase();
  const plain = upper.length === 4 && /^[XZ]/.test(upper) ? upper.slice(1) : upper;
  return plain === 'XBT' ? 'BTC' : plain;
}

/** The quote currency of a bitcoin pair ("XXBTZEUR", "XBTEUR", "BTC/EUR"), or undefined. */
function krakenQuote(pair: string): string | undefined {
  const upper = pair.trim().toUpperCase();
  if (upper.includes('/')) {
    const [base, quote] = upper.split('/');
    return isBitcoin(base) ? krakenAsset(quote) : undefined;
  }
  const match = /^(XXBT|XBT|BTC)(.+)$/.exec(upper);
  return match ? krakenAsset(match[2]) : undefined;
}

const TRADE_HEADERS = ['txid', 'ordertxid', 'pair', 'vol', 'cost'];

export const krakenTradesImporter: TradeImporter = {
  id: 'kraken-trades',
  label: 'Kraken (trades export)',
  detect: (text) => hasHeaders(text, TRADE_HEADERS),
  parse(text) {
    const out = new ImportCollector('kraken-trades');
    const table = readCsvTable(text, TRADE_HEADERS);
    for (const row of table?.rows ?? [])
      out.row(row.line, () => {
        const status = row.get('status', 'postatuscode').toLowerCase();
        if (status === 'canceled' || status === 'cancelled')
          return out.skip(row.line, 'Cancelled order');
        const quote = krakenQuote(row.get('pair'));
        if (!quote) return out.skip(row.line, 'Not a bitcoin pair');
        const side = row.get('type').toLowerCase();
        if (side !== 'buy' && side !== 'sell') return out.skip(row.line, 'Not a buy or sell');
        out.add(row.line, {
          kind: side,
          externalRef: row.get('txid') || undefined,
          occurredAt: parseTimestamp(row.get('time')) ?? '',
          sats: Math.abs(parseSats(row.get('vol')) ?? 0),
          ...amounts(
            fiatFields(parseCents(row.get('cost')), quote),
            feeFields(row.get('fee'), quote),
            row.get('ordertxid') ? `Order ${row.get('ordertxid')}` : undefined,
          ),
        });
      });
    return out.result();
  },
};

const LEDGER_HEADERS = ['txid', 'refid', 'time', 'type', 'asset', 'amount', 'fee'];

/**
 * Kraken ledger export: one row per balance change. A trade is two rows sharing a `refid`
 * (bitcoin and fiat legs); deposits and withdrawals are single rows. Kraken writes a pending
 * row without `txid` before the completed one, so rows without `txid` are skipped.
 */
export const krakenLedgerImporter: TradeImporter = {
  id: 'kraken-ledger',
  label: 'Kraken (ledger export)',
  detect: (text) => hasHeaders(text, LEDGER_HEADERS) && hasHeaders(text, ['balance']),
  parse(text) {
    const out = new ImportCollector('kraken-ledger');
    const rows = readCsvTable(text, LEDGER_HEADERS)?.rows ?? [];
    const legs = new Map<string, typeof rows>();
    for (const row of rows) {
      if (!row.get('txid')) continue;
      const group = legs.get(row.get('refid')) ?? [];
      group.push(row);
      legs.set(row.get('refid'), group);
    }
    for (const row of rows)
      out.row(row.line, () => {
        if (!row.get('txid'))
          return out.skip(row.line, 'Pending entry; the completed entry follows');
        const asset = row.get('asset');
        if (asset.includes('.')) return out.skip(row.line, 'Staking or futures balance');
        const code = krakenAsset(asset);
        const type = row.get('type').toLowerCase();
        const refid = row.get('refid');
        if (!isBitcoin(code)) {
          const paired = (legs.get(refid) ?? []).some(
            (other) => other !== row && isBitcoin(krakenAsset(other.get('asset'))),
          );
          if (!paired) out.skip(row.line, 'No bitcoin in this row');
          return;
        }
        const signed = parseSats(row.get('amount')) ?? 0;
        const occurredAt = parseTimestamp(row.get('time')) ?? '';
        const btcFee = feeFields(row.get('fee'), 'BTC');
        if (type === 'deposit' || type === 'withdrawal') {
          out.add(row.line, {
            kind: signed < 0 ? 'withdrawal' : 'deposit',
            externalRef: refid || undefined,
            occurredAt,
            sats: Math.abs(signed),
            ...btcFee,
          });
          return;
        }
        if (type !== 'trade' && type !== 'spend' && type !== 'receive')
          return out.skip(row.line, `Kraken ${type || 'entry'} is not a trade`);
        const fiatLeg = (legs.get(refid) ?? []).find(
          (other) => other !== row && !isBitcoin(krakenAsset(other.get('asset'))),
        );
        if (!fiatLeg) return out.skip(row.line, 'Trade without its fiat entry');
        const quote = krakenAsset(fiatLeg.get('asset'));
        const fiatFee = feeFields(fiatLeg.get('fee'), quote);
        out.add(row.line, {
          kind: signed < 0 ? 'sell' : 'buy',
          externalRef: refid || undefined,
          occurredAt,
          sats: Math.abs(signed),
          ...amounts(
            fiatFields(parseCents(fiatLeg.get('amount')), quote),
            fiatFee.feeAmount ? fiatFee : btcFee,
          ),
        });
      });
    return out.result();
  },
};
