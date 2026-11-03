import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../../Core/ChainData';
import { createBatchTag } from '../../../../../../Core/Workspace/Annotations/batchMetadata';
import {
  saveCounterparty,
  setCounterpartySelection,
} from '../../../../../../Core/Workspace/Counterparties/counterparties';
import { walletTransactionCounterpartySubject } from '../../../../../../Core/Workspace/Counterparties/walletCounterpartySubjects';
import { createWorkspace } from '../../../../../../Core/Workspace/createWorkspace';
import { decideOwnWallet } from '../../../../../../Core/Workspace/Annotations/ownWallets';
import { computeProvenance } from '../../../../../../Core/Workspace/Provenance/provenance';
import type { Wallet } from '../../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { provenanceStatusColor } from '../../../../../Controls/Display/provenanceStatus';
import { provenancePerformanceWorkspace } from '../../../../../../../tests/fixtures/provenance-performance';
import type { GraphTx } from '../explorerContract';
import { analysis } from '../vendor/analysisStubs';
import { createPrevoutResolver, normalizeTransaction } from './normalizeTransaction';
import { classifyOutput, combineClassifications } from './outputClassification';
import {
  createProvenanceStyleProvider,
  provenanceExplorerLegend,
  provenanceVersion,
} from './provenanceStyleProvider';
import { unknownWalletId } from '../../../../../../Core/Workspace/Annotations/ownWallets';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 7;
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
const W2 = wallet(2, 'Gifts', [3, 4]);
const W3 = wallet(3, 'Cold', [5]);
const EXCHANGE = uuid(101);
const JOE = uuid(102);
const SHOP = uuid(103);
const EXT = 60;

/**
 * T1 Exchange->W1 (KYC). T2 Joe->W2 (noKYC). T3 W1 pays Shop with change.
 * T4 consolidates KYC change with the noKYC gift (first mixing). T5 moves the mixed coin.
 * T6 is an inflow with one KYC output and one unclassified output; T7 spends both.
 * T9 is a second KYC inflow; T8 spends it in a likely CoinJoin with outside inputs.
 */
const transactions = [
  tx(1, [attached(id(901), EXT + 1, 1.1)], [output(0, 1, 1)], 100),
  tx(2, [attached(id(902), EXT + 2, 0.6)], [output(0, 3, 0.5)], 101),
  tx(3, [spend(id(1), 0)], [output(0, EXT, 0.4), output(1, 2, 0.59)], 102),
  tx(4, [spend(id(3), 1), spend(id(2), 0)], [output(0, 5, 1.08)], 103),
  tx(5, [spend(id(4), 0)], [output(0, 1, 1.07)], 104),
  tx(6, [attached(id(906), EXT + 6, 0.5)], [output(0, 4, 0.2), output(1, 4, 0.29)], 105),
  tx(7, [spend(id(6), 0), spend(id(6), 1)], [output(0, 3, 0.48)], 106),
  tx(
    8,
    [spend(id(9), 0), attached(id(931), EXT + 3, 1), attached(id(932), EXT + 4, 1)],
    [output(0, 2, 0.9), output(1, EXT + 5, 0.9), output(2, EXT + 7, 0.9), output(3, 1, 0.16)],
    107,
  ),
  tx(9, [attached(id(909), EXT + 9, 1.2)], [output(0, 2, 1.1)], 99),
];

function scenario(): Workspace {
  let workspace = createWorkspace('Explorer provenance fixture', 'mainnet');
  workspace.wallets.definitions = [W1, W2, W3];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  const received = (party: string, name: string, w: Wallet, txid: string) => {
    const subject = walletTransactionCounterpartySubject(workspace, w, txid, 'received');
    workspace = saveCounterparty(workspace, { id: party, name }, subject);
  };
  const tag = (name: string, ids: string[]) => {
    workspace = createBatchTag(workspace, { name, color: '#22aa66' }, ids);
  };
  received(EXCHANGE, 'Exchange', W1, id(1));
  tag('KYC', [`tx:${id(1)}`, `out:${id(6)}:0`, `tx:${id(9)}`]);
  received(JOE, 'Joe', W2, id(2));
  tag('noKYC', [`out:${id(2)}:0`]);
  const subject = walletTransactionCounterpartySubject(workspace, W1, id(3), 'sent')!;
  workspace = saveCounterparty(workspace, { id: SHOP, name: 'Shop' });
  workspace = setCounterpartySelection(workspace, SHOP, subject, 'all');
  return workspace;
}

