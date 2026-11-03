import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../../Core/ChainData';
import {
  saveCounterparty,
  setCounterpartySelection,
} from '../../../../../../Core/Workspace/Counterparties/counterparties';
import { walletTransactionCounterpartySubject } from '../../../../../../Core/Workspace/Counterparties/walletCounterpartySubjects';
import { createWorkspace } from '../../../../../../Core/Workspace/createWorkspace';
import { decideOwnWallet } from '../../../../../../Core/Workspace/Annotations/ownWallets';
import { computeProvenance } from '../../../../../../Core/Workspace/Provenance/provenance';
import { findPossibleOwnWallets } from '../../../../../../Core/Workspace/Provenance/possibleOwnWallets';
import type { Wallet } from '../../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { provenanceStatusColor } from '../../../../../Controls/Display/provenanceStatus';
import { normalizeTransaction } from './normalizeTransaction';
import { createProvenanceStyleProvider } from './provenanceStyleProvider';
import { walletBalances } from './provenanceEndpoints';
import { buildTestWorkspace } from '../../../../../../../tests/fixtures/test-workspace';
import { blackBoxes } from '../../../../../../Core/Workspace/Trades/blackBoxes';
import { buildTradeLedger } from '../../../../../../Core/Workspace/Trades/ledger';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 9;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));
const output = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: scriptOf(address) },
});
const attached = (txid: string, address: number, btc: number): TxInput => ({
  txid,
  vout: 0,
  prevout: { value: btc, scriptPubKey: { hex: scriptOf(address) } },
});
const spend = (txid: string, vout: number): TxInput => ({ txid, vout });
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height },
});
function wallet(n: number, name: string, addresses: number[]): Wallet {
  return {
    id: uuid(n),
    name,
    key: '',
    color: '#336699',
    scriptType: 'p2wpkh',
    addresses: addresses.map((address, index) => ({
      address: addressOf(address),
      scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
      path: `account/0/${index}`,
      branch: 0,
      index,
    })),
  };
}

const W1 = wallet(1, 'Savings', [1, 2]);
const W2 = wallet(2, 'Spending', [3, 4]);
const KRAKEN = uuid(101);
const SHOP = uuid(102);
const EXT = 60;

/**
 * T1 Kraken -> W1. T2 an unlabelled inflow to W2. T3 W1 pays Shop twice, with change. T4 spends W1's change in a CoinJoin with two outside inputs. T5 W2 pays a suggested own
 * wallet (EXT+20), which T6 sweeps into W1. T7 W1 pays Boltz; T8 is the linked inflow to W2.
 */
const transactions = [
  tx(1, [attached(id(901), EXT + 1, 1.1)], [output(0, 1, 1)], 100),
  tx(2, [attached(id(902), EXT + 2, 0.6)], [output(0, 3, 0.5)], 101),
  tx(3, [spend(id(1), 0)], [output(0, EXT, 0.4), output(1, EXT + 9, 0.1), output(2, 2, 0.49)], 102),
  tx(
    4,
    [spend(id(3), 2), attached(id(931), EXT + 3, 0.49), attached(id(932), EXT + 4, 0.49)],
    [output(0, 1, 0.3), output(1, EXT + 5, 0.3), output(2, EXT + 7, 0.3), output(3, 4, 0.05)],
    103,
  ),
  tx(5, [spend(id(2), 0)], [output(0, EXT + 20, 0.4999)], 104),
  tx(6, [spend(id(5), 0)], [output(0, 2, 0.4998)], 105),
  tx(7, [spend(id(4), 0)], [output(0, EXT + 30, 0.2), output(1, 1, 0.09)], 106),
  tx(8, [attached(id(908), EXT + 31, 0.199)], [output(0, 4, 0.199)], 107),
];

function scenario(): Workspace {
  let workspace = createWorkspace('Endpoints fixture', 'mainnet');
  workspace.wallets.definitions = [W1, W2];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  workspace = saveCounterparty(
    workspace,
    { id: KRAKEN, name: 'Kraken' },
    walletTransactionCounterpartySubject(workspace, W1, id(1), 'received'),
  );
  workspace = saveCounterparty(workspace, { id: SHOP, name: 'Shop' });
  const sent = walletTransactionCounterpartySubject(workspace, W1, id(3), 'sent')!;
  workspace = setCounterpartySelection(workspace, SHOP, sent, 'all');
  workspace.annotations.bridges = [
    {
      id: uuid(500),
      kind: 'link',
      outflowOutputIds: [`out:${id(7)}:0`],
      inflowTransactionIds: [id(8)],
      provider: 'boltz',
    },
  ];
  return workspace;
}

