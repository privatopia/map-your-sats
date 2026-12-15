import { describe, expect, it } from 'vitest';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import { EURX_ASSET_ID, LBTC_ASSET_ID, USDT_ASSET_ID } from '../../Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../Liquid/fakeLiquidPrimitives';
import { createWorkspace } from '../createWorkspace';
import type { ProvenanceResult } from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { buildTradeLedger, fifoInputRows, type PriceAt } from './ledger';
import {
  LIQUID_SWAP_SOURCE,
  confirmLiquidSwapPurchase,
  confirmLiquidSwapSale,
  liquidSwapSuggestions,
  unlinkRemovedLiquidTrades,
} from './liquidSwapTrades';
import { ledgerCharts, ledgerKpis } from './ledgerQuery';
import { computePooledFifo, eurValueQuestions } from './pooledFifo';
import { suggestTradeMatches } from './tradeMatching';
import { withTradeRecords } from './tradeRecords';
import {
  LIQUID_TEST_XPUB,
  LIQUID_TEST_BLINDING_KEY,
} from '../../../../tests/fixtures/liquidLightningWorkspace';

const id = (n: number) => `71000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const WALLET = id(1);
const BUY = id(2);
const SALE = id(3);
const PURCHASE = id(4);
const hash = (char: string) => char.repeat(64);
const FUNDING = hash('a');
const FOREIGN = hash('b');
const SWAP = hash('c');
const REVERSE = hash('d');
const lbtc = LBTC_ASSET_ID.liquid;
const foreignScript = '0014' + 'ee'.repeat(20);
// 2025-01-15T12:00:00Z and a day later.
const SWAP_TIME = 1_736_942_400;
const REVERSE_TIME = SWAP_TIME + 86_400;
/** A flat market price: 90,000 EUR per BTC. */
const priceAt: PriceAt = () => 90_000;

/**
 * A mainnet workspace with one Liquid wallet: L-BTC funded from outside, swapped into EURx
 * (60,000 sats given, fee included, 40,000 back as change), and the EURx swapped back into
 * L-BTC a day later. The counterparty's inputs and outputs stay blinded. Synthetic.
 */
function swapWorkspace(): Workspace {
  const workspace = createWorkspace('Liquid swap sales', 'mainnet');
  const primitives = createFakeLiquidPrimitives();
  const descriptor = primitives.parseCtDescriptor(
    fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY),
    'liquid',
  );
  const scripts = [0, 1, 2, 3].map((index) => primitives.deriveScript(descriptor, 0, index));
  workspace.wallets.liquid = [
    {
      id: WALLET,
      name: 'Liquid wallet',
      color: '#17becf',
      descriptor: descriptor.text,
      scriptType: descriptor.scriptType,
      scanComplete: true,
      addresses: scripts.map(({ branch, index, scriptPubKey, scripthash, address }) => ({
        branch,
        index,
        scriptPubKey,
        scripthash,
        address,
      })),
    },
  ];
  const own = (n: number) => scripts[n].scriptPubKey;
  const confirmed = (blocktime: number) => ({
    kind: 'confirmed' as const,
    blockHeight: 3_000_000,
    blocktime,
  });
  const transactions: LiquidTransaction[] = [
    {
      txid: FOREIGN,
      vin: [{ txid: hash('e'), vout: 0 }],
      vout: [
        { n: 0, kind: 'blinded', scriptPubKey: foreignScript },
        { n: 1, kind: 'blinded', scriptPubKey: foreignScript },
        { n: 2, kind: 'fee', asset: lbtc, amount: 20 },
      ],
      status: confirmed(SWAP_TIME - 7200),
    },
    {
      txid: FUNDING,
      vin: [{ txid: FOREIGN, vout: 1 }],
      vout: [
        { n: 0, kind: 'unblinded', scriptPubKey: own(0), asset: lbtc, amount: 100_000 },
        { n: 1, kind: 'fee', asset: lbtc, amount: 20 },
      ],
      status: confirmed(SWAP_TIME - 3600),
    },
    {
      txid: SWAP,
      vin: [
        { txid: FUNDING, vout: 0 },
        { txid: FOREIGN, vout: 0 },
      ],
      vout: [
        {
          n: 0,
          kind: 'unblinded',
          scriptPubKey: own(1),
          asset: EURX_ASSET_ID,
          amount: 5_400_000_000,
        },
        { n: 1, kind: 'unblinded', scriptPubKey: own(2), asset: lbtc, amount: 40_000 },
        { n: 2, kind: 'blinded', scriptPubKey: foreignScript },
        { n: 3, kind: 'fee', asset: lbtc, amount: 30 },
      ],
      status: confirmed(SWAP_TIME),
    },
    {
      txid: REVERSE,
      vin: [
        { txid: SWAP, vout: 0 },
        { txid: SWAP, vout: 2 },
      ],
      vout: [
        { n: 0, kind: 'unblinded', scriptPubKey: own(3), asset: lbtc, amount: 59_000 },
        { n: 1, kind: 'blinded', scriptPubKey: foreignScript },
        { n: 2, kind: 'fee', asset: lbtc, amount: 30 },
      ],
      status: confirmed(REVERSE_TIME),
    },
  ];
  workspace.chainData.liquid = {
    network: 'liquid',
    transactions: Object.fromEntries(transactions.map((tx) => [tx.txid, tx])),
  };
  // An imported purchase that covers the sale.
  return withTradeRecords(workspace, {
    entries: [
      {
        id: BUY,
        kind: 'buy',
        sats: 100_000,
        fiatAmount: 30,
        fiatCurrency: 'EUR',
        occurredAt: '2024-01-10T10:00:00Z',
        source: 'csv',
      },
    ],
  });
}

const ledgerOf = (workspace: Workspace) => buildTradeLedger(workspace, undefined, priceAt);
const pool = (workspace: Workspace) => {
  const { rows } = ledgerOf(workspace);
  return computePooledFifo(fifoInputRows(workspace, rows), priceAt);
};

describe('Liquid swap sales', () => {
  it('suggests each swap out of L-BTC once as a sale and each swap into L-BTC as a purchase', () => {
    const workspace = swapWorkspace();
    const { liquidSwaps } = ledgerOf(workspace);
    expect(liquidSwaps?.sales).toHaveLength(1);
    expect(liquidSwaps?.sales[0]).toMatchObject({
      txid: SWAP,
      occurredAt: new Date(SWAP_TIME * 1000).toISOString(),
      walletIds: [WALLET],
      swap: {
        direction: 'from-bitcoin',
        sent: { amount: 60_000, asset: { ticker: 'L-BTC' } },
        received: { amount: 5_400_000_000, asset: { ticker: 'EURx' } },
      },
    });
    expect(liquidSwaps?.purchases).toHaveLength(1);
    expect(liquidSwaps?.purchases[0]).toMatchObject({
      txid: REVERSE,
      occurredAt: new Date(REVERSE_TIME * 1000).toISOString(),
      walletIds: [WALLET],
      swap: {
        direction: 'to-bitcoin',
        sent: { amount: 5_400_000_000, asset: { ticker: 'EURx' } },
        received: { amount: 59_000, asset: { ticker: 'L-BTC' } },
      },
    });
    expect(liquidSwaps?.relinks).toEqual([]);
    // Nothing is in the ledger or the pool before the user confirms.
    expect(ledgerOf(workspace).rows.map((row) => row.id)).toEqual([BUY]);
    expect(pool(workspace).disposals).toEqual([]);
  });

  it('records a confirmed swap as a sale German FIFO values at the market price', () => {
    const workspace = confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE);
    const sale = workspace.trades?.entries.find((trade) => trade.id === SALE);
    expect(sale).toEqual({
      id: SALE,
      kind: 'sell',
      sats: 60_000,
      occurredAt: new Date(SWAP_TIME * 1000).toISOString(),
      liquidTxid: SWAP,
      source: LIQUID_SWAP_SOURCE,
    });
    const ledger = ledgerOf(workspace);
    // The suggestion is gone; the purchase is still suggested.
    expect(ledger.liquidSwaps?.sales).toEqual([]);
    expect(ledger.liquidSwaps?.purchases.map((record) => record.txid)).toEqual([REVERSE]);
    const row = ledger.rows.find((entry) => entry.id === SALE)!;
    expect(row).toMatchObject({ kind: 'sell', sats: 60_000, link: 'transaction' });
    expect(row.walletIds).toEqual([WALLET]);
    // The EUR value is the usual question, with the market price as the proposal.
    expect(row.issues).toEqual(['fiat']);
    const rows = fifoInputRows(workspace, ledger.rows);
    expect(eurValueQuestions(rows, priceAt)).toMatchObject([
      { id: SALE, kind: 'sell', sats: 60_000, proposed: 54 },
    ]);
    const result = computePooledFifo(rows, priceAt);
    expect(result.marketPriced).toEqual([SALE]);
    expect(result.disposals).toMatchObject([
      { eventId: SALE, movement: 'sell', sats: 60_000, proceeds: 54, cost: 18 },
    ]);
    expect(() => confirmLiquidSwapSale(workspace, SWAP)).toThrow();
  });

  it('records a confirmed swap into L-BTC as a purchase at the market price from the swap day', () => {
    const workspace = confirmLiquidSwapPurchase(swapWorkspace(), REVERSE, PURCHASE);
    const purchase = workspace.trades?.entries.find((trade) => trade.id === PURCHASE);
    expect(purchase).toEqual({
      id: PURCHASE,
      kind: 'buy',
      sats: 59_000,
      occurredAt: new Date(REVERSE_TIME * 1000).toISOString(),
      liquidTxid: REVERSE,
      source: LIQUID_SWAP_SOURCE,
    });
    const ledger = ledgerOf(workspace);
    // Suggested once: gone after confirming, while the sale is still suggested.
    expect(ledger.liquidSwaps?.purchases).toEqual([]);
    expect(ledger.liquidSwaps?.sales.map((record) => record.txid)).toEqual([SWAP]);
    const row = ledger.rows.find((entry) => entry.id === PURCHASE)!;
    expect(row).toMatchObject({ kind: 'buy', sats: 59_000, link: 'transaction' });
    expect(row.walletIds).toEqual([WALLET]);
    expect(row.issues).toEqual(['fiat']);
    const rows = fifoInputRows(workspace, ledger.rows);
    expect(eurValueQuestions(rows, priceAt)).toMatchObject([
      { id: PURCHASE, kind: 'buy', sats: 59_000, proposed: 53.1 },
    ]);
    const result = computePooledFifo(rows, priceAt);
    expect(result.marketPriced).toEqual([PURCHASE]);
    // The holding period of the bought bitcoin starts on the swap day.
    expect(result.open).toContainEqual(
      expect.objectContaining({
        lotId: PURCHASE,
        acquiredAt: new Date(REVERSE_TIME * 1000).toISOString(),
        sats: 59_000,
        cost: 53.1,
      }),
    );
    expect(() => confirmLiquidSwapPurchase(workspace, REVERSE)).toThrow();
  });

  it('counts swap trades at the market value FIFO uses in the totals and price chart', () => {
    const workspace = confirmLiquidSwapPurchase(
      confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE),
      REVERSE,
      PURCHASE,
    );
    // The two swaps without the imported purchase
    const rows = ledgerOf(workspace).rows.filter((row) => row.id !== BUY);
    const kpis = ledgerKpis(rows);
    // 60,000 sats sold and 59,000 bought at 90,000 EUR per BTC, as German FIFO values them
    expect(kpis).toMatchObject({
      spent: 53.1,
      received: 54,
      marketValuedRows: 2,
    });
    expect(kpis.averageBuyPrice).toBeCloseTo(90_000, 6);
    expect(kpis.averageSellPrice).toBeCloseTo(90_000, 6);
    expect(ledgerCharts(rows).trades.map(({ id, value }) => [id, value])).toEqual([
      [SALE, 90_000],
      [PURCHASE, 90_000],
    ]);
    // An entered EUR amount wins over the market value.
    const answered = withTradeRecords(workspace, {
      ...workspace.trades!,
      entries: workspace.trades!.entries.map((trade) =>
        trade.id === SALE ? { ...trade, fiatAmount: 50, fiatCurrency: 'EUR' as const } : trade,
      ),
    });
    expect(ledgerKpis(ledgerOf(answered).rows.filter((row) => row.id !== BUY))).toMatchObject({
      received: 50,
      marketValuedRows: 1,
    });
  });

  it('records each swap only in its own direction', () => {
    expect(() => confirmLiquidSwapSale(swapWorkspace(), REVERSE, SALE)).toThrow();
    expect(() => confirmLiquidSwapPurchase(swapWorkspace(), SWAP, PURCHASE)).toThrow();
  });

  it('does not suggest a swap whose own amounts are still blinded', () => {
    const workspace = swapWorkspace();
    const swap = workspace.chainData.liquid!.transactions[SWAP];
    swap.vout[1] = { n: 1, kind: 'blinded', scriptPubKey: swap.vout[1].scriptPubKey };
    expect(liquidSwapSuggestions(workspace).sales).toEqual([]);
    expect(() => confirmLiquidSwapSale(workspace, SWAP, SALE)).toThrow();
  });

  it('keeps a sale whose Liquid transaction left the chain out of the tax pool while still linked', () => {
    // An older history entry (Undo or Redo) can hold the link while the carried scan already
    // marked the transaction inactive.
    const confirmed = confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE);
    expect(pool(confirmed).disposals).toHaveLength(1);
    const swap = confirmed.chainData.liquid!.transactions[SWAP];
    confirmed.chainData.liquid!.transactions[SWAP] = {
      ...swap,
      status: { kind: 'inactive', confirmations: -1 },
    };
    const row = ledgerOf(confirmed).rows.find((entry) => entry.id === SALE)!;
    expect(row.issues).toContain('transaction-not-loaded');
    expect(pool(confirmed).disposals).toEqual([]);
    expect(liquidSwapSuggestions(confirmed).sales).toEqual([]);
  });

  it('counts one sale when a replacement spends the coins of a swap a stale history still lists', () => {
    // Wallets A and B both listed swap X (A gave the L-BTC, B received the EURx). A's refresh
    // found the confirmed replacement Y spending the same coins; B's history is stale, so X is
    // never marked inactive. Provenance, swap detection and the tax pool must agree: X and its
    // descendants are no swap and no sale, while their records stay. Synthetic.
    const REPLACEMENT = hash('7');
    const B_WALLET = id(5);
    const workspace = swapWorkspace();
    const primitives = createFakeLiquidPrimitives();
    const descriptor = primitives.parseCtDescriptor(
      fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY),
      'liquid',
    );
    const received = primitives.deriveScript(descriptor, 1, 0);
    workspace.wallets.liquid!.push({
      ...workspace.wallets.liquid![0],
      id: B_WALLET,
      name: 'Liquid wallet B',
      addresses: [
        {
          branch: received.branch,
          index: received.index,
          scriptPubKey: received.scriptPubKey,
          scripthash: received.scripthash,
          address: received.address,
        },
      ],
    });
    const transactions = workspace.chainData.liquid!.transactions;
    const swap = transactions[SWAP];
    // X as B's stale history left it: still unconfirmed, its EURx paid to wallet B.
    transactions[SWAP] = {
      ...swap,
      vout: swap.vout.map((output) =>
        output.n === 0 ? { ...output, scriptPubKey: received.scriptPubKey } : output,
      ),
      status: { kind: 'mempool' },
    };
    // The user recorded X's sale earlier and answered its date question.
    const withX = confirmLiquidSwapSale(workspace, SWAP, SALE);
    const recorded = withTradeRecords(withX, {
      ...withX.trades!,
      entries: withX.trades!.entries.map((trade) =>
        trade.id === SALE
          ? { ...trade, occurredAt: new Date(SWAP_TIME * 1000).toISOString() }
          : trade,
      ),
    });
    expect(pool(recorded).disposals).toHaveLength(1);
    // Y: the same coins swapped again with a higher fee, confirmed.
    recorded.chainData.liquid!.transactions[REPLACEMENT] = {
      ...swap,
      txid: REPLACEMENT,
      vout: [
        swap.vout[0],
        {
          n: 1,
          kind: 'unblinded',
          scriptPubKey: swap.vout[1].scriptPubKey,
          asset: lbtc,
          amount: 39_960,
        },
        swap.vout[2],
        { n: 3, kind: 'fee', asset: lbtc, amount: 70 },
      ],
      status: { kind: 'confirmed', blockHeight: 3_000_000, blocktime: SWAP_TIME },
    };

    const suggestions = liquidSwapSuggestions(recorded);
    expect(suggestions.sales.map((record) => record.txid)).toEqual([REPLACEMENT]);
    // X's descendant (the swap back into L-BTC) is no purchase either.
    expect(suggestions.purchases).toEqual([]);
    expect(() => confirmLiquidSwapSale(recorded, SWAP, id(6))).toThrow();
    // X's sale stays recorded but leaves the tax pool.
    const stale = ledgerOf(recorded).rows.find((row) => row.id === SALE)!;
    expect(stale.issues).toContain('transaction-not-loaded');
    expect(pool(recorded).disposals).toEqual([]);

    const confirmed = confirmLiquidSwapSale(recorded, REPLACEMENT, id(6));
    expect(confirmed.trades?.entries.map((trade) => trade.id)).toEqual([BUY, SALE, id(6)]);
    expect(confirmed.chainData.liquid!.transactions[SWAP]).toBeDefined();
    const { disposals } = pool(confirmed);
    expect(disposals).toHaveLength(1);
    expect(disposals[0]).toMatchObject({ eventId: id(6), sats: 60_040 });
  });

  it('unlinks the sale when its Liquid transaction leaves and takes it out of the tax pool', () => {
    const confirmed = confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE);
    const unlinked = unlinkRemovedLiquidTrades(confirmed, (txid) => txid === SWAP);
    delete unlinked.chainData.liquid!.transactions[SWAP];
    const sale = unlinked.trades?.entries.find((trade) => trade.id === SALE);
    expect(sale).toEqual({
      id: SALE,
      kind: 'sell',
      sats: 60_000,
      occurredAt: new Date(SWAP_TIME * 1000).toISOString(),
      reportedTxid: SWAP,
    });
    const row = ledgerOf(unlinked).rows.find((entry) => entry.id === SALE)!;
    expect(row.link).toBe('missing');
    expect(row.issues).toContain('link');
    const result = pool(unlinked);
    expect(result.disposals).toEqual([]);
    expect(result.notes).toContainEqual(
      expect.objectContaining({ kind: 'entered-by-hand', id: SALE }),
    );
    // Other trades are untouched, and nothing changes when no linked transaction leaves.
    expect(unlinked.trades?.entries.find((trade) => trade.id === BUY)).toEqual(
      confirmed.trades?.entries.find((trade) => trade.id === BUY),
    );
    expect(unlinkRemovedLiquidTrades(confirmed, (txid) => txid === REVERSE)).toBe(confirmed);
  });

  it('links the same sale again when its swap comes back and never suggests it twice', () => {
    const original = swapWorkspace();
    const swap = structuredClone(original.chainData.liquid!.transactions[SWAP]);
    const confirmed = confirmLiquidSwapSale(original, SWAP, SALE);
    // The user answers the EUR question before the transaction leaves.
    const answered = withTradeRecords(confirmed, {
      ...confirmed.trades!,
      entries: confirmed.trades!.entries.map((trade) =>
        trade.id === SALE ? { ...trade, fiatAmount: 55, fiatCurrency: 'EUR' as const } : trade,
      ),
    });
    const unlinked = unlinkRemovedLiquidTrades(answered, (txid) => txid === SWAP);
    delete unlinked.chainData.liquid!.transactions[SWAP];
    // A former swap sale is offered no Bitcoin transaction in the meantime.
    const waiting = ledgerOf(unlinked).rows.find((entry) => entry.id === SALE)!;
    const provenance = {
      transactions: new Map([
        [
          hash('f'),
          {
            transactionId: hash('f'),
            kind: 'outflow',
            ownOutputIds: [],
            externalOutputs: [{ vout: 0, valueSats: 60_000, payable: true }],
          },
        ],
      ]),
      outputs: new Map(),
    } as unknown as ProvenanceResult;
    expect(suggestTradeMatches(unlinked, provenance, waiting)).toEqual([]);
    // A rescan loads the swap again.
    unlinked.chainData.liquid!.transactions[SWAP] = swap;
    const { liquidSwaps } = ledgerOf(unlinked);
    expect(liquidSwaps?.sales).toEqual([]);
    expect(liquidSwaps?.relinks).toMatchObject([{ txid: SWAP, unlinkedTradeId: SALE }]);
    const relinked = confirmLiquidSwapSale(unlinked, SWAP, id(9));
    expect(relinked.trades?.entries).toHaveLength(answered.trades!.entries.length);
    expect(relinked.trades?.entries.find((trade) => trade.id === SALE)).toEqual(
      answered.trades?.entries.find((trade) => trade.id === SALE),
    );
    const ledger = ledgerOf(relinked);
    expect(ledger.liquidSwaps?.sales).toEqual([]);
    expect(ledger.liquidSwaps?.relinks).toEqual([]);
    expect(ledger.rows.filter((row) => row.kind === 'sell').map((row) => row.id)).toEqual([SALE]);
    expect(pool(relinked).disposals).toMatchObject([{ eventId: SALE, sats: 60_000, proceeds: 55 }]);
    expect(() => confirmLiquidSwapSale(relinked, SWAP)).toThrow();
  });

  it('unlinks a confirmed purchase and links it again when its swap comes back', () => {
    const original = swapWorkspace();
    const reverse = structuredClone(original.chainData.liquid!.transactions[REVERSE]);
    const confirmed = confirmLiquidSwapPurchase(original, REVERSE, PURCHASE);
    const unlinked = unlinkRemovedLiquidTrades(confirmed, (txid) => txid === REVERSE);
    delete unlinked.chainData.liquid!.transactions[REVERSE];
    expect(unlinked.trades?.entries.find((trade) => trade.id === PURCHASE)).toEqual({
      id: PURCHASE,
      kind: 'buy',
      sats: 59_000,
      occurredAt: new Date(REVERSE_TIME * 1000).toISOString(),
      reportedTxid: REVERSE,
    });
    expect(pool(unlinked).open.map((lot) => lot.lotId)).not.toContain(PURCHASE);
    unlinked.chainData.liquid!.transactions[REVERSE] = reverse;
    const { liquidSwaps } = ledgerOf(unlinked);
    expect(liquidSwaps?.purchases).toEqual([]);
    expect(liquidSwaps?.relinks).toMatchObject([{ txid: REVERSE, unlinkedTradeId: PURCHASE }]);
    const relinked = confirmLiquidSwapPurchase(unlinked, REVERSE);
    expect(relinked.trades?.entries.find((trade) => trade.id === PURCHASE)).toEqual(
      confirmed.trades?.entries.find((trade) => trade.id === PURCHASE),
    );
    expect(relinked.trades?.entries).toHaveLength(confirmed.trades!.entries.length);
  });

  it('asks to load a Liquid transaction a sale still links to', () => {
    const workspace = confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE);
    delete workspace.chainData.liquid!.transactions[SWAP];
    const row = ledgerOf(workspace).rows.find((entry) => entry.id === SALE)!;
    expect(row.issues).toContain('transaction-not-loaded');
    expect(row.issues).not.toContain('link');
  });

  it('offers no Bitcoin transaction for a sale linked to a Liquid transaction', () => {
    const workspace = confirmLiquidSwapSale(swapWorkspace(), SWAP, SALE);
    const row = ledgerOf(workspace).rows.find((entry) => entry.id === SALE)!;
    const provenance = {
      transactions: new Map([
        [
          hash('f'),
          {
            transactionId: hash('f'),
            kind: 'outflow',
            ownOutputIds: [],
            externalOutputs: [{ vout: 0, valueSats: 60_000, payable: true }],
          },
        ],
      ]),
      outputs: new Map(),
    } as unknown as ProvenanceResult;
    expect(suggestTradeMatches(workspace, provenance, row)).toEqual([]);
    // The same sale without the Liquid link and its date would match that payment by amount.
    const { liquidTxid: _link, ...unlinked } = row.trade;
    expect(
      suggestTradeMatches(workspace, provenance, { ...row, time: undefined, trade: unlinked }).map(
        (match) => match.txid,
      ),
    ).toEqual([hash('f')]);
  });

  // A market maker's inputs come from transactions the wallet's own histories never load. Once
  // every wallet is scanned in full, those inputs count as foreign and the swap is detected.
  it('suggests a swap whose counterparty inputs come from unloaded transactions', () => {
    const workspace = swapWorkspace();
    const swap = workspace.chainData.liquid!.transactions[SWAP];
    swap.vin[1] = { txid: hash('9'), vout: 3 };
    expect(liquidSwapSuggestions(workspace).sales.map((record) => record.txid)).toEqual([SWAP]);
  });

  it('lists no swap of a wallet whose scan is not complete', () => {
    for (const unfinished of [
      { scanComplete: false },
      { scanComplete: undefined },
      { historyLimitScripts: ['ab'.repeat(32)] },
    ]) {
      const workspace = swapWorkspace();
      Object.assign(workspace.wallets.liquid![0], unfinished);
      const suggestions = liquidSwapSuggestions(workspace);
      expect(suggestions.sales).toEqual([]);
      expect(suggestions.purchases).toEqual([]);
      expect(suggestions.incompleteWalletIds).toEqual([WALLET]);
      expect(() => confirmLiquidSwapSale(workspace, SWAP, SALE)).toThrow();
      expect(() => confirmLiquidSwapPurchase(workspace, REVERSE, PURCHASE)).toThrow();
    }
  });

  it('lists no swap spending a parent not loaded while another wallet is still scanning', () => {
    const workspace = swapWorkspace();
    const primitives = createFakeLiquidPrimitives();
    const descriptor = primitives.parseCtDescriptor(
      fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY),
      'liquid',
    );
    const other = primitives.deriveScript(descriptor, 1, 0);
    workspace.wallets.liquid!.push({
      ...workspace.wallets.liquid![0],
      id: id(5),
      name: 'Liquid wallet still scanning',
      scanComplete: false,
      addresses: [
        {
          branch: other.branch,
          index: other.index,
          scriptPubKey: other.scriptPubKey,
          scripthash: other.scripthash,
          address: other.address,
        },
      ],
    });
    // Every parent loaded and no coin of the unfinished wallet: still suggested.
    const suggestions = liquidSwapSuggestions(workspace);
    expect(suggestions.sales.map((record) => record.txid)).toEqual([SWAP]);
    expect(suggestions.purchases.map((record) => record.txid)).toEqual([REVERSE]);
    expect(suggestions.incompleteWalletIds).toEqual([id(5)]);
    // An input whose parent is not loaded may be the unfinished wallet's coin.
    workspace.chainData.liquid!.transactions[SWAP].vin[1] = { txid: hash('9'), vout: 3 };
    expect(liquidSwapSuggestions(workspace).sales).toEqual([]);
    // A swap paying the unfinished wallet is not listed either.
    const reverse = workspace.chainData.liquid!.transactions[REVERSE];
    reverse.vout[1] = {
      n: 1,
      kind: 'unblinded',
      scriptPubKey: other.scriptPubKey,
      asset: lbtc,
      amount: 1_000,
    };
    expect(liquidSwapSuggestions(workspace).purchases).toEqual([]);
  });

  it('leaves the ledger of a workspace without Liquid data unchanged', () => {
    const workspace = swapWorkspace();
    delete workspace.chainData.liquid;
    delete workspace.wallets.liquid;
    expect(ledgerOf(workspace)).not.toHaveProperty('liquidSwaps');
  });

  it('suggests swaps into USDt and none between stablecoins', () => {
    const workspace = swapWorkspace();
    const transactions = workspace.chainData.liquid!.transactions;
    transactions[SWAP].vout[0] = { ...transactions[SWAP].vout[0], asset: USDT_ASSET_ID };
    expect(liquidSwapSuggestions(workspace).sales[0].swap.received.asset.ticker).toBe('USDt');
    expect(liquidSwapSuggestions(workspace).purchases[0].swap.sent.asset.ticker).toBe('USDt');
    // The swap back now gives USDt; make it pay EURx instead of L-BTC.
    transactions[REVERSE].vout[0] = { ...transactions[REVERSE].vout[0], asset: EURX_ASSET_ID };
    expect(liquidSwapSuggestions(workspace).purchases).toEqual([]);
    expect(() => confirmLiquidSwapPurchase(workspace, REVERSE, PURCHASE)).toThrow();
  });
});
