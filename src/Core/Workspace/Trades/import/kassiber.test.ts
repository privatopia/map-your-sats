// Exchange exports from Kassiber's tests (MIT, Copyright (c) 2026 Bitcoin Austria), read through
// the venue importers and compared with the records Kassiber's tests expect. Files, source
// paths and commits: tests/fixtures/kassiber/<venue>/SOURCE.md.
//
// Kassiber stores one record per balance change: `amount` and `fee` in millisatoshis, with
// `amount_includes_fee` saying whether the fee is part of the amount, and `fiat_value_exact` as
// a buy's cost with its fees or a sell's proceeds after them. A draft here keeps the principal
// in `sats`, a BTC fee beside it, and the fiat amount before fees with the fiat fee beside it.
// Both are reduced to the same view: direction, principal and BTC fee in sats, cost or proceeds
// with fees, and the time to the second.
//
// Rows that disagree are `it.fails`; the comment above each names the difference.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TradeDraft, TradeImporter, TradeImportResult } from '../tradeDraft';
import { bitcoin21Importer } from './bitcoin21';
import { bitcoinDeImporter } from './bitcoinDe';
import { binanceImporter } from './binance';
import { bitstampImporter } from './bitstamp';
import { bitvavoImporter } from './bitvavo';
import { detectImporter } from './registry';
import { riverImporter } from './river';
import { strikeImporter } from './strike';

interface KassiberRecord {
  /** File line the record comes from (header is line 1); null where rows are aggregated. */
  line: number | null;
  external_id: string;
  occurred_at: string;
  direction: 'inbound' | 'outbound';
  kind: string | null;
  amount: number | null;
  fee: number | null;
  amount_includes_fee: 0 | 1 | null;
  fiat_currency?: string;
  fiat_value_exact?: string;
  /** Bitcoin.de: the line of the separate network fee row of a payout. */
  feeLine?: number;
}

const fixture = (venue: string, file: string) =>
  readFileSync(
    new URL(`../../../../../tests/fixtures/kassiber/${venue}/${file}`, import.meta.url),
    'utf8',
  );

function kassiber(venue: string, file: string): KassiberRecord[] {
  const { files } = JSON.parse(fixture(venue, 'expected.json')) as {
    files: { file: string; records: KassiberRecord[] }[];
  };
  const entry = files.find((f) => f.file === file);
  if (!entry) throw new Error(`No expectations for ${venue}/${file}`);
  return entry.records;
}

const record = (records: KassiberRecord[], line: number) => {
  const found = records.find((r) => r.line === line);
  if (!found) throw new Error(`No Kassiber record for line ${line}`);
  return found;
};

