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
import { linkTradeToTransaction, saveTrade } from './tradeEdits';
import { suggestTradeMatches } from './tradeMatching';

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