const result = computeProvenance(scenario());
const graph = (n: number): GraphTx =>
  normalizeTransaction(transactions.find((t) => t.txid === id(n)) ?? tx(n, [], [], 0), {
    network: 'mainnet',
  });
const provider = createProvenanceStyleProvider(result, { version: 7, theme: 'light' });
const edge = (from: number, to: number, outputIndices: number[]) =>
  provider.edgeStyle!({
    fromTxid: id(from),
    toTxid: id(to),
    outputIndices,
    fromTx: graph(from),
    toTx: graph(to),
  })!;

describe('provenance edge classes', () => {
  it('colours wallet outputs by their status and lists source names', () => {
    expect(classifyOutput(result, id(1), 0).edgeClass).toBe('kyc');
    expect(edge(1, 3, [0])).toMatchObject({
      color: provenanceStatusColor('kyc'),
      dash: '',
      opacity: 0.9,
      title: 'KYC: Exchange',
    });
    expect(classifyOutput(result, id(2), 0).edgeClass).toBe('nokyc');
    expect(edge(2, 4, [0]).title).toBe('noKYC: Joe');
  });

  it('marks the output of a transaction combining KYC and noKYC coins mixed', () => {
    expect(classifyOutput(result, id(4), 0)).toMatchObject({ edgeClass: 'mixed', status: 'mixed' });
    expect(edge(4, 5, [0])).toMatchObject({
      color: provenanceStatusColor('mixed'),
      title: 'MIXED: Exchange | Joe',
    });
  });

  it('combines several spent outputs by worst case', () => {
    expect(classifyOutput(result, id(6), 1).edgeClass).toBe('unknown');
    const partial = edge(6, 7, [0, 1]);
    expect(partial.dash).not.toBe('');
    expect(partial.color).toBe(provenanceStatusColor('kyc+unknown'));
    expect(partial.title).toMatch(/^KYC \+unknown: /);
    expect(
      combineClassifications([classifyOutput(result, id(1), 0), classifyOutput(result, id(2), 0)])
        .edgeClass,
    ).toBe('mixed');
    expect(combineClassifications([]).edgeClass).toBe('none');
    expect(
      provider.edgeStyle!({
        fromTxid: id(1),
        toTxid: id(3),
        outputIndices: [],
        fromTx: graph(1),
        toTx: graph(3),
      }),
    ).toBeUndefined();
  });

  it('lets an external payment inherit the profile of the wallet coins that left', () => {
    expect(result.outputs.has(`out:${id(3)}:0`)).toBe(false);
    expect(classifyOutput(result, id(3), 0)).toMatchObject({ edgeClass: 'kyc', status: 'kyc' });
    expect(edge(3, 99, [0]).title).toBe('KYC: Exchange');
    // A collaborative spend's external outputs also carry the co-spent outside inputs.
    expect(classifyOutput(result, id(8), 1)).toMatchObject({
      edgeClass: 'partial',
      status: 'kyc+unknown',
    });
    expect(edge(8, 99, [1]).title).toMatch(/outside inputs/);
  });

  it('dims outputs outside the wallets', () => {
    expect(classifyOutput(result, id(901), 0).edgeClass).toBe('outside');
    expect(edge(901, 1, [0])).toMatchObject({ opacity: 0.6, title: 'Outside wallets', dash: '' });
    const outside = edge(901, 1, [0]);
    expect(outside.color).not.toBe(provenanceStatusColor('kyc'));
  });

  it('scales width modestly with value', () => {
    const small = edge(6, 7, [0]).width!;
    const large = edge(4, 5, [0]).width!;
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThanOrEqual(4);
    expect(small).toBeGreaterThanOrEqual(1);
  });
});

