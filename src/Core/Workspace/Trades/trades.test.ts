import { describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from '../Counterparties/counterparties';
import { planEntityRemoval, removeWorkspaceEntity } from '../entityRemoval';
import { createWorkspacePersistence } from '../Persistence';
import { WorkspaceStore } from '../Session/WorkspaceStore';
import type { Workspace } from '../workspace';
import { addTradeDrafts, ledgerTradeIdentities } from './addTradeDrafts';
import { findDuplicates } from './import/registry';
import { buildTradeLedger, nextMissing } from './ledger';
import { filterLedger, ledgerCharts, ledgerKpis, sortLedger } from './ledgerQuery';
import type { TradeDraft } from './tradeDraft';
import {
  createVenueAccount,
  removePaymentAccount,
  removeTrade,
  removeVenueAccount,
  savePaymentAccount,
  saveTrade,
  setCostBasisMethod,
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
import type { Trade } from './tradeRecords';
import { setTransactionFiat, transactionFiat } from './transactionTrade';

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

  it('keeps trades when their venue account closes; they then ask for it again', () => {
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
    expect(row.issues).toEqual(['link', 'account']);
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

describe('the ledger', () => {
  it('marks a trade "?" until it is linked and complete, and walks them with Next missing', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2025-01-10', 1_000_000, 900));
    workspace = saveTrade(workspace, { id: id(201), kind: 'buy', occurredAt: '2025-02-01' });
    workspace = saveTrade(workspace, {
      id: id(202),
      kind: 'deposit',
      sats: 10_000,
      accountId: ACCOUNT,
    });
    workspace = saveTrade(workspace, {
      id: id(203),
      kind: 'sell',
      occurredAt: '2025-03-01',
      sats: 1,
      fiatAmount: 1,
      txid,
    });
    const ledger = buildTradeLedger(workspace, undefined);
    const issues = Object.fromEntries(ledger.rows.map((row) => [row.id, row.issues]));
    expect(issues[id(101)]).toEqual([]);
    expect(issues[id(201)]).toEqual(['link', 'sats', 'fiat']);
    expect(issues[id(202)]).toEqual(['link', 'date']);
    expect(issues[id(203)]).toEqual(['transaction-not-loaded']);
    expect(ledger.rows.find((row) => row.id === id(101))?.link).toBe('account');
    expect(nextMissing(ledger)?.id).toBe(id(201));
    expect(nextMissing(ledger, id(201))?.id).toBe(id(203));
    expect(nextMissing(ledger, id(202))?.id).toBe(id(201));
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

  it('filters by year, side, counterparty, class, payment account, holder and missing', () => {
    let workspace = fixture();
    workspace = saveTrade(workspace, venueBuy(1, '2024-12-30', 1_000_000, 900));
    workspace = saveTrade(workspace, venueBuy(2, '2025-01-10', 2_000_000, 1900));
    workspace = saveTrade(workspace, {
      id: id(201),
      kind: 'sell',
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
    // A reported txid is only a suggestion: the withdrawal still asks for its link.
    const withdrawal = buildTradeLedger(result.workspace, undefined).rows.find(
      (row) => row.kind === 'withdrawal',
    )!;
    expect(withdrawal.issues).toEqual(['link']);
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

  it('writes the Kassiber generic columns', () => {
    const { rows, names } = exported();
    const lines = exportKassiberCsv(rows, names).trim().split('\r\n');
    // Kassiber docs/reference/imports.md, "Generic transaction imports".
    expect(lines[0]).toBe(
      'occurred_at,txid,id,direction,asset,amount,fee,fiat_rate,fiat_value,kind,description,counterparty',
    );
    expect(lines[0]).toBe(KASSIBER_COLUMNS.join(','));
    expect(lines[1]).toBe(
      `2025-01-10T10:00:00Z,,${id(101)},in,BTC,0.01000000,,90000.00,900.00,buy,,Kraken account`,
    );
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
