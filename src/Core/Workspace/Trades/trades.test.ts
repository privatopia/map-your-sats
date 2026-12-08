import { venueAccountSummaries } from './venueAccounts';
import { computeLedgerLots } from './ledgerLots';
import { ledgerFifoSteps } from './fifoSteps';
import { computePooledFifo, eurValueQuestions } from './pooledFifo';
import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from '../Counterparties/counterparties';
import { planEntityRemoval, removeWorkspaceEntity } from '../entityRemoval';
import { createWorkspacePersistence } from '../Persistence';
import { WorkspaceStore } from '../Session/WorkspaceStore';
import type { Workspace } from '../workspace';
import {
  addTradeDrafts,
  coveringPurchaseMatches,
  enteredCoveringPurchases,
  importTradeDrafts,
  ledgerTradeIdentities,
} from './addTradeDrafts';
import { findDuplicates } from './import/registry';
import { buildTradeLedger, nextMissing, seriesPriceAt } from './ledger';
import type { PricePoint } from './prices/priceSeries';
import { filterLedger, ledgerCharts, ledgerKpis, sortLedger } from './ledgerQuery';
import type { TradeDraft } from './tradeDraft';
import {
  answerEurValues,
  createVenueAccount,
  enterCoveringPurchase,
  removePaymentAccount,
  removeTrade,
  removeVenueAccount,
  savePaymentAccount,
  saveTrade,
  setCostBasisMethod,
  unlinkTrade,
} from './tradeEdits';
import {
  DALI_INTRA_COLUMNS,
  KASSIBER_COLUMNS,
  exportBip329Rates,
  exportDaliRp2,
  exportKassiberCsv,
  exportLedgerCsv,
  satsToBtc,
  tradeNames,
} from './tradeExports';
import { parseTradeRecords, type Trade } from './tradeRecords';
import { addFiatEvidence, setTransactionFiat, transactionFiat } from './transactionTrade';