describe('provenance node styling', () => {
  const node = (n: number) => ({ txid: id(n), tx: graph(n) });

  it('badges inflows, outflows and the first mixing', () => {
    const labels = (n: number) => provider.nodeBadges!(node(n)).map((badge) => badge.label);
    expect(labels(1)).toEqual(['IN']);
    expect(labels(3)).toEqual(['OUT']);
    expect(labels(4)).toEqual(['MIX']);
    expect(labels(5)).toEqual([]);
    expect(labels(8)).toEqual([]);
    expect(labels(901)).toEqual([]);
    const all = [1, 3, 4].flatMap((n) => provider.nodeBadges!(node(n)));
    expect(all.every((badge) => /^[A-Z]{2,3}$/.test(badge.label))).toBe(true);
  });

  it('leaves the CoinJoin badge to the explorer, which agrees with the engine', () => {
    expect(result.transactions.get(id(8))?.coinJoinKind).toBe('joinmarket');
    // The fetcher resolves previous outputs from loaded transactions, as here.
    const resolved = normalizeTransaction(
      transactions.find((t) => t.txid === id(8))!,
      {
        network: 'mainnet',
        resolvePrevout: createPrevoutResolver({
          network: 'mainnet',
          transactions: Object.fromEntries(transactions.map((t) => [t.txid, t])),
        }),
      },
    );
    expect(analysis.classifyTx(resolved)).toMatchObject({
      isCoinJoin: true,
      coinJoinType: 'JoinMarket',
    });
    expect(analysis.classifyTx(graph(3)).isCoinJoin).toBe(false);
  });

  it('labels inflows by sender and outflows by recipient', () => {
    expect(provider.nodeLabel!(node(1))).toBe('Exchange');
    expect(provider.nodeLabel!(node(3))).toBe('Shop');
    expect(provider.nodeLabel!(node(5))).toBeUndefined();
    expect(provider.nodeLabel!(node(901))).toBeUndefined();
  });

  it('adds an aura only at the contamination event and neutralizes non-wallet transactions', () => {
    expect(provider.nodeStyle!({ ...node(4), isRoot: false })?.aura).toBe(
      provenanceStatusColor('mixed'),
    );
    expect(provider.nodeStyle!({ ...node(5), isRoot: false })?.aura).toBeUndefined();
    expect(provider.nodeStyle!({ ...node(901), isRoot: true })).toMatchObject({ aura: '' });
  });

  it('borders wallet transactions in the colour of the coins they moved, like the Coins chips', () => {
    // An inflow from a KYC sender, a payment of those coins, and the mixed coins after tx 4
    expect(provider.nodeStyle!({ ...node(1), isRoot: false })).toEqual({
      stroke: provenanceStatusColor('kyc'),
    });
    expect(provider.nodeStyle!({ ...node(3), isRoot: false })?.stroke).toBe(
      provenanceStatusColor('kyc'),
    );
    expect(provider.nodeStyle!({ ...node(5), isRoot: false })?.stroke).toBe(
      provenanceStatusColor('mixed'),
    );
  });

  it("heads a node with the user's transaction label and leaves the rest untitled", () => {
    const titled = createProvenanceStyleProvider(result, {
      version: 1,
      transactionLabel: (txid) => (txid === id(3) ? '  Paid the shop ' : undefined),
    });
    expect(titled.nodeTitle!(node(3))).toBe('Paid the shop');
    expect(titled.nodeTitle!(node(1))).toBeUndefined();
    expect(provider.nodeTitle!(node(3))).toBeUndefined();
  });

  it('exposes the legend and the caller version', () => {
    expect(provider.version).toBe(7);
    const legend = provider.legend!;
    // Every edge colour, line style and badge the provider draws is explained
    expect(legend.filter((entry) => !entry.dash && !entry.badge && !entry.width)).toHaveLength(4);
    expect(legend.filter((entry) => entry.dash)).toHaveLength(1);
    expect(legend.filter((entry) => entry.width)).toHaveLength(1);
    expect(legend.flatMap((entry) => entry.badge ?? [])).toEqual(['IN', 'OUT', 'MIX']);
    expect(legend.every((entry) => entry.group)).toBe(true);
    const again = computeProvenance(scenario());
    expect(provenanceVersion(result)).toBe(provenanceVersion(result));
    expect(provenanceVersion(again)).not.toBe(provenanceVersion(result));
    const labels = {};
    expect(provenanceVersion(result, labels)).toBe(provenanceVersion(result, labels));
    expect(provenanceVersion(result, labels)).not.toBe(provenanceVersion(result));
    expect(provenanceVersion(result, {})).not.toBe(provenanceVersion(result, labels));
  });

  it('draws with the requested theme and keeps the legend in step', () => {
    const dark = createProvenanceStyleProvider(result, { version: 7, theme: 'dark' });
    expect(dark.legend![0].color).toBe(provenanceStatusColor('kyc', 'dark'));
    expect(dark.legend![0].color).not.toBe(provider.legend![0].color);
    expect(
      dark.edgeStyle!({
        fromTxid: id(1),
        toTxid: id(3),
        outputIndices: [0],
        fromTx: graph(1),
        toTx: graph(3),
      })?.color,
    ).toBe(provenanceStatusColor('kyc', 'dark'));
  });
});

