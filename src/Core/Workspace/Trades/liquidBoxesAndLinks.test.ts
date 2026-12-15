import { describe, expect, it } from 'vitest';
import type { LiquidTransaction, LiquidTxOutput } from '../../ChainData/liquidTransaction';
import { LBTC_ASSET_ID } from '../../Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../Liquid/fakeLiquidPrimitives';
import { LIQUID_TEST_XPUB } from '../../../../tests/fixtures/liquidLightningWorkspace';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import { recordBalanceCheck } from '../Counterparties/ownAccounts';
import { computeProvenance } from '../Provenance/provenance';
import type { LiquidWallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import { blackBoxes } from './blackBoxes';
import { buildTradeLedger } from './ledger';
import { WALLET_POOL, accountPool, computeLedgerLots, ledgerLotEvents } from './ledgerLots';
import { linkTradeToTransaction, saveTrade } from './tradeEdits';
import { suggestTradeMatches } from './tradeMatching';
import { venueAccountSummaries } from './venueAccounts';

/** Liquid transaction IDs of these scenarios; no Bitcoin transaction is loaded. */
const lid = (n: number) => 'e'.repeat(8) + n.toString(16).padStart(56, '0');
const uuid = (n: number) => `30000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const LBTC = LBTC_ASSET_ID.liquid;
const FOREIGN_SCRIPT = '0014' + 'ee'.repeat(20);
// 2025-01-15T12:00:00Z.
const START = 1_736_942_400;

const primitives = createFakeLiquidPrimitives();
function liquidWallet(): LiquidWallet {
  const descriptor = primitives.parseCtDescriptor(
    fakeCtDescriptorText(LIQUID_TEST_XPUB, '3c'.repeat(32)),
    'liquid',
  );
  return {
    id: uuid(1),
    name: 'Liquid',
    color: '#17becf',
    descriptor: descriptor.text,
    scriptType: descriptor.scriptType,
    addresses: [0, 1, 2].map((index) => {
      const derived = primitives.deriveScript(descriptor, 0, index);
      return {
        branch: 0 as const,
        index,
        scriptPubKey: derived.scriptPubKey,
        scripthash: derived.scripthash,
        address: derived.address,
      };
    }),
    scanComplete: true,
    scanGap: 20,
  };
}
const LQ = liquidWallet();
const own = (index: number) => LQ.addresses[index].scriptPubKey;
const lbtc = (n: number, scriptPubKey: string, amount: number, kind: 'explicit' | 'unblinded') =>
  ({ n, kind, scriptPubKey, asset: LBTC, amount }) satisfies LiquidTxOutput;
const fee = (n: number, amount: number): LiquidTxOutput => ({
  n,
  kind: 'fee',
  asset: LBTC,
  amount,
});
const ltx = (
  n: number,
  vin: LiquidTransaction['vin'],
  vout: LiquidTxOutput[],
  day: number,
): LiquidTransaction => ({
  txid: lid(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: 3_000_000 + day, blocktime: START + day * 86_400 },
});

const BOX = uuid(10);
const TRADE = uuid(20);

/**
 * A Liquid wallet receives 0.05 L-BTC from outside on day 0 (L1) and pays 1,000,000 sats of it
 * to the user's own account "Exchange X" on day 1 (L2), keeping the change. Synthetic.
 */
function scenario(): Workspace {
  const workspace = createWorkspace('Liquid boxes and links', 'mainnet');
  workspace.wallets.liquid = [LQ];
  const L1 = ltx(
    1,
    [{ txid: 'f'.repeat(64), vout: 0 }],
    [lbtc(0, own(0), 5_000_000, 'unblinded'), fee(1, 100)],
    0,
  );
  const L2 = ltx(
    2,
    [{ txid: lid(1), vout: 0 }],
    [
      lbtc(0, FOREIGN_SCRIPT, 1_000_000, 'explicit'),
      lbtc(1, own(1), 3_999_900, 'unblinded'),
      fee(2, 100),
    ],
    1,
  );
  workspace.chainData.liquid = {
    network: 'liquid',
    transactions: Object.fromEntries([L1, L2].map((t) => [t.txid, t])),
  };
  workspace.counterparties = {
    definitions: [{ id: BOX, rampKind: 'own-account' }],
    links: [
      {
        kind: 'wallet-transaction',
        counterpartyId: BOX,
        walletId: LQ.id,
        transactionId: lid(2),
        direction: 'sent',
        walletOutputIds: [outpointReference(lid(1), 0)],
      },
    ],
  };
  workspace.annotations.entities[`party:${BOX}`] = {
    label: 'Exchange X',
    note: '',
    icon: '',
    bookmarked: false,
  };
  return workspace;
}

describe('Liquid movements of a black box', () => {
  it('places a Liquid deposit at its block time, so a later balance does not count it twice', () => {
    const workspace = recordBalanceCheck(scenario(), BOX, { date: '2025-01-20', sats: 1_000_000 });
    const provenance = computeProvenance(workspace);
    const box = blackBoxes(
      workspace,
      buildTradeLedger(workspace, provenance).rows,
      provenance,
    ).find((entry) => entry.counterpartyId === BOX)!;
    const depositTime = (START + 86_400) * 1000;
    expect(box.movements.map((entry) => [entry.kind, entry.sats, entry.txid, entry.time])).toEqual([
      ['deposit', 1_000_000, lid(2), depositTime],
    ]);
    expect(box.checks).toMatchObject([
      { derivedSats: 1_000_000, spentInsideSats: 0, receivedInsideSats: 0 },
    ]);
    expect(box.balanceSats).toBe(1_000_000);
    expect(box.series).toEqual([{ time: depositTime, balanceSats: 1_000_000 }]);
  });
});

describe('Liquid withdrawals with an own amount the wallet cannot see', () => {
  /** On day 2 the account sends 200,000 sats visibly plus a confidential output to the wallet
   * whose amount does not open. */
  function withHiddenReceipt(assigned: boolean): Workspace {
    const workspace = scenario();
    const L3 = ltx(
      3,
      [{ txid: 'd'.repeat(64), vout: 0 }],
      [
        lbtc(0, own(2), 200_000, 'unblinded'),
        { n: 1, kind: 'blinded', scriptPubKey: own(0) },
        fee(2, 100),
      ],
      2,
    );
    workspace.chainData.liquid!.transactions[L3.txid] = L3;
    if (assigned)
      workspace.counterparties!.links.push({
        kind: 'wallet-transaction',
        counterpartyId: BOX,
        walletId: LQ.id,
        transactionId: lid(3),
        direction: 'received',
        walletOutputIds: [outpointReference(lid(3), 0)],
      });
    return workspace;
  }

  it('marks the receipt incomplete and its value unknown in provenance', () => {
    const provenance = computeProvenance(withHiddenReceipt(false));
    expect(provenance.transactions.get(lid(3))).toMatchObject({
      kind: 'inflow',
      unknownOwnOutputCount: 1,
      incomplete: true,
    });
    expect(
      provenance.worklists.inflows.find((item) => item.transactionId === lid(3)),
    ).toMatchObject({ valueSats: 200_000, valueUnknown: true });
  });

  it('counts the withdrawal amount as unknown in the account check', () => {
    const workspace = withHiddenReceipt(true);
    const provenance = computeProvenance(workspace);
    const box = blackBoxes(
      workspace,
      buildTradeLedger(workspace, provenance).rows,
      provenance,
    ).find((entry) => entry.counterpartyId === BOX)!;
    expect(box.movements.find((entry) => entry.txid === lid(3))).toMatchObject({
      kind: 'withdrawal',
      sats: -200_000,
    });
    expect(box.unknownAmounts).toBe(1);
    expect(box.issues).toContain('unknown-amounts');
  });
});

describe('Bitcoin links of trades', () => {
  function withWithdrawal(): Workspace {
    // An exchange statement reports the txid of an L-BTC withdrawal the Liquid wallet received.
    return saveTrade(scenario(), {
      id: TRADE,
      kind: 'withdrawal',
      occurredAt: '2025-01-15T11:30:00Z',
      sats: 5_000_000,
      reportedTxid: lid(1),
      source: 'csv',
    });
  }

  it('never suggests a Liquid transaction as the Bitcoin transaction of a trade', () => {
    const workspace = withWithdrawal();
    const provenance = computeProvenance(workspace);
    expect(provenance.transactions.get(lid(1))).toMatchObject({ kind: 'inflow', chain: 'liquid' });
    const row = buildTradeLedger(workspace, provenance).rows.find((entry) => entry.id === TRADE)!;
    expect(suggestTradeMatches(workspace, provenance, row)).toEqual([]);
  });

  it('refuses to link a Liquid transaction as a trade’s Bitcoin txid', () => {
    const workspace = withWithdrawal();
    expect(() => linkTradeToTransaction(workspace, TRADE, lid(1))).toThrow(
      'That is a Liquid transaction, not a Bitcoin one.',
    );
    expect(workspace.trades?.entries.find((trade) => trade.id === TRADE)?.txid).toBeUndefined();
  });
});

describe('Liquid movements of a venue account in moving average', () => {
  const ACCOUNT = uuid(30);
  const BUY = uuid(31);
  /** A recorded purchase of 2,000,000 sats for 1,000 EUR into the wallets, before the Liquid
   * wallet pays 1,000,000 sats into Exchange X, which is a venue account. */
  function withAccount(): Workspace {
    const workspace = saveTrade(scenario(), {
      id: BUY,
      kind: 'buy',
      occurredAt: '2025-01-10T12:00:00Z',
      sats: 2_000_000,
      fiatAmount: 1_000,
      fiatCurrency: 'EUR',
      source: 'csv',
    });
    workspace.trades!.venueAccounts = [{ id: ACCOUNT, counterpartyId: BOX }];
    return workspace;
  }

  it('moves no Bitcoin lots into the account for a Liquid deposit', () => {
    const workspace = withAccount();
    const provenance = computeProvenance(workspace);
    const { rows } = buildTradeLedger(workspace, provenance);
    const accounts = venueAccountSummaries(workspace, rows, provenance);
    // The box still knows the Liquid deposit and its time.
    expect(accounts[0].movements.map((entry) => [entry.kind, entry.txid])).toEqual([
      ['deposit', lid(2)],
    ]);
    const { events } = ledgerLotEvents(workspace, rows, accounts, provenance);
    expect(events.map((event) => [event.kind, event.id])).toEqual([['acquire', BUY]]);
    const lots = computeLedgerLots(workspace, rows, accounts, provenance, 'moving-average');
    expect(lots.open).toEqual([
      expect.objectContaining({ pool: WALLET_POOL, sats: 2_000_000, cost: 1_000 }),
    ]);
    expect(lots.open.some((lot) => lot.pool === accountPool(ACCOUNT))).toBe(false);
  });

  it('leaves German FIFO unchanged', () => {
    const workspace = withAccount();
    const provenance = computeProvenance(workspace);
    const { rows } = buildTradeLedger(workspace, provenance);
    const accounts = venueAccountSummaries(workspace, rows, provenance);
    const fifo = computeLedgerLots(workspace, rows, accounts, provenance, 'fifo');
    expect(fifo).toEqual(computeLedgerLots(workspace, rows, [], provenance, 'fifo'));
    expect(fifo.disposals).toEqual([]);
    expect(fifo.open.reduce((sum, lot) => sum + lot.sats, 0)).toBe(2_000_000);
    expect(fifo.open.reduce((sum, lot) => sum + (lot.cost ?? 0), 0)).toBe(1_000);
  });
});
