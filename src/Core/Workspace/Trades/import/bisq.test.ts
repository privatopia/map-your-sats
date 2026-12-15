import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../Bitcoin';
import type { Transaction } from '../../../ChainData';
import { linkInflowToOutflows } from '../../Annotations/bridges';
import { saveCounterparty } from '../../Counterparties/counterparties';
import { createWorkspace } from '../../createWorkspace';
import { outpointReference } from '../../entityReferences';
import { computeProvenance } from '../../Provenance/provenance';
import { setProvenanceClass } from '../../Provenance/provenanceTags';
import type { Wallet } from '../../Wallets/wallets';
import type { Workspace } from '../../workspace';
import { withCurrentTaxSources } from '../currentTaxSources';
import { buildTradeLedger } from '../ledger';
import { createVenueAccount, saveTrade } from '../tradeEdits';
import { suggestTradeMatches } from '../tradeMatching';
import type { Trade } from '../tradeRecords';
import {
  BISQ_ALTCOIN_PREFIX,
  BISQ_REASONS,
  bisqImporter,
  bisqShortId,
  isBisqTransactions,
  linkBisqEscrows,
  parseBisqTradeHistory,
  suggestBisqEscrowLinks,
} from './bisq';
import { detectImporter } from './registry';

// Synthetic exports in the layout of Bisq's own code (JDK 21 dates: U+202F before AM/PM, the
// English date quoted because of its comma). All IDs, txids and amounts are made up.
const NNBSP = ' ';
const tx = (n: number) => n.toString(16).padStart(64, 'a');
const PAYOUT_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const ESCROW_ADDRESS = 'bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej';
const FULL_ID = 'SYNTHAAA-00000000-0000-4000-8000-000000000001-196';

const HISTORY_EN = [
  'Trade ID,Date/Time,Market,Price,Deviation,Amount in BTC,Amount,Currency,Transaction Fee,Trade Fee BTC,Trade Fee BSQ,Buyer Deposit,Seller Deposit,Offer type,Status',
  `SYNTHAAA,"Dec 15, 2026 2:03:21${NNBSP}PM",BTC/EUR,90000.0000,2.50%,0.01,900,EUR,0.00002,,1.50,0.0015,0.0015,Buy BTC,Completed`,
  `SYNTHBBB,"Dec 14, 2026 9:15:00${NNBSP}AM",BTC/EUR,95000.0000,-1.00%,0.005,475,EUR,0.00002,0.000075,,0.00075,0.00075,Sell BTC,Completed`,
  `SYNTHCCC,"Dec 13, 2026 8:00:00${NNBSP}PM",BTC/EUR,91000.0000,N/A,0.02,1820,EUR,0.00002,0.0003,,0.003,0.003,Buy BTC,Canceled`,
].join('\n');

const HISTORY_DE = [
  'Handels-ID,Datum/Zeit,Markt,Preis,Abweichung,Betrag in BTC,Betrag,Währung,Transaktionsgebühr,Handelsgebühr BTC,Handelsgebühr BSQ,Käufer-Kaution,Verkäufer-Kaution,Angebotstyp,Status',
  'SYNTHAAA,15.12.2026 14:03:21,BTC/EUR,90000.0000,2.50%,0.01,900,EUR,0.00002,,1.50,0.0015,0.0015,BTC kaufen,Abgeschlossen',
  'SYNTHBBB,14.12.2026 09:15:00,BTC/EUR,95000.0000,-1.00%,0.005,475,EUR,0.00002,0.000075,,0.00075,0.00075,BTC verkaufen,Abgeschlossen',
  'SYNTHCCC,13.12.2026 20:00:00,BTC/EUR,91000.0000,N/A,0.02,1820,EUR,0.00002,0.0003,,0.003,0.003,BTC kaufen,Abgebrochen',
].join('\r\n');

const TRANSACTIONS_EN = [
  'Date/Time,Trade ID,Details,Address,Transaction ID,Amount in BTC,Memo,Confirmations',
  `"Dec 15, 2026 4:40:02${NNBSP}PM",${FULL_ID},Multisig payout,Received with: ${PAYOUT_ADDRESS},${tx(3)},0.0115,,12`,
  `"Dec 15, 2026 2:05:10${NNBSP}PM",${FULL_ID},Multisig deposit,Sent to: ${ESCROW_ADDRESS},${tx(2)},-0.00152,,30`,
  `"Dec 15, 2026 2:03:30${NNBSP}PM",${FULL_ID},Taker and tx fee,Sent to: bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu,${tx(1)},-0.00002,,31`,
  `"Dec 10, 2026 10:00:00${NNBSP}AM",,Received funds,Received with: ${PAYOUT_ADDRESS},${tx(0)},0.05,,500`,
].join('\n');