describe('30-wallet fixture', () => {
  it('styles every external payment from its funding coins without outside edges', () => {
    const fixture = provenancePerformanceWorkspace(1500);
    const derived = computeProvenance(fixture);
    const styled = createProvenanceStyleProvider(derived, { version: 1 });
    let payments = 0;
    for (const record of derived.transactions.values()) {
      if (record.kind !== 'outflow') continue;
      for (const external of record.externalOutputs) {
        payments++;
        const classified = classifyOutput(derived, record.transactionId, external.vout);
        expect(classified.edgeClass).not.toBe('outside');
        expect(classified.sourceIds).toEqual(record.senderSourceIds);
      }
    }
    expect(payments).toBeGreaterThan(0);
    expect(styled.legend).toEqual(provenanceExplorerLegend());
  });
});

describe('confirmed unknown wallets', () => {
  const through = [
    tx(1, [attached(id(901), EXT + 1, 1.1)], [output(0, 1, 1)], 100),
    tx(2, [spend(id(1), 0)], [output(0, EXT + 20, 0.7), output(1, 2, 0.29)], 101),
    tx(3, [spend(id(2), 0)], [output(0, 3, 0.69)], 102),
  ];
  const workspace = createWorkspace('Unknown wallet styling', 'mainnet');
  workspace.wallets.definitions = [W1, W2];
  workspace.chainData.transactions = Object.fromEntries(through.map((t) => [t.txid, t]));
  const confirmed = computeProvenance(
    decideOwnWallet(workspace, { addresses: [addressOf(EXT + 20)], status: 'confirmed' }),
  );
  const graphOf = (n: number) =>
    normalizeTransaction(through[n - 1], { network: 'mainnet' }) satisfies GraphTx;
  const styledEdge = (styled: ReturnType<typeof createProvenanceStyleProvider>) =>
    styled.edgeStyle!({
      fromTxid: id(2),
      toTxid: id(3),
      outputIndices: [0],
      fromTx: graphOf(2),
      toTx: graphOf(3),
    })!;

  it('styles their outputs as own and badges the transactions that touch them', () => {
    const styled = createProvenanceStyleProvider(confirmed, { version: 1, theme: 'light' });
    const style = styledEdge(styled);
    expect(classifyOutput(confirmed, id(2), 0)).toMatchObject({ unknownWallet: true });
    expect(style.opacity).toBe(0.9);
    expect(style.dash).toBe('1 3');
    expect(style.title).toMatch(/^Your unknown wallet, /);
    expect(styled.nodeBadges!({ txid: id(3), tx: graphOf(3) }).map((b) => b.label)).toEqual(['UW']);
    expect(styled.nodeBadges!({ txid: id(1), tx: graphOf(1) }).map((b) => b.label)).toEqual(['IN']);
    expect(styled.legend?.flatMap((entry) => entry.badge ?? [])).toContain('UW');
  });

  it.each(['light', 'dark'] as const)(
    'draws the badge and legend entry in the same %s colour, apart from the other marks',
    (theme) => {
      const styled = createProvenanceStyleProvider(confirmed, { version: 1, theme });
      const badge = styled.nodeBadges!({ txid: id(3), tx: graphOf(3) })[0];
      const entry = styled.legend!.find((legend) => legend.badge === 'UW')!;
      const line = styled.legend!.find((legend) => legend.dash === '1 3')!;
      expect(badge.color).toBe(entry.color);
      expect(line.color).toBe(entry.color);
      const others = provenanceExplorerLegend(theme).map((legend) => legend.color);
      expect(others).not.toContain(badge.color);
      expect(styled.legend).toEqual(provenanceExplorerLegend(theme, true));
      expect(styledEdge(styled).color).toBe(provenanceStatusColor('unknown', theme));
    },
  );

  it('changes the unknown wallet colour with the theme', () => {
    const [light, dark] = (['light', 'dark'] as const).map(
      (theme) => provenanceExplorerLegend(theme, true).find((entry) => entry.badge === 'UW')!.color,
    );
    expect(light).not.toBe(dark);
  });

  it('keeps the CoinJoin badge out of the style provider in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      const styled = createProvenanceStyleProvider(result, { version: 1, theme });
      const labels = transactions.flatMap((t) =>
        styled.nodeBadges!({ txid: t.txid, tx: graph(Number.parseInt(t.txid, 16)) }).map(
          (badge) => badge.label,
        ),
      );
      expect(labels).not.toContain('CJ');
      expect(labels).not.toContain('UW');
    }
  });

  it('keeps partial edges outside unknown wallets on the partial dash', () => {
    const partial = createProvenanceStyleProvider(result, { version: 1, theme: 'dark' });
    expect(
      partial.edgeStyle!({
        fromTxid: id(6),
        toTxid: id(7),
        outputIndices: [0, 1],
        fromTx: graph(6),
        toTx: graph(7),
      })?.dash,
    ).toBe('4 3');
  });
});