const workspace = scenario();
const result = computeProvenance(workspace);
const possible = findPossibleOwnWallets(workspace);
const provider = createProvenanceStyleProvider(result, {
  version: 1,
  theme: 'light',
  wallets: [W1, W2],
  possible,
});
const graph = (n: number) =>
  normalizeTransaction(
    transactions.find((t) => t.txid === id(n))!,
    { network: 'mainnet' },
  );
const endpoints = (n: number) => provider.endpoints!({ txid: id(n), tx: graph(n) })!;
const brief = (list: readonly { label: string; unknown: boolean; amountSats: number }[]) =>
  list.map(({ label, unknown, amountSats }) => ({ label, unknown, amountSats }));

describe('endpoints for the In and Out bands', () => {
  it('names a labelled sender with the received amount and the coins’ class colour', () => {
    const { sources, destinations } = endpoints(1);
    expect(brief(sources)).toEqual([{ label: 'Kraken', unknown: false, amountSats: 100_000_000 }]);
    expect(sources[0]!.counterpartyId).toBe(KRAKEN);
    expect(sources[0]!.color).toBe(
      provenanceStatusColor(result.outputs.get(`out:${id(1)}:0`)!.status, 'light'),
    );
    expect(destinations).toEqual([]);
  });

  it('asks for an unlabelled sender', () => {
    expect(brief(endpoints(2).sources)).toEqual([
      { label: '', unknown: true, amountSats: 50_000_000 },
    ]);
  });

  it('names the recipient of each paid output, leaving change out', () => {
    expect(brief(endpoints(3).destinations)).toEqual([
      { label: 'Shop', unknown: false, amountSats: 40_000_000 },
      { label: 'Shop', unknown: false, amountSats: 10_000_000 },
    ]);
  });

  it('groups CoinJoin participants’ outputs into one destination', () => {
    expect(brief(endpoints(4).destinations)).toEqual([
      { label: 'CoinJoin participants (2)', unknown: false, amountSats: 60_000_000 },
    ]);
  });

  it('turns a confirmed Boltz link into the two ends of one swap', () => {
    const out = endpoints(7).destinations;
    const back = endpoints(8).sources;
    expect(out).toHaveLength(1);
    expect(back).toHaveLength(1);
    expect(out[0]!.link).toEqual({ id: uuid(500), kind: 'swap', label: 'Boltz' });
    expect(back[0]!.link).toEqual(out[0]!.link);
    expect([out[0]!.unknown, back[0]!.unknown]).toEqual([false, false]);
  });

  it('shows a suggested own wallet at both ends as an unknown with its confidence', () => {
    const cluster = possible.byTransaction.get(id(5));
    expect(cluster).toBeDefined();
    const out = endpoints(5).destinations;
    const back = endpoints(6).sources;
    for (const list of [out, back]) {
      expect(list).toHaveLength(1);
      expect(list[0]!.unknown).toBe(true);
      expect(list[0]!.suggestion).toEqual({ id: cluster!.id, confidence: expect.any(String) });
      expect(list[0]!.link).toMatchObject({ id: `own:${cluster!.id}`, kind: 'own-wallet' });
    }
    expect(['Very likely', 'Possible', 'Unlikely']).toContain(out[0]!.suggestion!.confidence);
  });

  it('drops the suggestion once it is confirmed, and the ends become internal', () => {
    const confirmed = decideOwnWallet(workspace, {
      addresses: possible.byTransaction.get(id(5))!.addresses,
      status: 'confirmed',
    });
    const after = createProvenanceStyleProvider(computeProvenance(confirmed), {
      version: 2,
      theme: 'light',
      wallets: [W1, W2],
      ownWallets: confirmed.annotations.ownWallets,
      possible: findPossibleOwnWallets(confirmed),
    });
    const ends = (n: number) => after.endpoints!({ txid: id(n), tx: graph(n) });
    expect(ends(5)?.destinations ?? []).toEqual([]);
    expect(ends(6)?.sources ?? []).toEqual([]);
  });

  it('shows a rejected suggestion as a plain unknown again', () => {
    const rejected = decideOwnWallet(workspace, {
      addresses: possible.byTransaction.get(id(5))!.addresses,
      status: 'rejected',
    });
    const after = createProvenanceStyleProvider(computeProvenance(rejected), {
      version: 3,
      theme: 'light',
      wallets: [W1, W2],
      possible: findPossibleOwnWallets(rejected),
    });
    const out = after.endpoints!({ txid: id(5), tx: graph(5) })!.destinations;
    expect(out).toHaveLength(1);
    expect(out[0]!.unknown).toBe(true);
    expect(out[0]!.suggestion).toBeUndefined();
  });

  it('lists own inputs and outputs for the open box', () => {
    expect(provider.ownPorts!({ txid: id(3), tx: graph(3) })).toEqual({
      inputs: [0],
      outputs: [2],
    });
    expect(provider.ownPorts!({ txid: id(901), tx: graph(1) })).toBeUndefined();
  });
});