const TRANSACTIONS_DE = [
  'Datum/Zeit,Handels-ID,Details,Adresse,Transaktions-ID,Betrag in BTC,Notiz,Bestätigungen',
  `15.12.2026 16:40:02,${FULL_ID},Multisig payout,Erhalten mit: ${PAYOUT_ADDRESS},${tx(3)},0.0115,,12`,
  `15.12.2026 14:05:10,${FULL_ID},Multisig deposit,Gesendet nach: ${ESCROW_ADDRESS},${tx(2)},-0.00152,,30`,
  `15.12.2026 14:03:30,${FULL_ID},Taker and tx fee,Gesendet nach: bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu,${tx(1)},-0.00002,,31`,
  `10.12.2026 10:00:00,,Gelder erhalten,Erhalten mit: ${PAYOUT_ADDRESS},${tx(0)},0.05,,500`,
].join('\n');

const BERLIN = { timeZone: 'Europe/Berlin' };

describe('Bisq 1 trade history', () => {
  it('detects the trade history in English and German, never transactions.csv', () => {
    expect(detectImporter(HISTORY_EN)).toBe(bisqImporter);
    expect(detectImporter(HISTORY_DE)).toBe(bisqImporter);
    expect(detectImporter(TRANSACTIONS_EN)).toBeUndefined();
    expect(isBisqTransactions(TRANSACTIONS_EN)).toBe(true);
    expect(isBisqTransactions(TRANSACTIONS_DE)).toBe(true);
    expect(isBisqTransactions(HISTORY_EN)).toBe(false);
    expect(bisqImporter.asksTimeZone).toBe(true);
    expect(bisqImporter.companion?.detect(TRANSACTIONS_DE)).toBe(true);
  });

  it.each([
    ['English', HISTORY_EN, TRANSACTIONS_EN],
    ['German', HISTORY_DE, TRANSACTIONS_DE],
  ])(
    'reads one buy or sell per completed %s trade with its escrow transaction',
    (_, history, txs) => {
      const result = parseBisqTradeHistory(history, { ...BERLIN, companion: txs });
      expect(result.source).toBe('bisq');
      expect(result.drafts).toEqual([
        {
          source: 'bisq',
          kind: 'buy',
          // 14:03:21 in Berlin (UTC+1 in December).
          occurredAt: '2026-12-15T13:03:21.000Z',
          // The trade amount, not the payout, which also returns the buyer's deposit.
          sats: 1_000_000,
          fiatAmount: 900,
          fiatCurrency: 'EUR',
          premiumPercent: 2.5,
          note: 'Bisq trade fee 1.50 BSQ',
          externalRef: 'SYNTHAAA',
          txid: tx(3),
          address: PAYOUT_ADDRESS,
        },
        {
          source: 'bisq',
          kind: 'sell',
          occurredAt: '2026-12-14T08:15:00.000Z',
          sats: 500_000,
          fiatAmount: 475,
          fiatCurrency: 'EUR',
          feeAmount: 7_500,
          feeCurrency: 'BTC',
          premiumPercent: -1,
          externalRef: 'SYNTHBBB',
        },
      ]);
      // The sale is not in transactions.csv, so it has no transaction ID to suggest.
      expect(result.warnings).toEqual({ 1: [BISQ_REASONS.noPayout] });
      // The cancelled offer is left out on purpose and counted.
      expect(result.skipped).toEqual([{ line: 4, reason: BISQ_REASONS.cancelled, ignored: true }]);
      expect(result.lines).toEqual([2, 3]);
    },
  );

  it('reads no time without a chosen zone and has no UTC default', () => {
    const result = parseBisqTradeHistory(HISTORY_EN);
    expect(result.drafts).toEqual([]);
    expect(result.skipped.map((row) => row.reason)).toEqual([
      BISQ_REASONS.timeZone,
      BISQ_REASONS.timeZone,
      BISQ_REASONS.cancelled,
    ]);
    expect(bisqImporter.parse(HISTORY_EN, { timeZone: 'Not/AZone' }).drafts).toEqual([]);
  });

  it('applies the chosen zone with its summer time and accepts older plain-space dates', () => {
    const summer = HISTORY_EN.replace(
      `"Dec 15, 2026 2:03:21${NNBSP}PM"`,
      '"Jul 1, 2026 2:03:21 PM"',
    );
    const [buy] = parseBisqTradeHistory(summer, BERLIN).drafts;
    expect(buy.occurredAt).toBe('2026-07-01T12:03:21.000Z');
    const [utc] = parseBisqTradeHistory(summer, { timeZone: 'UTC' }).drafts;
    expect(utc.occurredAt).toBe('2026-07-01T14:03:21.000Z');
  });

  it('without transactions.csv keeps the trades but suggests no transaction', () => {
    const result = parseBisqTradeHistory(HISTORY_DE, BERLIN);
    expect(result.drafts.map((draft) => [draft.kind, draft.txid, draft.address])).toEqual([
      ['buy', undefined, undefined],
      ['sell', undefined, undefined],
    ]);
    expect(result.warnings).toEqual({});
  });

  it('reports mediated, arbitrated, altcoin and BSQ trades instead of guessing', () => {
    const header = HISTORY_EN.split('\n')[0];
    const row = (market: string, type: string, status: string, id = 'SYNTHX') =>
      `${id},"Dec 1, 2026 1:00:00 PM",${market},90000.0000,N/A,0.01,900,EUR,0.00002,0.0001,,0.0015,0.0015,${type},${status}`;
    const result = parseBisqTradeHistory(
      [
        header,
        row('BTC/EUR', 'Buy BTC', 'Mediated'),
        row('BTC/EUR', 'BTC kaufen', 'Vermittelt'),
        row('XMR/BTC', 'Buy XMR', 'Completed'),
        row('BSQ/BTC', 'Buy BSQ', 'Confirmed'),
        row('BTC/EUR', 'Buy BTC', 'N/A'),
        row('BTC/EUR', 'Something', 'Completed'),
      ].join('\n'),
      BERLIN,
    );
    expect(result.drafts).toEqual([]);
    expect(result.skipped.map((skipped) => skipped.reason)).toEqual([
      BISQ_REASONS.mediated,
      BISQ_REASONS.arbitrated,
      BISQ_ALTCOIN_PREFIX + 'XMR/BTC',
      BISQ_REASONS.bsqSwap,
      BISQ_REASONS.status,
      BISQ_REASONS.offerType,
    ]);
    expect(result.skipped.every((skipped) => !skipped.ignored)).toBe(true);
  });

  it('reports a completed trade whose payout is not the amount plus deposit, or that had a dispute', () => {
    const mediated = TRANSACTIONS_EN.replace(',0.0115,', ',0.0105,');
    const first = parseBisqTradeHistory(HISTORY_EN, { ...BERLIN, companion: mediated });
    expect(first.drafts.map((draft) => draft.externalRef)).toEqual(['SYNTHBBB']);
    expect(first.skipped[0]).toEqual({ line: 2, reason: BISQ_REASONS.payoutDiffers });

    const dispute = `${TRANSACTIONS_EN}\n"Dec 20, 2026 1:00:00 PM",${FULL_ID},Dispute payout,Received with: ${PAYOUT_ADDRESS},${tx(9)},0.002,,1`;
    const second = parseBisqTradeHistory(HISTORY_EN, { ...BERLIN, companion: dispute });
    expect(second.skipped[0]).toEqual({ line: 2, reason: BISQ_REASONS.dispute });
  });

  it("checks a seller's payout against the seller deposit", () => {
    const id = 'SYNTHBBB-00000000-0000-4000-8000-000000000002-196';
    const sale = (payout: string) =>
      [
        TRANSACTIONS_EN.split('\n')[0],
        `"Dec 14, 2026 9:20:00 AM",${id},Multisig deposit,Sent to: ${ESCROW_ADDRESS},${tx(5)},-0.00577,,30`,
        `"Dec 16, 2026 9:20:00 AM",${id},Multisig payout,Received with: ${PAYOUT_ADDRESS},${tx(6)},${payout},,10`,
      ].join('\n');
    const kept = parseBisqTradeHistory(HISTORY_EN, { ...BERLIN, companion: sale('0.00075') });
    expect(kept.drafts[1]).toMatchObject({ kind: 'sell', txid: tx(5) });
    expect(kept.drafts[1].address).toBeUndefined();
    const reported = parseBisqTradeHistory(HISTORY_EN, { ...BERLIN, companion: sale('0.0006') });
    expect(reported.drafts.map((draft) => draft.kind)).toEqual(['buy']);
    expect(reported.skipped.map((row) => row.reason)).toContain(BISQ_REASONS.payoutDiffers);
  });

  it('takes the short trade ID before the first dash', () => {
    expect(bisqShortId(FULL_ID)).toBe('SYNTHAAA');
    expect(bisqShortId(' XFMWYDTH ')).toBe('XFMWYDTH');
  });
});