describe('timeline lanes', () => {
  const styled = createProvenanceStyleProvider(result, {
    version: 1,
    theme: 'light',
    wallets: [W1, W2, W3],
  });
  const laneOf = (n: number) => styled.laneOf!({ txid: id(n), tx: graph(n) });

  it('gives each wallet a lane in the listed order, named and coloured like the wallet', () => {
    expect(
      styled.lanes!.map(({ id, label, color, group }) => ({ id, label, color, group })),
    ).toEqual([
      { id: W1.id, label: 'Savings', color: W1.color, group: 'wallet' },
      { id: W2.id, label: 'Gifts', color: W2.color, group: 'wallet' },
      { id: W3.id, label: 'Cold', color: W3.color, group: 'wallet' },
    ]);
  });

  it('puts a transaction in the lane of the wallet whose coins it spends', () => {
    // T3 spends W1's coin; T5 spends the coin T4 sent to W3; T7 spends two W2 coins
    expect([laneOf(3), laneOf(5), laneOf(7)]).toEqual([W1.id, W3.id, W2.id]);
  });

  it('puts a pure inflow in the lane of the receiving wallet', () => {
    expect([laneOf(1), laneOf(2), laneOf(9)]).toEqual([W1.id, W2.id, W1.id]);
  });

  it('breaks a tie between spending wallets by lane order', () => {
    // T4 spends one W1 coin and one W2 coin
    expect(laneOf(4)).toBe(W1.id);
  });

  it('leaves transactions that touch no wallet outside the lanes', () => {
    expect(laneOf(901)).toBeUndefined();
    const noWallets = createProvenanceStyleProvider(result, { version: 1, theme: 'light' });
    expect(noWallets.lanes).toEqual([]);
    expect(noWallets.laneOf!({ txid: id(3), tx: graph(3) })).toBeUndefined();
  });

  it('gives a confirmed unknown wallet its own lane after the wallets', () => {
    const through = [
      tx(1, [attached(id(901), EXT + 1, 1.1)], [output(0, 1, 1)], 100),
      tx(2, [spend(id(1), 0)], [output(0, EXT + 20, 0.7), output(1, 2, 0.29)], 101),
      tx(3, [spend(id(2), 0)], [output(0, EXT + 21, 0.69)], 102),
    ];
    let workspace = createWorkspace('Unknown wallet lanes', 'mainnet');
    workspace.wallets.definitions = [W1];
    workspace.chainData.transactions = Object.fromEntries(through.map((t) => [t.txid, t]));
    workspace = decideOwnWallet(workspace, {
      addresses: [addressOf(EXT + 20)],
      status: 'confirmed',
      name: 'Old phone',
    });
    const ownWallets = workspace.annotations.ownWallets!;
    const withUnknown = createProvenanceStyleProvider(computeProvenance(workspace), {
      version: 1,
      theme: 'light',
      wallets: [W1],
      ownWallets,
    });
    const unknownLane = unknownWalletId(ownWallets[0]!);
    expect(withUnknown.lanes!.map((lane) => lane.id)).toEqual([W1.id, unknownLane]);
    // The lane is named as the user's unknown wallet (wording from the acceptance criteria)
    expect(withUnknown.lanes![1]!.label).toBe('Unknown wallet: Old phone');
    expect(withUnknown.lanes![1]!.group).toBe('unknown-wallet');
    const graphOf = (n: number) => normalizeTransaction(through[n - 1]!, { network: 'mainnet' });
    expect(withUnknown.laneOf!({ txid: id(3), tx: graphOf(3) })).toBe(unknownLane);
    expect(withUnknown.laneOf!({ txid: id(2), tx: graphOf(2) })).toBe(W1.id);
  });
});