const second = (iso: string) =>
  new Date(Math.floor(Date.parse(iso) / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);
const TRADE_KINDS = new Set(['buy', 'sell']);
const msatToSats = (msat: number) => msat / 1000;

/** Kassiber's record in the shared view. The fiat value is compared for buys and sells only. */
function kassiberView(r: KassiberRecord) {
  const fee = r.fee ?? 0;
  return {
    direction: r.direction,
    ...(r.amount !== null && {
      sats: msatToSats(r.amount - (r.amount_includes_fee ? fee : 0)),
      feeSats: msatToSats(fee),
    }),
    ...(!!r.kind && TRADE_KINDS.has(r.kind) && { fiat: money(Number(r.fiat_value_exact)) }),
    time: r.occurred_at,
  };
}

const INBOUND = new Set(['buy', 'deposit', 'affiliate-credit', 'rebate-credit']);

/** A draft in the shared view, with only the parts `like` has. */
function draftView(draft: TradeDraft | undefined, like: ReturnType<typeof kassiberView>) {
  if (!draft) return undefined;
  const feeFiat = draft.feeCurrency && draft.feeCurrency !== 'BTC' ? (draft.feeAmount ?? 0) : 0;
  return {
    direction: INBOUND.has(draft.kind) ? 'inbound' : 'outbound',
    ...('sats' in like && {
      sats: draft.sats,
      feeSats: draft.feeCurrency === 'BTC' ? (draft.feeAmount ?? 0) : 0,
    }),
    ...('fiat' in like && {
      fiat:
        draft.fiatAmount === undefined
          ? undefined
          : money(draft.kind === 'sell' ? draft.fiatAmount - feeFiat : draft.fiatAmount + feeFiat),
    }),
    time: draft.occurredAt ? second(draft.occurredAt) : draft.occurredAt,
  };
}

const draftAt = (result: TradeImportResult, line: number) =>
  result.drafts[result.lines?.indexOf(line) ?? -1];

/** Reads `file` with the importer the registry detects, which must be `importer`. */
function read(importer: TradeImporter, venue: string, file: string, text = fixture(venue, file)) {
  expect(detectImporter(text)?.id).toBe(importer.id);
  return importer.parse(text);
}

/** Expects the draft from Kassiber's record line to equal Kassiber's record. */
function expectLine(importer: TradeImporter, venue: string, file: string, line: number) {
  const expected = kassiberView(record(kassiber(venue, file), line));
  const result = read(importer, venue, file);
  expect(draftView(draftAt(result, line), expected)).toEqual(expected);
}

/** Lines with a bitcoin draft, for checking that nothing Kassiber leaves out is booked. */
const btcLines = (result: TradeImportResult) =>
  result.drafts.flatMap((draft, i) => (draft.sats > 0 ? [result.lines?.[i]] : []));

describe('Kassiber River exports', () => {
  it('books the buy of river:smoke like Kassiber', () => {
    expectLine(riverImporter, 'river', 'smoke.csv', 2);
  });

  it('books river:base (a buy with a UTC offset) like Kassiber', () => {
    expectLine(riverImporter, 'river', 'base.csv', 2);
  });

  // Difference: the row is tagged "Withdrawal" (Transaction Type "Automatic Withdrawal"). The
  // importer books only untagged rows as withdrawals and skips this one as "Row not
  // recognised"; Kassiber books 0.002 BTC out with a 0.00001 BTC fee beside it.
  it.fails('books the tagged withdrawal of river:smoke like Kassiber', () => {
    expectLine(riverImporter, 'river', 'smoke.csv', 3);
  });

  // Difference: interest is skipped as "not a trade"; Kassiber books 0.0001 BTC of income.
  it.fails('books the interest of river:smoke like Kassiber', () => {
    expectLine(riverImporter, 'river', 'smoke.csv', 4);
  });
});

describe('Kassiber Strike exports', () => {
  it('leaves out the fiat deposit of strike:smoke like Kassiber', () => {
    const result = read(strikeImporter, 'strike', 'smoke.csv');
    expect(btcLines(result)).not.toContain(2);
  });

  it('books the buy of strike:smoke like Kassiber', () => {
    expectLine(strikeImporter, 'strike', 'smoke.csv', 3);
  });

  // Difference: `Amount EUR` 49 and `Fee EUR` 1 add up to 0.0005 BTC at the BTC Price of
  // 100000, so 49 is what Strike credited after the fee. Kassiber's proceeds are 49; the
  // importer takes 49 as the amount before the fee and its proceeds are 48.
  it.fails('books the sale of strike:smoke like Kassiber', () => {
    expectLine(strikeImporter, 'strike', 'smoke.csv', 4);
  });

  it('books the Lightning receive of strike:smoke with the amount Kassiber has', () => {
    expectLine(strikeImporter, 'strike', 'smoke.csv', 5);
  });

  // Difference: the row pays an invoice (`Destination` lnbc...), so its `Transaction Hash` is a
  // Lightning payment hash. Kassiber keeps it as the payment hash and never as a chain
  // transaction id; the importer sets it as the draft's on-chain `txid`.
  it.fails('does not take the payment hash of a Lightning receive as a txid', () => {
    const result = read(strikeImporter, 'strike', 'smoke.csv');
    expect(draftAt(result, 5)).toBeDefined();
    expect(draftAt(result, 5)?.txid).toBeUndefined();
  });

  // Difference: a row without a Transaction Type that moves bitcoin in is booked by Kassiber
  // as an inbound transaction by its sign; the importer skips it as "not a trade".
  it.fails('books the untyped inbound row of strike:smoke like Kassiber', () => {
    expectLine(strikeImporter, 'strike', 'smoke.csv', 6);
  });

  // Difference: Kassiber reads `Amount BTC` of a send as the whole balance change with the
  // `Fee BTC` in it (0.00099 BTC sent, 0.00001 fee). The importer adds the fee on top, so the
  // balance drops by 0.00101 BTC instead of 0.001.
  it.fails('books the on-chain send of strike:smoke fee-inclusive like Kassiber', () => {
    expectLine(strikeImporter, 'strike', 'smoke.csv', 7);
  });

  // Difference: the Activity export writes dates month first ("8/22/2026 9:39"). The importer
  // reads them day first, so "4/6/2026" becomes 4 June instead of 6 April and "8/22/2026" is
  // not recognised; the executed target sale (two rows under one Reference, the BTC on the
  // initiation and the fiat on the execution) is not booked at all.
  for (const line of [3, 5, 9, 10, 11])
    it.fails(`books line ${line} of the Strike Activity export like Kassiber`, () => {
      expectLine(strikeImporter, 'strike', 'activity.csv', line);
    });

  it('books nothing for the open and cancelled target orders of the Activity export', () => {
    const result = read(strikeImporter, 'strike', 'activity.csv');
    for (const line of [2, 4, 6, 7, 8]) expect(btcLines(result)).not.toContain(line);
  });

  /** fee-reading.csv with its month-first dates written as ISO dates, to compare fees only. */
  const feeReading = () =>
    fixture('strike', 'fee-reading.csv').replace(
      /(\d{1,2})\/(\d{1,2})\/(\d{4})/g,
      (_, month: string, day: string, year: string) =>
        `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
    );
  const expectFeeReading = (line: number) => {
    const expected = kassiberView(record(kassiber('strike', 'fee-reading.csv'), line));
    const result = read(strikeImporter, 'strike', 'fee-reading.csv', feeReading());
    expect(draftView(draftAt(result, line), expected)).toEqual(expected);
  };

  it('reads a sale stated before its fee like Kassiber', () => {
    expectFeeReading(2);
  });

  // Difference: `Amount EUR` -101 with `Fee EUR` 1 for 0.001 BTC at 100000 already includes
  // the fee. Kassiber's cost is 101; the importer adds the fee again (102).
  it.fails('reads a buy whose amount already includes its fee like Kassiber', () => {
    expectFeeReading(3);
  });

  it('reads a buy that pays its fee on top like Kassiber', () => {
    expectFeeReading(4);
  });
});

describe('Kassiber 21bitcoin export', () => {
  // Difference: Kassiber reads the three-digit year "222" as 2022. The importer does not
  // recognise "01.06.222 03:00:42" and skips the buy. 21bitcoin documents no such year.
  it.fails('books the buy of twentyone:smoke like Kassiber', () => {
    expectLine(bitcoin21Importer, '21bitcoin', 'smoke.csv', 3);
  });

  it('books the withdrawal of twentyone:smoke like Kassiber', () => {
    expectLine(bitcoin21Importer, '21bitcoin', 'smoke.csv', 4);
  });

  it('leaves out the EUR deposit like Kassiber', () => {
    const result = read(bitcoin21Importer, '21bitcoin', 'smoke.csv');
    expect(btcLines(result)).not.toContain(2);
  });
});

describe('Kassiber Bitvavo export', () => {
  for (const line of [3, 4, 5, 7])
    it(`books line ${line} like Kassiber`, () => {
      expectLine(bitvavoImporter, 'bitvavo', 'export.csv', line);
    });

  // Difference: Kassiber reads a withdrawal's `Amount` -0.0041 as including the 0.0001 fee
  // (0.004 sent), as Bitvavo's API states the same withdrawal. The importer takes 0.0041 as
  // sent and adds the fee, so the balance drops by 0.0042 instead of 0.0041.
  it.fails('books the BTC withdrawal like Kassiber', () => {
    expectLine(bitvavoImporter, 'bitvavo', 'export.csv', 6);
  });

  // Difference: `staking` rows are skipped ("Review Bitvavo entry type"); Kassiber books the
  // 0.00001 BTC reward as income.
  it.fails('books the staking reward like Kassiber', () => {
    expectLine(bitvavoImporter, 'bitvavo', 'export.csv', 8);
  });

  it('books no bitcoin for the ETH, pending and cancelled rows Kassiber leaves out', () => {
    const result = read(bitvavoImporter, 'bitvavo', 'export.csv');
    for (const line of [2, 9, 10, 11, 12, 13]) expect(btcLines(result)).not.toContain(line);
  });
});

describe('Kassiber Bitcoin.de statements', () => {
  for (const line of [8, 7, 3])
    it(`books line ${line} of the German statement like Kassiber`, () => {
      expectLine(bitcoinDeImporter, 'bitcoinde', 'statement.csv', line);
    });

  it('books the payout and its network fee row as Kassiber books the payout', () => {
    const payout = record(kassiber('bitcoinde', 'statement.csv'), 5);
    const result = read(bitcoinDeImporter, 'bitcoinde', 'statement.csv');
    const withdrawal = draftAt(result, 5);
    const fee = draftAt(result, payout.feeLine ?? 0);
    expect([withdrawal?.kind, withdrawal?.sats, second(withdrawal?.occurredAt ?? '')]).toEqual([
      'withdrawal',
      msatToSats(payout.amount ?? 0),
      payout.occurred_at,
    ]);
    expect([fee?.kind, fee?.feeCurrency, fee?.feeAmount]).toEqual([
      'fee',
      'BTC',
      msatToSats(payout.fee ?? 0),
    ]);
  });

  // Difference: Partnerprogramm, Kickback and Welcome Btc credits are skipped ("Review
  // Bitcoin.de entry type"); Kassiber books each as income.
  for (const line of [2, 6, 9])
    it.fails(`books the bitcoin credit on line ${line} like Kassiber`, () => {
      expectLine(bitcoinDeImporter, 'bitcoinde', 'statement.csv', line);
    });

  it('leaves out the registration row like Kassiber', () => {
    const result = read(bitcoinDeImporter, 'bitcoinde', 'statement.csv');
    expect(btcLines(result)).not.toContain(10);
  });

  // Difference: the English statement (`date;Booking type;currency;...`) is not detected;
  // Kassiber reads it like the German one.
  it.fails('reads the English statement like Kassiber', () => {
    for (const line of [2, 3, 4]) expectLine(bitcoinDeImporter, 'bitcoinde', 'english.csv', line);
  });
});

describe('Kassiber exports in layouts no importer here reads', () => {
  const layouts = [
    ['bitstamp', 'example.csv', bitstampImporter],
    ['binance', 'transaction-history.csv', binanceImporter],
    ['binance', 'autoinvest.csv', binanceImporter],
  ] as const;

  for (const [venue, file] of layouts)
    it(`does not take ${venue}/${file} for another venue's layout`, () => {
      expect(detectImporter(fixture(venue, file))).toBeUndefined();
    });

  // Difference: Bitstamp's current RFC 4180 export (ID, Account, Type, Subtype, ..., Amount
  // currency) and Binance's Transaction History and Auto-Invest exports are not read here;
  // Kassiber books their BTC rows. See SOURCE.md in each folder for Kassiber's records.
  for (const [venue, file, importer] of layouts)
    it.fails(`reads ${venue}/${file} like Kassiber`, () => {
      const records = kassiber(venue, file);
      const result = read(importer, venue, file);
      expect(result.drafts.length).toBe(records.length);
    });
});