// Escrow links, on a synthetic wallet in the style of the provenance tests.
const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[2] = 12;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const output = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const outside = (n: number, btc: number): TxInput => ({
  txid: id(900 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: output(0, 200 + n, btc).scriptPubKey },
});
const spend = (n: number, vout = 0): TxInput => ({ txid: id(n), vout });
const chainTx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height, blocktime: 1_800_000_000 + height * 600 },
});

const BISQ_WALLET: Wallet = {
  id: uuid(1),
  name: 'Bisq',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2, 3, 4, 5, 6].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};

function escrowWorkspace(trades: Trade[]): Workspace {
  const workspace = createWorkspace('Bisq', 'mainnet');
  workspace.wallets.definitions = [BISQ_WALLET];
  const transactions = [
    // Funding of the Bisq wallet.
    chainTx(1, [outside(1, 0.11)], [output(0, 1, 0.05), output(1, 4, 0.05)], 100),
    // Buy: the deposit spends the user's coin and the seller's; output 0 is the 2-of-2 escrow.
    chainTx(
      2,
      [spend(1, 0), outside(2, 0.02)],
      [output(0, 70, 0.0145), output(1, 2, 0.04848), output(2, 71, 0.007)],
      101,
    ),
    // Buy payout: trade amount plus the buyer's deposit to the user, the seller's deposit back.
    chainTx(3, [spend(2, 0)], [output(0, 3, 0.0115), output(1, 72, 0.0015)], 102),
    // Sale: the deposit pays the trade amount and the seller's deposit into the escrow.
    chainTx(
      4,
      [spend(1, 1), outside(3, 0.003)],
      [output(0, 73, 0.0065), output(1, 5, 0.04423), output(2, 74, 0.0015)],
      103,
    ),
    // Sale payout: the seller's deposit back to the user, the rest to the buyer.
    chainTx(5, [spend(4, 0)], [output(0, 75, 0.0057), output(1, 6, 0.00075)], 104),
  ];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  workspace.trades = { entries: trades };
  return workspace;
}