describe('coins unspent now', () => {
  it('reports open ends and balances only with positive evidence', () => {
    // No coin check: every coin's spend status is unknown, so nothing is shown as unspent
    expect(provider.openEnds!({ txid: id(6), tx: graph(6) })).toBeUndefined();
    expect(provider.lanes!.every((lane) => lane.balanceSats === undefined)).toBe(true);

    const coins = result.coins;
    const checked = {
      ...result,
      coins: coins.map((coin) => ({ ...coin, spendState: 'unspent-at-check' as const })),
    };
    const withCheck = createProvenanceStyleProvider(checked, {
      version: 4,
      theme: 'light',
      wallets: [W1, W2],
    });
    const open = withCheck.openEnds!({ txid: id(6), tx: graph(6) })!;
    expect(open.map((end) => [end.vout, end.amountSats])).toEqual([[0, 49_980_000]]);
    const balances = walletBalances(checked);
    expect(withCheck.lanes!.find((lane) => lane.id === W1.id)!.balanceSats).toBe(
      balances.get(W1.id),
    );
    // One coin with an unknown spend status makes its wallet's balance unknown
    const partly = {
      ...checked,
      coins: checked.coins.map((coin, i) =>
        i === 0 ? { ...coin, spendState: 'unknown' as const } : coin,
      ),
    };
    const unknownWallet = coins[0]!.walletIds[0]!;
    expect(walletBalances(partly).get(unknownWallet)).toBeUndefined();
  });
});

describe('black box lanes', () => {
  const { workspace: fixture } = buildTestWorkspace();
  const provenance = computeProvenance(fixture);
  const boxes = blackBoxes(fixture, buildTradeLedger(fixture, provenance).rows, provenance);
  const styled = createProvenanceStyleProvider(provenance, {
    version: 9,
    theme: 'light',
    wallets: fixture.wallets.definitions,
    boxes,
  });
  const normalized = (txid: string) =>
    normalizeTransaction(fixture.chainData.transactions[txid]!, { network: fixture.network });

  it('gives each own account a lane before the wallets, with its movements', () => {
    const lanes = styled.lanes!;
    const boxLanes = lanes.filter((lane) => lane.box);
    expect(boxLanes.length).toBe(boxes.length);
    expect(boxLanes.length).toBeGreaterThan(0);
    expect(lanes.slice(0, boxLanes.length).every((lane) => lane.group === 'account')).toBe(true);
    const kraken = boxLanes.find((lane) => lane.label === 'Kraken account')!;
    expect(kraken.box!.events.some((event) => event.txid && event.direction === 'in')).toBe(true);
    // No transaction is ever placed in a box lane
    for (const txid of Object.keys(fixture.chainData.transactions))
      expect(styled.laneOf!({ txid, tx: normalized(txid) })?.startsWith('box:') ?? false).toBe(
        false,
      );
  });

  it('connects payments into a box and withdrawals from it to its lane instead of chips', () => {
    const kraken = styled.lanes!.find((lane) => lane.label === 'Kraken account')!;
    const deposit = kraken.box!.events.find((event) => event.direction === 'in' && event.txid)!;
    const withdrawal = kraken.box!.events.find((event) => event.direction === 'out' && event.txid)!;
    const ends = (txid: string) => styled.endpoints!({ txid, tx: normalized(txid) });
    expect(
      ends(deposit.txid!)?.destinations.some((e) => e.label === 'Kraken account') ?? false,
    ).toBe(false);
    expect(ends(withdrawal.txid!)?.sources.some((e) => e.label === 'Kraken account') ?? false).toBe(
      false,
    );
    // Without box lanes the same payment is an Out chip
    const plain = createProvenanceStyleProvider(provenance, {
      version: 10,
      theme: 'light',
      wallets: fixture.wallets.definitions,
    });
    expect(
      plain.endpoints!({ txid: deposit.txid!, tx: normalized(deposit.txid!) })!.destinations.some(
        (e) => e.label === 'Kraken account',
      ),
    ).toBe(true);
  });
});