const colors = { kyc: '#5d83d4', noKyc: '#a4c977' };
const id = (n: number) => `50000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const VENUE = id(1);
const ACCOUNT = id(2);
const JOE = id(3);
const BANK = id(4);
const txid = 'c'.repeat(64);

/** A workspace with a KYC venue account, a P2P person and a bank payment account. */
function fixture(): Workspace {
  let workspace = createWorkspace('Public trades fixture', 'testnet4');
  workspace = createVenueAccount(workspace, {
    id: ACCOUNT,
    counterpartyId: VENUE,
    name: 'Kraken account',
    kycClass: 'kyc',
    colors,
  });
  workspace = saveCounterparty(workspace, { id: JOE, name: 'Joe' });
  workspace = savePaymentAccount(workspace, {
    id: BANK,
    name: 'N26 current account',
    type: 'bank',
    ibanLast4: 'de89 3704 0044 0532 0130 00',
  });
  return workspace;
}

const venueBuy = (n: number, at: string, sats: number, fiat: number, fee = 0): Trade => ({
  id: id(100 + n),
  kind: 'buy',
  source: 'csv',
  occurredAt: at,
  sats,
  fiatAmount: fiat,
  fiatCurrency: 'EUR',
  ...(fee ? { feeAmount: fee, feeCurrency: 'EUR' as const } : {}),
  accountId: ACCOUNT,
  paymentAccountId: BANK,
});

describe('trade records', () => {
  it('opens a venue account on a new own-account counterparty with its class', () => {
    const workspace = fixture();
    expect(workspace.counterparties?.definitions.find((party) => party.id === VENUE)).toMatchObject(
      {
        rampKind: 'own-account',
      },
    );
    expect(workspace.trades?.venueAccounts).toEqual([{ id: ACCOUNT, counterpartyId: VENUE }]);
    // Only the last four IBAN characters are kept.
    expect(workspace.trades?.paymentAccounts?.[0].ibanLast4).toBe('3000');
    expect(() =>
      createVenueAccount(workspace, { id: id(9), counterpartyId: VENUE, colors }),
    ).toThrow();
  });

  it('round-trips trades, accounts and settings through an encrypted export', async () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10T10:00:00Z', 1_000_000, 900, 2.5));
    workspace = saveTrade(workspace, {
      id: id(200),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-02-01',
      fiatAmount: 400,
      fiatCurrency: 'EUR',
      premiumPercent: 5,
      counterpartyId: JOE,
      evidence: [{ name: 'receipt.jpg', sha256: 'f'.repeat(64) }],
      note: 'Cash meetup',
    });
    workspace = setCostBasisMethod(workspace, 'fifo');
    const persistence = createWorkspacePersistence();
    const file = await persistence.exportFile(workspace, 'public test password');
    expect(await persistence.readFile(new Blob([file.contents]), 'public test password')).toEqual(
      workspace,
    );
  });

  it('is undone and redone like other annotation edits', () => {
    const persistence = {
      initialError: '',
      list: () => [],
      assertCurrent: () => {},
      save: vi.fn(async () => []),
      load: vi.fn(),
      remove: vi.fn(),
      readFile: vi.fn(),
      exportFile: vi.fn(),
    };
    const store = new WorkspaceStore(persistence);
    const workspace = fixture();
    store.open(workspace, 'public test password');
    const session = () => store.getUnlocked(workspace.id)!;
    session().edit((current) => saveTrade(current, venueBuy(1, '2025-01-10', 1_000_000, 900)));
    session().edit((current) => removePaymentAccount(current, BANK));
    expect(session().data.trades?.entries[0].paymentAccountId).toBeUndefined();
    session().undo();
    expect(session().data.trades?.entries[0].paymentAccountId).toBe(BANK);
    session().undo();
    expect(session().data.trades?.entries).toEqual([]);
    session().redo();
    expect(session().data.trades?.entries).toHaveLength(1);
  });

  it('loads trade records saved with the retired exchange declaration and keeps it on save', () => {
    const legacy = {
      exchangeHistoryDeclaration: 'a'.repeat(64),
      depositFunding: {
        history: 'a'.repeat(64),
        answers: { [id(1)]: [{ withdrawal: id(2), sats: 1000 }] },
      },
      entries: [{ id: id(300), kind: 'withdrawal', occurredAt: '2025-03-01', sats: 5000 }],
    };
    const records = parseTradeRecords(legacy);
    expect(records.entries).toEqual(legacy.entries);
    const saved = saveTrade(
      { ...fixture(), trades: records },
      { ...records.entries[0], sats: 6000 },
    );
    // An unrelated edit keeps the retired answers as saved.
    expect(saved.trades).toMatchObject({
      exchangeHistoryDeclaration: legacy.exchangeHistoryDeclaration,
      depositFunding: legacy.depositFunding,
    });
    expect(parseTradeRecords(saved.trades)).toMatchObject({
      depositFunding: legacy.depositFunding,
    });
  });

  it('keeps trades when their venue account closes', () => {
    let workspace = saveTrade(fixture(), {
      id: id(300),
      kind: 'withdrawal',
      occurredAt: '2025-03-01',
      sats: 500_000,
      accountId: ACCOUNT,
    });
    workspace = removeVenueAccount(workspace, ACCOUNT);
    const [row] = buildTradeLedger(workspace, undefined).rows;
    expect(row.trade).not.toHaveProperty('accountId');
    expect(row.issues).toEqual([]);
    expect(removeTrade(workspace, id(300)).trades?.entries).toEqual([]);
  });

  it('unlinks a trade of its own when its transaction is removed, and drops a fiat record', () => {
    let workspace = setTransactionFiat(fixture(), txid, { amount: 10 });
    const other = 'd'.repeat(64);
    workspace = setTransactionFiat(workspace, other, { amount: 20 });
    workspace = saveTrade(workspace, { ...workspace.trades!.entries[1], kind: 'buy', sats: 5000 });
    for (const id of [txid, other]) {
      workspace.chainData.transactions[id] = {
        txid: id,
        vin: [{ coinbase: '00' }],
        vout: [{ n: 0, value: 1, scriptPubKey: { hex: '0014' + '11'.repeat(20) } }],
      };
    }
    workspace.view.graphNodeIds = [`tx:${txid}`, `tx:${other}`];
    expect(planEntityRemoval(workspace, `tx:${other}`)).toMatchObject({ annotationCount: 1 });
    const removed = removeWorkspaceEntity(
      removeWorkspaceEntity(workspace, `tx:${txid}`),
      `tx:${other}`,
    );
    expect(transactionFiat(removed, txid)).toBeUndefined();
    const kept = removed.trades!.entries.find((trade) => trade.fiatAmount === 20)!;
    expect(kept).toMatchObject({ kind: 'buy', sats: 5000 });
    expect(kept).not.toHaveProperty('txid');
  });
});

describe('editing the fiat values of a linked trade', () => {
  it('keeps the currency and confirmed EUR value when evidence is attached', () => {
    let workspace = setTransactionFiat(fixture(), txid, { amount: 1100 }, 'USD');
    workspace = saveTrade(workspace, {
      ...workspace.trades!.entries[0],
      kind: 'buy',
      sats: 1e8,
    });
    workspace = answerEurValues(workspace, [
      { tradeId: workspace.trades!.entries[0].id, eur: 1000, source: 'entered' },
    ]);
    const hash = 'ab'.repeat(32);
    const next = addFiatEvidence(workspace, txid, { name: 'receipt.pdf', sha256: hash });
    expect(next.trades!.entries[0]).toMatchObject({
      fiatAmount: 1100,
      fiatCurrency: 'USD',
      eurValue: 1000,
      evidence: [{ sha256: hash }],
    });
  });

  it('keeps an edited trade at its import position, so a same-time tie keeps its order', () => {
    const at = '2024-05-01T10:00:00Z';
    let workspace = setTransactionFiat(fixture(), txid, { amount: 1000, tradeDate: '2024-05-01' });
    // Imported trades: one entered by hand would not enter German FIFO.
    workspace = saveTrade(workspace, {
      ...workspace.trades!.entries[0],
      kind: 'buy',
      sats: 1e8,
      occurredAt: at,
      source: 'csv',
    });
    workspace = saveTrade(workspace, venueBuy(500, at, 1e8, 1500));
    workspace = saveTrade(workspace, { ...workspace.trades!.entries[1], kind: 'sell' });
    const gain = (current: Workspace) => {
      const { rows } = buildTradeLedger(current, undefined);
      return computeLedgerLots(current, rows, [], undefined, 'fifo').disposals[0].gain;
    };
    expect(gain(workspace)).toBe(500);
    const edited = setTransactionFiat(workspace, txid, { method: 'sepa' });
    expect(edited.trades!.entries.map((trade) => trade.id)).toEqual(
      workspace.trades!.entries.map((trade) => trade.id),
    );
    expect(gain(edited)).toBe(500);
  });
});

describe('a confirmed market price after an edit', () => {
  const priceAt = () => 50_000;
  const buyId = id(700);
  /** A buy without a EUR value whose market price the user confirmed or entered. */
  function answered(source: 'market-price' | 'entered') {
    const workspace = saveTrade(fixture(), {
      id: buyId,
      kind: 'buy',
      source: 'csv',
      occurredAt: '2024-03-01',
      sats: 1e8,
      accountId: ACCOUNT,
    });
    return answerEurValues(workspace, [{ tradeId: buyId, eur: 50_000, source }]);
  }
  const state = (workspace: Workspace) => {
    const { rows } = buildTradeLedger(workspace, undefined, priceAt);
    const step = ledgerFifoSteps(workspace, rows, priceAt).steps[0];
    return {
      asked: eurValueQuestions(rows, priceAt).some((question) => question.id === buyId),
      source: step.eurSource,
      eur: step.eur,
    };
  };
  const trade = (workspace: Workspace) =>
    workspace.trades!.entries.find((entry) => entry.id === buyId)!;

  it.each([
    ['BTC amount', { sats: 2e8 }, 100_000],
    ['date', { occurredAt: '2024-04-01' }, 50_000],
  ] as const)('asks again when the %s changes', (_field, change, eur) => {
    const confirmed = answered('market-price');
    expect(state(confirmed)).toEqual({
      asked: false,
      source: 'market-price-confirmed',
      eur: 50_000,
    });
    const edited = saveTrade(confirmed, { ...trade(confirmed), ...change });
    expect(trade(edited)).not.toHaveProperty('fiatAmount');
    expect(trade(edited)).not.toHaveProperty('fiatAmountSource');
    expect(state(edited)).toEqual({ asked: true, source: 'market-price', eur });
  });

  it('asks again for a credit when its withheld BTC fee changes', () => {
    const creditId = id(701);
    const credit: Trade = {
      id: creditId,
      kind: 'affiliate-credit',
      source: 'csv',
      occurredAt: '2024-03-01',
      sats: 90_000,
      feeAmount: 10_000,
      feeCurrency: 'BTC',
      accountId: ACCOUNT,
    };
    const confirmed = answerEurValues(saveTrade(fixture(), credit), [
      { tradeId: creditId, eur: 50, source: 'market-price' },
    ]);
    const saved = () => confirmed.trades!.entries.find((entry) => entry.id === creditId)!;
    expect(saved()).toMatchObject({ creditBasisEur: 50, fiatAmountSource: 'market-price' });
    const asked = (workspace: Workspace) =>
      eurValueQuestions(buildTradeLedger(workspace, undefined, priceAt).rows, priceAt).find(
        (question) => question.id === creditId,
      );
    expect(asked(confirmed)).toBeUndefined();
    // A note leaves the confirmed value; a new fee changes the gross receipt it valued.
    const noted = saveTrade(confirmed, { ...saved(), note: 'checked' });
    expect(noted.trades!.entries[0]).toMatchObject({ fiatAmountSource: 'market-price' });
    const edited = saveTrade(confirmed, { ...saved(), feeAmount: 20_000 });
    const trade = edited.trades!.entries.find((entry) => entry.id === creditId)!;
    expect(trade).not.toHaveProperty('creditBasisEur');
    expect(trade).not.toHaveProperty('fiatAmountSource');
    expect(asked(edited)).toMatchObject({ sats: 110_000, proposed: 55 });
    // A basis typed over the confirmed one in the editor is the user's own entry.
    const corrected = saveTrade(confirmed, {
      ...saved(),
      creditBasisEur: 60,
      fiatAmountSource: 'entered',
    });
    expect(corrected.trades!.entries.find((entry) => entry.id === creditId)).toMatchObject({
      creditBasisEur: 60,
      fiatAmountSource: 'entered',
    });
  });

  it('keeps an entered EUR value when the BTC amount changes', () => {
    const entered = answered('entered');
    const edited = saveTrade(entered, { ...trade(entered), sats: 2e8 });
    expect(trade(edited)).toMatchObject({ fiatAmount: 50_000, fiatAmountSource: 'entered' });
    expect(state(edited)).toEqual({ asked: false, source: 'entered', eur: 50_000 });
  });
});

describe('the ledger', () => {
  it('reconciles gross Bitvavo buy quantity with the net venue balance after a BTC fee', () => {
    const workspace = saveTrade(fixture(), {
      ...venueBuy(410, '2024-01-01', 100000, 50),
      source: 'bitvavo',
      feeCurrency: 'BTC',
      feeAmount: 1000,
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const accounts = venueAccountSummaries(workspace, rows, undefined);
    expect(accounts[0].balanceSats).toBe(99000);
    for (const method of ['fifo', 'moving-average'] as const) {
      const lots = computeLedgerLots(workspace, rows, accounts, undefined, method);
      expect(lots.open.reduce((s, lot) => s + lot.sats, 0)).toBe(99000);
    }
  });
  it.each([undefined, 0, 100])(
    'carries a credit basis of %s (else the market value) into the BTC fee and later sale',
    (creditBasisEur) => {
      const credit: Trade = {
        id: id(400),
        kind: 'affiliate-credit',
        source: 'csv',
        accountId: ACCOUNT,
        occurredAt: '2024-01-01',
        sats: 90000,
        feeAmount: 10000,
        feeCurrency: 'BTC',
        creditBasisEur,
      };
      let workspace = saveTrade(fixture(), credit);
      workspace = saveTrade(workspace, {
        ...venueBuy(401, '2025-02-01', 90000, 150),
        kind: 'sell',
      });
      const { rows } = buildTradeLedger(workspace, undefined);
      const accounts = venueAccountSummaries(workspace, rows, undefined);
      expect(accounts[0]).toMatchObject({ creditedSats: 90000, boughtSats: 0, balanceSats: 0 });
      expect(ledgerKpis(rows)).toMatchObject({ boughtSats: 0, soldSats: 90000 });
      const lots = computeLedgerLots(workspace, rows, accounts, undefined, 'fifo', () => 100000);
      expect(lots.open).toHaveLength(0);
      expect(lots.review).toEqual([]);
      expect(lots.notes).toEqual([]);
      // Without a documented basis the market value of the gross receipt is the cost. The
      // BTC fee is valued at the credit's own rate, its basis per gross BTC.
      const basis = creditBasisEur ?? 100;
      expect(lots.disposals.map((d) => [d.sats, d.cost, d.proceeds])).toEqual([
        [10000, basis / 10, basis / 10],
        [90000, basis * 0.9, 150],
      ]);
    },
  );

  it('uses the entire documented rebate basis once when the fee is in euros', () => {
    let workspace = saveTrade(fixture(), {
      id: id(403),
      kind: 'rebate-credit',
      source: 'csv',
      accountId: ACCOUNT,
      occurredAt: '2024-01-01',
      sats: 100000,
      creditBasisEur: 42,
      feeAmount: 2,
      feeCurrency: 'EUR',
    });
    workspace = saveTrade(workspace, { ...venueBuy(404, '2025-03-01', 100000, 90), kind: 'sell' });
    const { rows } = buildTradeLedger(workspace, undefined);
    const accounts = venueAccountSummaries(workspace, rows, undefined);
    const lots = computeLedgerLots(workspace, rows, accounts, undefined, 'fifo');
    expect(lots.review).toEqual([]);
    expect(lots.disposals[0]).toMatchObject({ cost: 42, gain: 48 });
  });

  it('keeps venue credits and fiat cash movements separate from buys and sells', () => {
    const occurredAt = '2025-01-01T00:00:00Z';
    const drafts: TradeDraft[] = [
      { kind: 'affiliate-credit', sats: 1200, occurredAt, source: 'example' },
      { kind: 'rebate-credit', sats: 300, occurredAt, source: 'example' },
      {
        kind: 'fiat-deposit',
        sats: 0,
        fiatAmount: 50,
        fiatCurrency: 'EUR',
        occurredAt,
        source: 'example',
      },
      {
        kind: 'fiat-withdrawal',
        sats: 0,
        fiatAmount: 12,
        fiatCurrency: 'EUR',
        feeAmount: 1,
        feeCurrency: 'EUR',
        occurredAt,
        source: 'example',
      },
    ];
    const result = addTradeDrafts(fixture(), drafts, { accountId: ACCOUNT });
    expect(result.rejected).toEqual([]);
    const { rows } = buildTradeLedger(result.workspace, undefined);
    const accounts = venueAccountSummaries(result.workspace, rows, undefined);
    expect(accounts[0]).toMatchObject({
      creditedSats: 1500,
      boughtSats: 0,
      inSats: 1500,
      outSats: 0,
    });
    expect(ledgerKpis(rows)).toMatchObject({ boughtSats: 0, soldSats: 0 });
    const lots = computeLedgerLots(
      result.workspace,
      rows,
      accounts,
      undefined,
      'fifo',
      () => 50000,
    );
    // Only the credits enter the pool, valued at the market price without a documented basis.
    expect(lots.open.map((lot) => [lot.sats, lot.cost]).sort(([a], [b]) => a! - b!)).toEqual([
      [300, 0.15],
      [1200, 0.6],
    ]);
    expect(lots.disposals).toEqual([]);
    expect(lots.review).toEqual([]);
    expect(lots.notes).toEqual([]);
    expect(
      addTradeDrafts(result.workspace, drafts, { accountId: ACCOUNT }).duplicates,
    ).toHaveLength(4);
    expect(
      addTradeDrafts(result.workspace, [{ ...drafts[2], fiatAmount: 60 }], { accountId: ACCOUNT })
        .added,
    ).toHaveLength(1);
  });

  it('marks a trade "?" until it is linked and complete, and walks them with Next missing', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10', 1_000_000, 900));
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'buy',
      source: 'csv',
      occurredAt: '2025-02-01',
    });
    workspace = saveTrade(workspace, {
      id: id(202),
      kind: 'deposit',
      sats: 10_000,
      accountId: ACCOUNT,
    });
    workspace = saveTrade(workspace, {
      id: id(203),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-03-01',
      sats: 1,
      fiatAmount: 1,
      txid,
    });
    workspace = saveTrade(workspace, {
      id: id(204),
      kind: 'withdrawal',
      accountId: ACCOUNT,
      sentToSomeoneElse: true,
    });
    const ledger = buildTradeLedger(workspace, undefined);
    const issues = Object.fromEntries(ledger.rows.map((row) => [row.id, row.issues]));
    expect(issues[id(101)]).toEqual([]);
    expect(issues[id(201)]).toEqual(['link', 'sats', 'fiat']);
    // A transfer between own places needs nothing for tax; a gift needs its amount and date.
    expect(issues[id(202)]).toEqual([]);
    expect(issues[id(204)]).toEqual(['sats', 'date']);
    expect(issues[id(203)]).toEqual(['transaction-not-loaded']);
    expect(ledger.rows.find((row) => row.id === id(101))?.link).toBe('account');
    expect(nextMissing(ledger)?.id).toBe(id(201));
    expect(nextMissing(ledger, id(201))?.id).toBe(id(203));
    expect(nextMissing(ledger, id(203))?.id).toBe(id(204));
    expect(nextMissing(ledger, id(204))?.id).toBe(id(201));
  });

  it('asks for a missing fiat amount while FIFO values it at the market price meanwhile', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'buy',
      source: 'csv',
      occurredAt: '2025-02-01',
      sats: 100_000,
      accountId: ACCOUNT,
    });
    workspace = saveTrade(workspace, {
      id: id(202),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-03-01',
      sats: 50_000,
      accountId: ACCOUNT,
    });
    const priceAt = (date: Date) => (date.getUTCMonth() === 1 ? 90_000 : undefined);
    const issues = (target: Workspace, prices?: typeof priceAt) =>
      Object.fromEntries(
        buildTradeLedger(target, undefined, prices).rows.map((row) => [row.id, row.issues]),
      );
    // A missing amount is a question under either method, with or without a price.
    expect(issues(workspace, priceAt)).toEqual({ [id(201)]: ['fiat'], [id(202)]: ['fiat'] });
    expect(issues(setCostBasisMethod(workspace, 'fifo'), priceAt)[id(201)]).toEqual(['fiat']);
    expect(issues(workspace)[id(201)]).toEqual(['fiat']);
    // Moving average has no market price fill, so the amount is needed.
    expect(issues(setCostBasisMethod(workspace, 'moving-average'), priceAt)[id(201)]).toEqual([
      'fiat',
    ]);
    // The question does not block the tax calculation: it uses the market price meanwhile.
    const filled = computeLedgerLots(
      workspace,
      buildTradeLedger(workspace, undefined, priceAt).rows,
      [],
      undefined,
      'fifo',
      priceAt,
    );
    expect(filled.notes.filter((note) => note.id === id(201))).toEqual([]);
    expect(filled.marketPriced).toEqual([id(201)]);
  });

  it('derives the premium from a price source when none was entered', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10', 1_000_000, 1050));
    workspace = saveTrade(workspace, {
      ...venueBuy(2, '2025-01-11', 1_000_000, 1000),
      premiumPercent: 2,
    });
    const priceAt = (date: Date) => (date.getUTCDate() === 10 ? 100_000 : 90_000);
    const [derived, entered] = buildTradeLedger(workspace, undefined, priceAt).rows;
    expect(derived).toMatchObject({ premiumSource: 'derived', marketPrice: 100_000 });
    expect(derived.premiumPercent).toBeCloseTo(5, 8);
    expect(derived.premiumFiat).toBeCloseTo(50, 8);
    // An entered premium wins over the price source.
    expect(entered).toMatchObject({ premiumSource: 'entered', premiumPercent: 2 });
    expect(entered.marketPrice).toBeCloseTo(1000 / 0.01 / 1.02, 6);
    // Without a price source nothing is derived.
    expect(buildTradeLedger(workspace, undefined).rows[0].premiumPercent).toBeUndefined();
  });

  describe('premium against a price series', () => {
    // Hourly prices: 100,000 EUR at 2025-01-10T00:00Z, rising 200 EUR an hour (4,800 a day).
    const start = Date.parse('2025-01-08T00:00:00Z') / 1000;
    const hourly = seriesPriceAt({
      points: Array.from({ length: 24 * 6 }, (_, hour): PricePoint => [
        start + hour * 3_600,
        (100_000 - 48 * 200 + hour * 200) * 100,
      ]),
    });
    // A buy for 0.01 BTC at exactly the market of 2025-01-10T14:30Z (102,900 EUR).
    const exact = () => saveTrade(fixture(), venueBuy(1, '2025-01-10T14:30:00Z', 1_000_000, 1029));

    it("compares the trade price with the market at the trade's own moment", () => {
      const [row] = buildTradeLedger(exact(), undefined, hourly).rows;
      // Collapsing to the previous day's last point (99,800) used to show about +3.1%.
      expect(row.marketPrice).toBeCloseTo(102_900, 6);
      expect(row.premiumPercent).toBeCloseTo(0, 6);
    });

    it('shows exactly no premium when the difference is worth less than half a cent', () => {
      // €1,029 / 0.01 BTC differs from the interpolated 102,900 only by floating point.
      const [row] = buildTradeLedger(exact(), undefined, hourly).rows;
      expect(row.premiumPercent).toBe(0);
      expect(row.premiumFiat).toBe(0);
      // A cent above the market is a premium, as is a real 0.3%.
      const above = saveTrade(fixture(), venueBuy(1, '2025-01-10T14:30:00Z', 1_000_000, 1029.01));
      const [priced] = buildTradeLedger(above, undefined, hourly).rows;
      expect(priced.premiumPercent).toBeGreaterThan(0);
      const real = saveTrade(fixture(), venueBuy(1, '2025-01-10T14:30:00Z', 1_000_000, 1032.09));
      expect(buildTradeLedger(real, undefined, hourly).rows[0].premiumPercent).toBeCloseTo(0.3, 2);
    });

    it('excludes a fiat fee from the premium', () => {
      const workspace = saveTrade(
        fixture(),
        venueBuy(1, '2025-01-10T14:30:00Z', 1_000_000, 1029, 10),
      );
      const [row] = buildTradeLedger(workspace, undefined, hourly).rows;
      expect(row.netPrice).toBeCloseTo(103_900, 6);
      expect(row.premiumPercent).toBeCloseTo(0, 6);
    });

    it('derives no premium from weekly points', () => {
      const weekly = seriesPriceAt({
        points: [
          [start, 9_000_000],
          [start + 7 * 86_400, 11_000_000],
        ],
      });
      const [row] = buildTradeLedger(exact(), undefined, weekly).rows;
      expect(row.marketPrice).toBeGreaterThan(0);
      expect(row.premiumPercent).toBeUndefined();
      expect(row.premiumFiat).toBeUndefined();
    });

    it("values a date without a time at that day's average in Berlin, without a premium", () => {
      const workspace = saveTrade(fixture(), venueBuy(1, '2025-01-10', 1_000_000, 1000));
      const [row] = buildTradeLedger(workspace, undefined, hourly).rows;
      // Berlin's 2025-01-10 runs from 2025-01-09T23:00Z: hours 23 to 46 after 01-09 00:00.
      expect(row.marketPrice).toBeCloseTo(100_000 - 24 * 200 + 34.5 * 200, 6);
      expect(row.premiumPercent).toBeUndefined();
    });

    it('draws the market line through the market price at each trade', () => {
      let workspace = exact();
      workspace = saveTrade(workspace, venueBuy(2, '2025-01-08T03:20:00Z', 1_000_000, 900));
      workspace = saveTrade(workspace, venueBuy(3, '2025-01-12T21:10:00Z', 1_000_000, 1100));
      const { rows } = buildTradeLedger(workspace, undefined, hourly);
      const { market } = ledgerCharts(rows, hourly, 4);
      const at = market.find((point) => point.time === Date.parse('2025-01-10T14:30:00Z'));
      expect(at?.value).toBeCloseTo(102_900, 6);
      expect(market.map((point) => point.time)).toEqual(
        market.map((point) => point.time).sort((a, b) => a - b),
      );
    });
  });

  it('filters by year, side, counterparty, class, payment account, holder and missing', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2024-12-30', 1_000_000, 900));
    workspace = saveTrade(workspace, venueBuy(2, '2025-01-10', 2_000_000, 1900));
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-06-01',
      sats: 500_000,
      fiatAmount: 520,
      counterpartyId: JOE,
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const ids = (filters: Parameters<typeof filterLedger>[1]) =>
      filterLedger(rows, filters).map((row) => row.id);
    expect(ids({ year: 2025 })).toEqual([id(102), id(201)]);
    expect(ids({ from: '2025-01-10', to: '2025-01-10' })).toEqual([id(102)]);
    expect(ids({ side: 'sell' })).toEqual([id(201)]);
    expect(ids({ counterpartyIds: [JOE] })).toEqual([id(201)]);
    expect(ids({ counterpartyIds: [VENUE] })).toEqual([id(101), id(102)]);
    expect(ids({ rampKinds: ['own-account'] })).toEqual([id(101), id(102)]);
    expect(ids({ kycGroups: ['kyc'] })).toEqual([id(101), id(102)]);
    expect(ids({ kycGroups: ['unknown'] })).toEqual([id(201)]);
    expect(ids({ paymentAccountIds: ['none'] })).toEqual([id(201)]);
    expect(ids({ holders: [`account:${ACCOUNT}`] })).toEqual([id(101), id(102)]);
    expect(ids({ needsInformation: true })).toEqual([id(201)]);
    const names = { counterparty: () => '' };
    expect(sortLedger(rows, 'sats', true, names).map((row) => row.id)).toEqual([
      id(102),
      id(101),
      id(201),
    ]);
  });

  it('filters by the German tax year, not the UTC year', () => {
    let workspace = fixture();
    // 31.12. 23:30 UTC is already New Year's Day in Berlin.
    workspace = saveTrade(workspace, venueBuy(1, '2024-12-31T23:30:00Z', 1_000_000, 900));
    workspace = saveTrade(workspace, venueBuy(2, '2024-12-31T22:30:00Z', 1_000_000, 900));
    const { rows } = buildTradeLedger(workspace, undefined);
    const ids = (year: number) => filterLedger(rows, { year }).map((row) => row.id);
    expect(ids(2025)).toEqual([id(101)]);
    expect(ids(2024)).toEqual([id(102)]);
  });

  it('sums KPIs in EUR, keeping other currencies and unknown values apart', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10', 1_000_000, 900, 10));
    workspace = saveTrade(workspace, {
      ...venueBuy(2, '2025-01-11', 1_000_000, 1100),
      premiumPercent: 10,
    });
    workspace = saveTrade(workspace, {
      ...venueBuy(3, '2025-01-12', 500_000, 600),
      fiatCurrency: 'USD',
    });
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-02-01',
      sats: 500_000,
      fiatAmount: 550,
      premiumPercent: 5,
      counterpartyId: JOE,
      feeAmount: 2_000,
      feeCurrency: 'BTC',
    });
    const kpis = ledgerKpis(buildTradeLedger(workspace, undefined).rows);
    expect(kpis).toMatchObject({
      boughtSats: 2_500_000,
      soldSats: 500_000,
      netSats: 2_000_000,
      spent: 2000,
      received: 550,
      feesFiat: 10,
      feesSats: 2_000,
      averageBuyPrice: 100_000,
      averageBuyPriceWithFees: 100_500,
      averageSellPrice: 110_000,
      otherCurrencyRows: 1,
      boughtByClass: { kyc: 2_500_000, nokyc: 0, mixed: 0, unknown: 0 },
    });
    expect(kpis.sellPriceDifference).toBeCloseTo(550 - 550 / 1.05, 8);
    expect(kpis.comparisons.sell).toEqual({ known: 1, total: 1 });
    expect(kpis.premiumPaid).toBeCloseTo(100, 8);
    // Joe has no ramp kind, so his sale is not a P2P platform premium.
    expect(kpis.premiumEarned).toBeUndefined();
    expect(ledgerKpis([]).spent).toBeUndefined();
  });

  it('builds chart series and degrades without a price source', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10', 1_000_000, 900));
    workspace = saveTrade(workspace, { ...venueBuy(2, '2025-03-10', 500_000, 400), kind: 'sell' });
    const { rows } = buildTradeLedger(workspace, undefined);
    const plain = ledgerCharts(rows);
    expect(plain.holdings.map((point) => point.value)).toEqual([0.01, 0.005]);
    expect(plain.trades.map((point) => point.kind)).toEqual(['buy', 'sell']);
    expect(plain.market).toEqual([]);
    const priced = ledgerCharts(rows, () => 95_000, 4);
    expect(priced.market).toHaveLength(5);
  });
});

describe('importer entry point', () => {
  const drafts: TradeDraft[] = [
    {
      source: 'kraken-ledger',
      externalRef: 'L1',
      kind: 'buy',
      occurredAt: '2025-01-10T10:00:00Z',
      sats: 1_000_000,
      fiatAmount: 900.004,
      fiatCurrency: 'EUR',
      feeAmount: 2.5,
      feeCurrency: 'EUR',
    },
    {
      source: 'kraken-ledger',
      externalRef: 'L2',
      kind: 'withdrawal',
      occurredAt: '2025-01-12T10:00:00Z',
      sats: 999_000,
      feeAmount: 1000,
      feeCurrency: 'BTC',
      txid: 'A'.repeat(64),
      address: 'tb1qexampleaddress',
    },
    {
      source: 'kraken-ledger',
      externalRef: 'L1',
      kind: 'buy',
      occurredAt: '2025-01-10T10:00:00Z',
      sats: 1,
    },
    { source: 'kraken-ledger', kind: 'buy', occurredAt: 'yesterday', sats: 5 },
  ];

  it('persists reviewed drafts once, skipping duplicates by source and reference', () => {
    let n = 500;
    const result = addTradeDrafts(
      fixture(),
      drafts,
      { accountId: ACCOUNT, paymentAccountId: BANK },
      { createId: () => id(n++) },
    );
    expect(result.added).toHaveLength(2);
    expect(result.duplicates).toEqual([drafts[2]]);
    expect(result.rejected).toEqual([{ draft: drafts[3], reason: expect.any(String) }]);
    expect(result.workspace.trades?.entries.slice(-2)).toEqual([
      expect.objectContaining({
        kind: 'buy',
        fiatAmount: 900,
        accountId: ACCOUNT,
        source: 'kraken-ledger',
      }),
      expect.objectContaining({
        kind: 'withdrawal',
        feeAmount: 1000,
        feeCurrency: 'BTC',
        reportedTxid: 'a'.repeat(64),
        address: 'tb1qexampleaddress',
      }),
    ]);
    // A reported txid is only a suggestion; a withdrawal asks for nothing to be linked.
    const withdrawal = buildTradeLedger(result.workspace, undefined).rows.find(
      (row) => row.kind === 'withdrawal',
    )!;
    expect(withdrawal.trade.txid).toBeUndefined();
    expect(withdrawal.issues).toEqual([]);
    // Importing the same file again adds nothing: the import preview flags the same rows.
    expect(findDuplicates(drafts.slice(0, 2), ledgerTradeIdentities(result.workspace))).toEqual([
      true,
      true,
    ]);
    const again = addTradeDrafts(result.workspace, drafts.slice(0, 2), { accountId: ACCOUNT });
    expect(again.added).toEqual([]);
    expect(again.workspace).toBe(result.workspace);
    // A duplicate the user chose in the review is kept.
    const chosen = addTradeDrafts(result.workspace, [drafts[0]], {}, { keepDuplicates: true });
    expect(chosen.added).toHaveLength(1);
  });
});

describe('exports', () => {
  function exported() {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10T10:00:00Z', 1_000_000, 900, 2.5));
    workspace = saveTrade(workspace, {
      id: id(301),
      kind: 'withdrawal',
      occurredAt: '2025-01-12T10:00:00Z',
      sats: 999_000,
      feeAmount: 1000,
      feeCurrency: 'BTC',
      accountId: ACCOUNT,
    });
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2025-02-01',
      sats: 500_000,
      fiatAmount: 520,
      counterpartyId: JOE,
      note: '=HYPERLINK("x")',
      paymentAccountId: BANK,
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    return { rows, names: tradeNames(workspace) };
  }

  it('writes every column to plain CSV without IBAN digits and neutralises formulas', () => {
    const { rows, names } = exported();
    const content = exportLedgerCsv(rows, names);
    const lines = content.trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[0].split(',')).toContain('payment_account');
    expect(content).toContain('N26 current account');
    expect(content).not.toContain('3000');
    expect(content).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain('0.01000000');
    expect(satsToBtc(123)).toBe('0.00000123');
  });

  it('exports a fee recorded in EUR on a trade settled in another currency', () => {
    const workspace = saveTrade(fixture(), {
      ...venueBuy(600, '2025-01-10T10:00:00Z', 1e8, 1100),
      fiatCurrency: 'USD',
      feeAmount: 10,
      feeCurrency: 'EUR',
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const [header, line] = exportLedgerCsv(rows, tradeNames(workspace)).trim().split('\r\n');
    const cells = Object.fromEntries(
      header.split(',').map((name, i) => [name, line.split(',')[i]]),
    );
    expect(cells).toMatchObject({ fiat_currency: 'USD', fee: '10.00', fee_currency: 'EUR' });
  });

  it('writes the Kassiber generic columns', () => {
    const { rows, names } = exported();
    const lines = exportKassiberCsv(rows, names).trim().split('\r\n');
    // Kassiber docs/reference/imports.md, "Generic transaction imports".
    expect(lines[0]).toBe(
      'occurred_at,txid,id,direction,asset,amount,fee,fiat_rate,fiat_value,kind,description,counterparty',
    );
    expect(lines[0]).toBe(KASSIBER_COLUMNS.join(','));
    // Kassiber takes a fee in BTC only: the EUR fee stays out of fiat_value and is named.
    expect(lines[1].split(',')).toEqual([
      '2025-01-10T10:00:00Z',
      '',
      id(101),
      'in',
      'BTC',
      '0.01000000',
      '',
      '90000.00',
      '900.00',
      'buy',
      expect.stringContaining('2.50 EUR'),
      'Kraken account',
    ]);
    // A venue withdrawal leaves the account: outbound, with its BTC fee.
    expect(lines[2]).toContain(`,${id(301)},out,BTC,0.00999000,0.00001000,,,withdrawal,`);
    expect(lines[3]).toContain(',out,BTC,0.00500000,,104000.00,520.00,sell,');
  });

  it('writes dali-rp2 manual in, out and intra files', () => {
    const { rows, names } = exported();
    const files = exportDaliRp2(rows, names);
    // dali-rp2 src/dali/plugin/input/csv/manual.py column indexes (the header is ignored).
    const [inHeader, buy] = files.in.trim().split('\r\n');
    expect(inHeader).toBe(
      'Unique ID,Timestamp,Asset,Exchange,Holder,Transaction Type,Spot Price,Crypto In,Crypto Fee,Fiat In No Fee,Fiat In With Fee,Fiat Fee,Notes',
    );
    expect(files.out.split('\r\n')[0]).toBe(
      'Unique ID,Timestamp,Asset,Exchange,Holder,Transaction Type,Spot Price,Crypto Out No Fee,Crypto Fee,Crypto Out With Fee,Fiat Out No Fee,Fiat Fee,Notes',
    );
    expect(buy.split(',')).toEqual([
      id(101),
      '2025-01-10T10:00:00Z',
      'BTC',
      'Kraken account',
      'me',
      'BUY',
      '90000.00',
      '0.01000000',
      '',
      '900.00',
      '902.50',
      '2.50',
      '',
    ]);
    expect(files.out).toContain(',SELL,');
    const [intraHeader, move] = files.intra.trim().split('\r\n');
    expect(intraHeader).toBe(
      'Unique ID,Timestamp,Asset,From Exchange,From Holder,To Exchange,To Holder,Spot Price,Crypto Sent,Crypto Received,Notes',
    );
    expect(intraHeader).toBe(DALI_INTRA_COLUMNS.join(','));
    expect(move.split(',').slice(3, 10)).toEqual([
      'Kraken account',
      'me',
      'Wallets',
      'me',
      '__unknown',
      '0.01000000',
      '0.00999000',
    ]);
  });

  it('writes BIP-329 rate and fmv only for linked purchases and sales with a price', () => {
    const { rows } = exported();
    expect(exportBip329Rates(rows, undefined).recordCount).toBe(0);
    const linked = rows.map((row) =>
      row.kind === 'sell' ? { ...row, trade: { ...row.trade, txid } } : row,
    );
    const { content, recordCount } = exportBip329Rates(linked, undefined);
    expect(recordCount).toBe(1);
    expect(JSON.parse(content)).toEqual({
      type: 'tx',
      ref: txid,
      rate: { EUR: 104_000 },
      fmv: { EUR: 520 },
    });
  });
});

describe('a confirmed EUR value', () => {
  const tradeId = '50000000-0000-4000-8000-000000000401';
  const txid = 'ab'.repeat(32);
  const derived = { kind: 'buy', sats: 1_000_000, occurredAt: '2024-01-01T10:00:00.000Z' } as const;

  it.each([
    ['in EUR', { kind: 'buy', fiatAmount: 1000, fiatCurrency: 'EUR' }],
    ['for another currency', { fiatAmount: 1100, fiatCurrency: 'USD', eurValue: 1000 }],
  ] as const)('%s survives unlinking its transaction', (_, value) => {
    for (const source of ['market-price', 'entered'] as const) {
      const linked = saveTrade(createWorkspace('Unlink', 'testnet4'), {
        id: tradeId,
        source: 'csv',
        txid,
        ...value,
        fiatAmountSource: source,
      });
      const workspace = unlinkTrade(linked, tradeId, derived);
      expect(workspace.trades!.entries[0]).toMatchObject({
        ...derived,
        ...value,
        fiatAmountSource: source,
      });
      expect(workspace.trades!.entries[0].txid).toBeUndefined();
      // Reopened without a price feed, the confirmed value is still the cost.
      const { rows } = buildTradeLedger(workspace, undefined);
      expect(eurValueQuestions(rows)).toEqual([]);
      expect(computePooledFifo(rows).open).toMatchObject([{ sats: 1_000_000, cost: 1000 }]);
    }
  });

  it('keeps its source when saved again unchanged, until the booking changes', () => {
    let workspace = saveTrade(createWorkspace('Resave', 'testnet4'), {
      id: tradeId,
      ...derived,
      fiatAmount: 1100,
      fiatCurrency: 'USD',
      source: 'csv',
    });
    workspace = answerEurValues(workspace, [{ tradeId, eur: 1000, source: 'market-price' }]);
    const confirmed = workspace.trades!.entries[0];
    const resaved = saveTrade(workspace, {
      ...confirmed,
      eurValue: 1000,
      fiatAmountSource: 'entered',
    });
    expect(resaved).toBe(workspace);
    const moved = saveTrade(resaved, {
      ...confirmed,
      eurValue: 1000,
      fiatAmountSource: 'entered',
      occurredAt: '2024-02-01T10:00:00.000Z',
    }).trades!.entries[0];
    expect(moved.eurValue).toBeUndefined();
    expect(moved.fiatAmountSource).toBeUndefined();
    const retyped = saveTrade(workspace, {
      ...confirmed,
      eurValue: 1001,
      fiatAmountSource: 'entered',
    });
    expect(retyped.trades!.entries[0]).toMatchObject({
      eurValue: 1001,
      fiatAmountSource: 'entered',
    });
  });
});

describe('import duplicates, covering purchases and the Kassiber fee columns (round 3)', () => {
  const at = '2024-03-01T10:00:00Z';
  const SECOND = id(5);
  const twoVenues = () =>
    createVenueAccount(fixture(), {
      id: SECOND,
      counterpartyId: id(6),
      name: 'Second venue',
      kycClass: 'kyc',
      colors,
    });
  const fiatFee = (amount: number, ref?: string): TradeDraft => ({
    source: 'csv',
    kind: 'fee',
    occurredAt: at,
    sats: 0,
    feeAmount: amount,
    feeCurrency: 'EUR',
    ...(ref && { externalRef: ref }),
  });

  it('imports two fees of one reference, and a fee of another amount at the same time (5)', () => {
    const first = addTradeDrafts(fixture(), [fiatFee(20, 'R'), fiatFee(40, 'R')], {
      accountId: ACCOUNT,
    });
    expect(first.added.map((trade) => trade.feeAmount)).toEqual([20, 40]);
    const unreferenced = addTradeDrafts(fixture(), [fiatFee(20)], { accountId: ACCOUNT });
    const other = addTradeDrafts(unreferenced.workspace, [fiatFee(40)], { accountId: ACCOUNT });
    expect(other.added).toHaveLength(1);
    // Again, the same fees are duplicates.
    expect(
      addTradeDrafts(first.workspace, [fiatFee(20, 'R')], { accountId: ACCOUNT }).added,
    ).toEqual([]);
  });

  it('recognises a long or padded reference again as stored (5)', () => {
    const draft = (externalRef: string): TradeDraft => ({
      source: 'csv',
      kind: 'buy',
      occurredAt: at,
      sats: 1000,
      fiatAmount: 1,
      fiatCurrency: 'EUR',
      externalRef,
    });
    for (const ref of ['x'.repeat(201), ' ABC ']) {
      const once = addTradeDrafts(fixture(), [draft(ref)], { accountId: ACCOUNT });
      expect(once.added).toHaveLength(1);
      const again = addTradeDrafts(once.workspace, [draft(ref)], { accountId: ACCOUNT });
      expect(again.added).toEqual([]);
      expect(again.duplicates).toHaveLength(1);
    }
  });

  it('keeps the same order id on two venues apart, and each import once (X2)', () => {
    const order: TradeDraft = {
      source: 'csv',
      kind: 'buy',
      occurredAt: at,
      sats: 1000,
      fiatAmount: 1,
      fiatCurrency: 'EUR',
      externalRef: 'ORDER-1',
    };
    const a = addTradeDrafts(twoVenues(), [order], { accountId: ACCOUNT });
    const b = addTradeDrafts(a.workspace, [order], { accountId: SECOND });
    expect(b.added).toHaveLength(1);
    expect(b.workspace.trades!.entries.map((trade) => trade.accountId)).toEqual([ACCOUNT, SECOND]);
    for (const accountId of [ACCOUNT, SECOND])
      expect(addTradeDrafts(b.workspace, [order], { accountId }).added).toEqual([]);
    // A place not known yet compares with every place.
    expect(findDuplicates([order], ledgerTradeIdentities(b.workspace))).toEqual([true]);
  });

  it('replaces an entered covering purchase with the imported buy it matches (13)', () => {
    let workspace = saveTrade(fixture(), {
      id: id(701),
      kind: 'sell',
      source: 'csv',
      occurredAt: '2024-06-01T10:00:00Z',
      sats: 1_000_000,
      fiatAmount: 1500,
      accountId: ACCOUNT,
    });
    workspace = enterCoveringPurchase(workspace, {
      id: id(702),
      saleId: id(701),
      saleAt: '2024-06-01T10:00:00Z',
      occurredAt: '2024-02-01',
      sats: 1_000_000,
      eur: 400,
    });
    const covering = enteredCoveringPurchases(workspace);
    expect(covering).toEqual([{ id: id(702), sats: 1_000_000, coveredAt: '2024-06-01T10:00:00Z' }]);
    const imported: TradeDraft = {
      source: 'csv',
      kind: 'buy',
      occurredAt: '2024-02-01T09:00:00Z',
      sats: 1_000_000,
      fiatAmount: 400,
      fiatCurrency: 'EUR',
      externalRef: 'B1',
    };
    const later = { ...imported, occurredAt: '2024-07-01T09:00:00Z' };
    expect(coveringPurchaseMatches([later, imported, imported], covering)).toEqual([
      undefined,
      id(702),
      undefined,
    ]);
    const result = importTradeDrafts(
      workspace,
      { drafts: [imported], target: { accountId: ACCOUNT }, replace: [id(702)] },
      { colors },
    );
    const { rows } = buildTradeLedger(result.workspace, undefined);
    const lots = computeLedgerLots(result.workspace, rows, [], undefined, 'fifo');
    expect(result.workspace.trades!.entries.some((trade) => trade.id === id(702))).toBe(false);
    expect(lots.disposals).toMatchObject([
      { eventId: id(701), cost: 400, slices: [{ lotId: result.added[0].id, sats: 1_000_000 }] },
    ]);
    expect(lots.open).toEqual([]);
  });

  it('leaves fiat-only fee rows out of the Kassiber file and names fiat fees on their trade (17)', () => {
    let workspace = saveTrade(fixture(), venueBuy(1, at, 1_000_000, 900, 2.5));
    workspace = saveTrade(workspace, {
      id: id(801),
      kind: 'fee',
      source: 'csv',
      occurredAt: at,
      feeAmount: 1.25,
      feeCurrency: 'EUR',
      accountId: ACCOUNT,
    });
    const { rows } = buildTradeLedger(workspace, undefined);
    const lines = exportKassiberCsv(rows, tradeNames(workspace)).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    const buy = lines[1].split(',');
    // No fiat fee enters fiat_value; both are named in the description.
    expect(buy[KASSIBER_COLUMNS.indexOf('fiat_value')]).toBe('900.00');
    expect(buy[KASSIBER_COLUMNS.indexOf('description')]).toMatch(/2\.50 EUR.*1\.25 EUR/);
  });
});