const trade = (n: number, kind: 'buy' | 'sell', txid: string, source = 'bisq'): Trade => ({
  id: uuid(100 + n),
  kind,
  occurredAt: '2027-01-15T10:00:00.000Z',
  sats: kind === 'buy' ? 1_000_000 : 500_000,
  source,
  externalRef: `SYNTH${n}`,
  reportedTxid: txid,
});

const suggest = (workspace: Workspace) =>
  suggestBisqEscrowLinks(
    computeProvenance(workspace),
    workspace.chainData.transactions,
    workspace.trades?.entries ?? [],
  );

describe('Bisq escrow links', () => {
  it('suggests the deposit output to payout link of a buy and a sale', () => {
    const workspace = escrowWorkspace([trade(1, 'buy', id(3)), trade(2, 'sell', id(4))]);
    expect(suggest(workspace)).toEqual([
      {
        tradeId: uuid(101),
        externalRef: 'SYNTH1',
        kind: 'buy',
        outflowOutputIds: [outpointReference(id(2), 0)],
        inflowTransactionId: id(3),
      },
      {
        tradeId: uuid(102),
        externalRef: 'SYNTH2',
        kind: 'sell',
        outflowOutputIds: [outpointReference(id(4), 0)],
        inflowTransactionId: id(5),
      },
    ]);
  });

  it('suggests nothing once linked, for other sources, or without a transaction', () => {
    const linked = linkInflowToOutflows(escrowWorkspace([trade(1, 'buy', id(3))]), {
      id: uuid(50),
      inflowTransactionId: id(3),
      outflowOutputIds: [outpointReference(id(2), 0)],
      provider: 'other',
    });
    expect(suggest(linked)).toEqual([]);
    expect(suggest(escrowWorkspace([trade(1, 'buy', id(3), 'kraken-ledger')]))).toEqual([]);
    const { reportedTxid: _txid, ...withoutTxid } = trade(1, 'buy', id(3));
    expect(suggest(escrowWorkspace([withoutTxid]))).toEqual([]);
    // A buy pointing at a transaction that is no payout from a wallet payment.
    expect(suggest(escrowWorkspace([trade(1, 'buy', id(1))]))).toEqual([]);
  });

  it('links a buy with Bisq as the source of the bitcoin bought, beside the deposit', () => {
    const bisqParty = uuid(60);
    const workspace = saveCounterparty(
      escrowWorkspace([{ ...trade(1, 'buy', id(3)), counterpartyId: bisqParty }]),
      { id: bisqParty, name: 'Bisq' },
    );
    workspace.chainData.transactions[id(6)] = chainTx(6, [spend(3)], [output(0, 3, 0.01149)], 105);
    const funded = setProvenanceClass(workspace, [outpointReference(id(1), 0)], 'kyc', {
      kyc: '#5d83d4',
      noKyc: '#a4c977',
    });
    const before = computeProvenance(funded);
    const linked = linkBisqEscrows(funded, suggest(funded), before, () => uuid(52));
    const after = computeProvenance(linked);
    const depositSources = before.outputs.get(outpointReference(id(1), 0))!.sourceIds;
    const sourceIds = [...depositSources, `party:${bisqParty}`];
    expect(after.bridges.get(id(3))).toMatchObject({
      kind: 'link',
      incomplete: false,
      bisqPurchase: {
        purchaseSourceId: `party:${bisqParty}`,
        purchaseSats: 1_000_000,
        depositSats: 150_000,
        depositSourceIds: depositSources,
        depositStatus: 'kyc',
      },
    });
    expect(after.transactions.get(id(3))).toMatchObject({
      assignedSenderIds: [bisqParty],
      senderSourceIds: sourceIds,
      incomplete: false,
    });
    expect(after.transactions.get(id(2))?.senderSourceIds).toContain(`outside:${id(2)}`);
    for (const n of [3, 6])
      expect(after.outputs.get(outpointReference(id(n), 0))).toMatchObject({
        sourceIds,
        status: 'mixed',
        unclassified: false,
        incomplete: false,
      });
    expect(after.contaminationEvents.find((event) => event.transactionId === id(3))).toMatchObject({
      kycSourceIds: depositSources,
      noKycSourceIds: [`party:${bisqParty}`],
    });
  });

  it.each([
    ['missing', undefined],
    ['equal to the payout', 1_150_000],
    ['above the payout', 1_200_000],
  ] as const)('leaves a %s purchase amount unresolved without inheriting the seller', (_, sats) => {
    const buy = { ...trade(1, 'buy', id(3)), txid: id(3) };
    const workspace = setProvenanceClass(
      escrowWorkspace([buy]),
      [outpointReference(id(1), 0)],
      'kyc',
      { kyc: '#5d83d4', noKyc: '#a4c977' },
    );
    workspace.chainData.transactions[id(6)] = chainTx(6, [spend(3)], [output(0, 3, 0.01149)], 105);
    const linked = linkBisqEscrows(
      workspace,
      suggest(workspace),
      computeProvenance(workspace),
      () => uuid(52),
    );
    const imported = withCurrentTaxSources(linked);
    const edited = withCurrentTaxSources(
      saveTrade(imported, { ...imported.trades!.entries[0], sats }),
    );
    const result = computeProvenance(edited);
    expect(buildTradeLedger(edited, result).rows[0].sats).toBe(sats);
    expect(result.bridges.get(id(3))).toMatchObject({ incomplete: true, bisqPurchase: 'unknown' });
    expect(result.transactions.get(id(3))?.incomplete).toBe(true);
    const payout = result.outputs.get(outpointReference(id(3), 0))!;
    expect(payout.incomplete).toBe(true);
    expect(payout.status).toBe('mixed');
    expect(result.contaminationEvents.map((event) => event.transactionId)).toEqual([id(3)]);
    expect(payout.sourceIds).not.toContain(`outside:${id(2)}`);
  });

  it('does not choose between competing imported amounts for one payout', () => {
    const workspace = escrowWorkspace([
      trade(1, 'buy', id(3)),
      { ...trade(2, 'buy', id(3)), sats: 950_000 },
    ]);
    const linked = linkBisqEscrows(
      workspace,
      suggest(workspace),
      computeProvenance(workspace),
      () => uuid(52),
    );
    const result = computeProvenance(linked);
    expect(result.bridges.get(id(3))).toMatchObject({ incomplete: true, bisqPurchase: 'unknown' });
    expect(result.outputs.get(outpointReference(id(3), 0))?.sourceIds).not.toContain(
      `outside:${id(2)}`,
    );
  });

  it("keeps a sale's existing escrow funding without adding a purchase", () => {
    const bisqParty = uuid(60);
    const sale = saveCounterparty(
      escrowWorkspace([{ ...trade(2, 'sell', id(4)), counterpartyId: bisqParty }]),
      { id: bisqParty, name: 'Bisq' },
    );
    const sold = linkBisqEscrows(sale, suggest(sale), computeProvenance(sale), () => uuid(53));
    const result = computeProvenance(sold);
    expect(result.transactions.get(id(5))?.assignedSenderIds).toEqual([]);
    expect(result.bridges.get(id(5))?.bisqPurchase).toBeUndefined();
    expect(result.outputs.get(outpointReference(id(5), 1))?.sourceIds).toEqual(
      result.transactions.get(id(4))?.senderSourceIds,
    );
  });

  it.each([
    ['deposit', 'csv'],
    ['sell', 'csv'],
    ['deposit', 'bisq'],
  ] as const)('does not suggest a mixed transaction for a %s from %s', (kind, source) => {
    const entry = { ...trade(2, 'sell', id(4), source), kind, accountId: uuid(70) };
    const workspace = createVenueAccount(escrowWorkspace([]), {
      id: entry.accountId,
      counterpartyId: uuid(71),
      name: 'Test venue',
      colors: { kyc: '#5d83d4', noKyc: '#a4c977' },
    });
    workspace.trades!.entries.push(entry);
    const provenance = computeProvenance(workspace);
    const row = buildTradeLedger(workspace, provenance).rows.find((r) => r.id === entry.id)!;
    expect(row.kind).toBe(kind);
    expect(
      suggestTradeMatches(workspace, provenance, row).map((match) => match.txid),
    ).not.toContain(id(4));
  });

  it("suggests a sale's reported deposit transaction, which has inputs of both traders", () => {
    const workspace = escrowWorkspace([trade(2, 'sell', id(4))]);
    const provenance = computeProvenance(workspace);
    expect(provenance.transactions.get(id(4))?.kind).toBe('mixed');
    const row = buildTradeLedger(workspace, provenance).rows.find((r) => r.id === uuid(102))!;
    const [match] = suggestTradeMatches(workspace, provenance, row);
    // What the seller put in: their input of 5,000,000 sats less their change of 4,423,000.
    expect(match).toMatchObject({ txid: id(4), sats: 577_000 });
    expect(match.reasons).toContain('txid');
  });

  it('gives the payout the provenance of the coins that funded the deposit once linked', () => {
    const workspace = escrowWorkspace([trade(1, 'buy', id(3))]);
    const [suggestion] = suggest(workspace);
    const linked = linkInflowToOutflows(workspace, {
      id: uuid(51),
      inflowTransactionId: suggestion.inflowTransactionId,
      outflowOutputIds: suggestion.outflowOutputIds,
      provider: 'other',
    });
    const before = computeProvenance(workspace);
    const after = computeProvenance(linked);
    const funding = after.outputs.get(outpointReference(id(1), 0))!.sourceIds;
    expect(funding.length).toBeGreaterThan(0);
    expect(before.outputs.get(outpointReference(id(3), 0))!.sourceIds).not.toEqual(
      expect.arrayContaining([...funding]),
    );
    expect(after.bridges.get(id(3))?.kind).toBe('link');
    expect(after.outputs.get(outpointReference(id(3), 0))!.sourceIds).toEqual(
      expect.arrayContaining([...funding]),
    );
  });
});
