import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import type { LiquidTransaction, LiquidTxOutput } from '../../ChainData/liquidTransaction';
import { EURX_ASSET_ID, LBTC_ASSET_ID } from '../../Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../Liquid/fakeLiquidPrimitives';
import { LIQUID_TEST_XPUB } from '../../../../tests/fixtures/liquidLightningWorkspace';
import { provenancePerformanceWorkspace } from '../../../../tests/fixtures/provenance-performance';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import { linkInflowToOutflows } from '../Annotations/bridges';
import type { CounterpartyLink } from '../Counterparties/counterpartyRecords';
import type { LiquidWallet, Wallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import { rankLinkCandidates, suggestPegInLinks } from './bridgeCandidates';
import { computeProvenance, MISSING_SOURCE_ID, type ProvenanceResult } from './provenance';

const id = (n: number) => n.toString(16).padStart(64, '0');
/** Liquid transaction IDs live apart from the Bitcoin ones in these scenarios. */
const lid = (n: number) => 'e'.repeat(8) + n.toString(16).padStart(56, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 13;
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
  prevout: { value: btc, scriptPubKey: output(0, 300 + n, btc).scriptPubKey },
});
const spend = (txid: string, vout = 0): TxInput => ({ txid, vout });
const BITCOIN_TIME = 1_700_000_000;
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height, blocktime: BITCOIN_TIME + height * 600 },
});
const out = (txid: string, vout = 0) => outpointReference(txid, vout);

const HOT: Wallet = {
  id: uuid(1),
  name: 'Hot',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2, 3, 4, 5, 6, 7, 8].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};

const primitives = createFakeLiquidPrimitives();
function liquidWallet(walletId: string, count: number): LiquidWallet {
  const descriptor = primitives.parseCtDescriptor(
    fakeCtDescriptorText(LIQUID_TEST_XPUB, '3c'.repeat(32)),
    'liquid',
  );
  return {
    id: walletId,
    name: 'Liquid',
    color: '#17becf',
    descriptor: descriptor.text,
    scriptType: descriptor.scriptType,
    addresses: Array.from({ length: count }, (_, index) => {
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
const LQ = liquidWallet(uuid(2), 12);
const script = (index: number) => LQ.addresses[index].scriptPubKey;
const FOREIGN_SCRIPT = '0014' + 'ee'.repeat(20);
const PEG_OUT_SCRIPT = '6a20' + 'ab'.repeat(32) + '160014' + 'cd'.repeat(20);
const LBTC = LBTC_ASSET_ID.liquid;

const lbtc = (n: number, scriptPubKey: string, amount: number): LiquidTxOutput => ({
  n,
  kind: 'unblinded',
  scriptPubKey,
  asset: LBTC,
  amount,
});
const eurx = (n: number, scriptPubKey: string, amount: number): LiquidTxOutput => ({
  n,
  kind: 'unblinded',
  scriptPubKey,
  asset: EURX_ASSET_ID,
  amount,
});
const blinded = (n: number, scriptPubKey = FOREIGN_SCRIPT): LiquidTxOutput => ({
  n,
  kind: 'blinded',
  scriptPubKey,
});
const fee = (n: number, amount: number): LiquidTxOutput => ({
  n,
  kind: 'fee',
  asset: LBTC,
  amount,
});
/** Liquid blocks come every minute; heights start at 3,000,000. */
const LIQUID_HEIGHT = 3_000_000;
const ltx = (
  n: number,
  vin: LiquidTransaction['vin'],
  vout: LiquidTxOutput[],
  minutes: number,
): LiquidTransaction => ({
  txid: lid(n),
  vin,
  vout,
  status: {
    kind: 'confirmed',
    blockHeight: LIQUID_HEIGHT + minutes,
    blocktime: BITCOIN_TIME + minutes * 60,
  },
});
const pegin = (txid: string, vout = 0) => ({ txid, vout, pegin: { txid, vout } });
const lspend = (txid: string, vout = 0) => ({ txid, vout });
const partner = (n: number) => ({
  txid: 'f'.repeat(8) + n.toString(16).padStart(56, '0'),
  vout: 0,
});

const COINBASE = uuid(201);
const PARENTS = uuid(202);
const KRAKEN = uuid(203);
const SIDESWAP = uuid(204);
const SHOP = uuid(205);

function workspaceWith(
  bitcoin: Transaction[],
  liquid: LiquidTransaction[] = [],
  liquidWallets: LiquidWallet[] = [LQ],
): Workspace {
  const workspace = createWorkspace('Liquid provenance', 'mainnet');
  workspace.wallets.definitions = [HOT];
  workspace.chainData.transactions = Object.fromEntries(bitcoin.map((t) => [t.txid, t]));
  if (liquidWallets.length) workspace.wallets.liquid = liquidWallets;
  if (liquid.length)
    workspace.chainData.liquid = {
      network: 'liquid',
      transactions: Object.fromEntries(liquid.map((t) => [t.txid, t])),
    };
  return workspace;
}

function party(
  workspace: Workspace,
  counterpartyId: string,
  name: string,
  rampKind?: 'own-account',
) {
  workspace.counterparties ??= { definitions: [], links: [] };
  workspace.counterparties.definitions.push({ id: counterpartyId, ...(rampKind && { rampKind }) });
  workspace.annotations.entities[`party:${counterpartyId}`] = {
    label: name,
    note: '',
    icon: '',
    bookmarked: false,
  };
}
const relate = (workspace: Workspace, link: CounterpartyLink) =>
  workspace.counterparties!.links.push(link);
const received = (
  counterpartyId: string,
  walletId: string,
  txid: string,
  outputs: string[],
): CounterpartyLink => ({
  kind: 'wallet-transaction',
  counterpartyId,
  walletId,
  transactionId: txid,
  direction: 'received',
  walletOutputIds: outputs,
});
const sent = (
  counterpartyId: string,
  walletId: string,
  txid: string,
  inputs: string[],
): CounterpartyLink => ({
  kind: 'wallet-transaction',
  counterpartyId,
  walletId,
  transactionId: txid,
  direction: 'sent',
  walletOutputIds: inputs,
});
function tag(workspace: Workspace, name: string, ids: string[]) {
  workspace.annotations.tags = [
    ...(workspace.annotations.tags ?? []),
    {
      id: uuid(9000 + (workspace.annotations.tags?.length ?? 0)),
      name,
      color: '#22aa66',
      nodeIds: ids,
    },
  ];
}
const pegIn = (workspace: Workspace, bridge: number, inflow: string, outputs: string[]) =>
  linkInflowToOutflows(workspace, {
    id: uuid(bridge),
    inflowTransactionId: inflow,
    outflowOutputIds: outputs,
    provider: 'peg',
    inflowChain: 'liquid',
  });
const pegOut = (workspace: Workspace, bridge: number, inflow: string, outputs: string[]) =>
  linkInflowToOutflows(workspace, {
    id: uuid(bridge),
    inflowTransactionId: inflow,
    outflowOutputIds: outputs,
    provider: 'peg',
    outflowChain: 'liquid',
  });
const names = (result: ProvenanceResult, ids: readonly string[]) =>
  ids.map((sourceId) => result.sources.get(sourceId)?.name).sort();

/**
 * Coinbase (KYC) and Parents (noKYC) pay the hot wallet; each coin is sent to the federation
 * (B3, B4) and claimed on Liquid by a peg-in (L1, L2).
 */
const B1 = tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100);
const B2 = tx(2, [outside(2, 0.6)], [output(0, 2, 0.5)], 101);
const B3 = tx(3, [spend(id(1))], [output(0, 70, 0.5), output(1, 3, 0.4999)], 102);
const B4 = tx(4, [spend(id(2))], [output(0, 71, 0.3), output(1, 4, 0.1999)], 103);
const L1 = ltx(1, [pegin(id(3))], [lbtc(0, script(0), 49_990_000), fee(1, 10_000)], 2000);
const L2 = ltx(2, [pegin(id(4))], [lbtc(0, script(1), 29_990_000), fee(1, 10_000)], 2010);

function pegScenario(liquid: LiquidTransaction[] = [], bitcoin: Transaction[] = []) {
  const workspace = workspaceWith([B1, B2, B3, B4, ...bitcoin], [L1, L2, ...liquid]);
  party(workspace, COINBASE, 'Coinbase');
  party(workspace, PARENTS, 'Parents');
  relate(workspace, received(COINBASE, HOT.id, id(1), [out(id(1))]));
  relate(workspace, received(PARENTS, HOT.id, id(2), [out(id(2))]));
  tag(workspace, 'KYC', [`tx:${id(1)}`]);
  tag(workspace, 'noKYC', [`tx:${id(2)}`]);
  return workspace;
}
const pegged = (liquid: LiquidTransaction[] = [], bitcoin: Transaction[] = []) =>
  pegIn(pegIn(pegScenario(liquid, bitcoin), 301, lid(1), [out(id(3))]), 302, lid(2), [out(id(4))]);

describe('peg-ins', () => {
  it('suggests the Bitcoin output a peg-in claims as exact, and links nothing by itself', () => {
    const workspace = pegScenario();
    const result = computeProvenance(workspace);
    expect(result.transactions.get(lid(1))).toMatchObject({
      kind: 'inflow',
      chain: 'liquid',
      peginOutputIds: [out(id(3))],
    });
    // Unlinked, the peg-in is an inflow to label like any other.
    expect(result.worklists.inflows.map((row) => [row.transactionId, row.chain])).toEqual([
      [lid(1), 'liquid'],
      [lid(2), 'liquid'],
    ]);
    expect(result.outputs.get(out(lid(1)))!.status).toBe('unknown');
    expect(suggestPegInLinks(result)).toEqual([
      { inflowTransactionId: lid(1), outflowOutputIds: [out(id(3))] },
      { inflowTransactionId: lid(2), outflowOutputIds: [out(id(4))] },
    ]);
    const candidates = rankLinkCandidates(
      result,
      workspace.chainData.transactions,
      lid(1),
      new Set(),
      workspace.chainData.liquid!.transactions,
    );
    expect(candidates[0]).toMatchObject({ outputId: out(id(3)), match: 'exact' });
    expect(workspace.annotations.bridges).toBeUndefined();
  });

  it('keeps KYC coins pegged in KYC on Liquid once the user confirms the link', () => {
    const result = computeProvenance(pegIn(pegScenario(), 301, lid(1), [out(id(3))]));
    const coin = result.outputs.get(out(lid(1)))!;
    expect(coin).toMatchObject({ chain: 'liquid', status: 'kyc', valueSats: 49_990_000 });
    expect(names(result, coin.sourceIds)).toEqual(['Coinbase']);
    expect(result.bridges.get(lid(1))).toMatchObject({ kind: 'link', provider: 'peg' });
    expect(result.worklists.inflows.map((row) => row.transactionId)).toEqual([lid(2)]);
    // The peg-in payment comes back through the link: it needs no recipient.
    expect(result.worklists.outflows.map((row) => row.transactionId)).toEqual([id(4)]);
    expect(suggestPegInLinks(result).map((entry) => entry.inflowTransactionId)).toEqual([lid(2)]);
    expect(result.coins.find((entry) => entry.outputId === out(lid(1)))).toMatchObject({
      chain: 'liquid',
      spendState: 'unknown',
    });
  });

  it('reports mixing on Liquid when pegged KYC and noKYC coins are consolidated', () => {
    const L3 = ltx(
      3,
      [lspend(lid(1)), lspend(lid(2))],
      [lbtc(0, script(2), 79_970_000), fee(1, 10_000)],
      2020,
    );
    const result = computeProvenance(pegged([L3]));
    expect(result.transactions.get(lid(3))!.kind).toBe('internal');
    expect(result.outputs.get(out(lid(3)))!.status).toBe('mixed');
    const event = result.contaminationEvents.find((entry) => entry.transactionId === lid(3))!;
    expect(names(result, event.kycSourceIds)).toEqual(['Coinbase']);
    expect(names(result, event.noKycSourceIds)).toEqual(['Parents']);
    expect(event.kycInputIds).toEqual([out(lid(1))]);
    expect(event.walletIds).toEqual([LQ.id]);
  });
});

describe('peg-outs', () => {
  it('carries the Liquid sources back to Bitcoin through a confirmed link', () => {
    const L3 = ltx(
      3,
      [lspend(lid(1)), lspend(lid(2))],
      [lbtc(0, script(2), 79_970_000), fee(1, 10_000)],
      2020,
    );
    const L4 = ltx(
      4,
      [lspend(lid(3))],
      [
        { n: 0, kind: 'explicit', scriptPubKey: PEG_OUT_SCRIPT, asset: LBTC, amount: 50_000_000 },
        lbtc(1, script(3), 29_960_000),
        fee(2, 10_000),
      ],
      2030,
    );
    // The federation pays the peg-out on Bitcoin, later by block time.
    const B5 = tx(5, [outside(5, 0.5)], [output(0, 5, 0.4995)], 260);
    const result = computeProvenance(pegOut(pegged([L3, L4], [B5]), 303, id(5), [out(lid(4))]));
    const L4result = result.transactions.get(lid(4))!;
    expect(L4result.kind).toBe('outflow');
    expect(L4result.externalOutputs).toEqual([
      expect.objectContaining({ outputId: out(lid(4)), valueSats: 50_000_000, bridged: 'link' }),
    ]);
    expect(result.worklists.outflows.map((row) => row.transactionId)).not.toContain(lid(4));
    const back = result.outputs.get(out(id(5)))!;
    expect(back.chain).toBeUndefined();
    expect(back.status).toBe('mixed');
    expect(names(result, back.sourceIds)).toEqual(['Coinbase', 'Parents']);
    expect(result.bridges.get(id(5))).toMatchObject({
      kind: 'link',
      fundingTransactionIds: [lid(4)],
      incomplete: false,
    });
    // Each chain in height order, interleaved by time; the bridged inflow after its outflow.
    const order = [...result.transactions.keys()];
    expect(order).toEqual([id(1), id(2), id(3), id(4), lid(1), lid(2), lid(3), lid(4), id(5)]);
  });

  it('ignores a link whose outflow names the wrong chain', () => {
    // The link says the output is on Liquid, but out(id(3)) is a Bitcoin payment.
    const workspace = pegOut(pegScenario(), 304, lid(1), [out(id(3))]);
    workspace.annotations.bridges![0].inflowChain = 'liquid';
    const result = computeProvenance(workspace);
    expect(result.bridges.get(lid(1))).toMatchObject({ kind: 'link', incomplete: true });
    expect(result.outputs.get(out(lid(1)))!.sourceIds).toContain(MISSING_SOURCE_ID);
  });

  it('resolves a cycle across the chains as missing data', () => {
    // B6 pays the peg-in that L5 claims; L6 pegs that value out again and is linked as the
    // source of B6 itself: impossible, and resolved as missing data instead of looping.
    const B6 = tx(6, [outside(6, 1)], [output(0, 6, 0.9)], 110);
    const B7 = tx(7, [spend(id(6))], [output(0, 72, 0.8)], 111);
    const L5 = ltx(5, [pegin(id(7))], [lbtc(0, script(4), 79_990_000), fee(1, 10_000)], 2040);
    const L6 = ltx(
      6,
      [lspend(lid(5))],
      [
        { n: 0, kind: 'explicit', scriptPubKey: PEG_OUT_SCRIPT, asset: LBTC, amount: 79_980_000 },
        fee(1, 10_000),
      ],
      2050,
    );
    let workspace = workspaceWith([B6, B7], [L5, L6]);
    workspace = pegIn(workspace, 305, lid(5), [out(id(7))]);
    workspace = pegOut(workspace, 306, id(6), [out(lid(6))]);
    const result = computeProvenance(workspace);
    expect(result.transactions.size).toBe(4);
    expect(result.incomplete).toBe(true);
    for (const outputId of [out(id(6)), out(lid(5))])
      expect(result.outputs.get(outputId)!.sourceIds).toContain(MISSING_SOURCE_ID);
  });
});

describe('Liquid swaps', () => {
  /** L5 swaps 0.2 of L1's 0.4999 L-BTC for EURx and keeps the rest as change. */
  const L5 = ltx(
    5,
    [lspend(lid(1)), partner(1)],
    [
      eurx(0, script(4), 5_000_000_000),
      lbtc(1, script(5), 29_990_000),
      blinded(2),
      blinded(3),
      fee(4, 300),
    ],
    2040,
  );

  it('treats a swap of part of the L-BTC into EURx as an outflow reaching the swap', () => {
    const result = computeProvenance(pegged([L5]));
    const swap = result.transactions.get(lid(5))!;
    expect(swap).toMatchObject({
      kind: 'outflow',
      chain: 'liquid',
      swap: {
        direction: 'from-bitcoin',
        sent: { amount: 20_000_000, asset: { ticker: 'L-BTC' } },
        received: { amount: 5_000_000_000, asset: { ticker: 'EURx' } },
      },
    });
    expect(swap.externalOutputs.map((entry) => [entry.outputId, entry.swappedTo])).toEqual([
      [out(lid(5), 2), 'EURx'],
      [out(lid(5), 3), 'EURx'],
    ]);
    expect(swap.externalOutputs.every((entry) => entry.valueUnknown)).toBe(true);
    // The swap partner's inputs are not outside coins in the wallet's L-BTC.
    const change = result.outputs.get(out(lid(5), 1))!;
    expect(change.status).toBe('kyc');
    expect(names(result, change.sourceIds)).toEqual(['Coinbase']);
    // EURx carries no BTC provenance.
    expect(result.outputs.has(out(lid(5), 0))).toBe(false);
    expect(result.worklists.outflows.map((row) => row.transactionId)).not.toContain(lid(5));
    expect(result.sources.get(`party:${COINBASE}`)).toMatchObject({
      swappedToAssets: ['EURx'],
      reachedRecipientIds: [],
      unassignedOutflowCount: 0,
    });
    expect(result.sources.get(`party:${PARENTS}`)!.swappedToAssets).toBeUndefined();
  });

  it('treats L-BTC received for EURx as a fresh inflow without inherited sources', () => {
    const L6 = ltx(
      6,
      [lspend(lid(5)), partner(2)],
      [lbtc(0, script(6), 10_000_000), blinded(1)],
      2050,
    );
    const workspace = pegged([L5, L6]);
    let result = computeProvenance(workspace);
    const inflow = result.transactions.get(lid(6))!;
    expect(inflow).toMatchObject({ kind: 'inflow', swap: { direction: 'to-bitcoin' } });
    const coin = result.outputs.get(out(lid(6)))!;
    expect(coin.sourceIds).toEqual([`unlabeled:${lid(6)}:0`]);
    expect(coin.status).toBe('unknown');
    expect(result.worklists.inflows.find((row) => row.transactionId === lid(6))).toMatchObject({
      chain: 'liquid',
      missingSender: true,
      missingClassification: true,
      subjects: [expect.objectContaining({ walletId: LQ.id, direction: 'received' })],
    });

    party(workspace, SIDESWAP, 'SideSwap');
    relate(workspace, received(SIDESWAP, LQ.id, lid(6), [out(lid(6))]));
    tag(workspace, 'noKYC', [`party:${SIDESWAP}`]);
    result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(lid(6)))!.sourceIds)).toEqual(['SideSwap']);
    expect(result.outputs.get(out(lid(6)))!.status).toBe('nokyc');
    expect(result.worklists.inflows.map((row) => row.transactionId)).not.toContain(lid(6));
  });

  it('leaves a stablecoin payment out and keeps its L-BTC fee change internal', () => {
    // EURx paid to someone, the fee paid from L-BTC change: no bitcoin left the wallets.
    const L7 = ltx(
      7,
      [lspend(lid(5), 0), lspend(lid(5), 1)],
      [blinded(0), lbtc(1, script(7), 29_980_000), fee(2, 10_000)],
      2060,
    );
    const result = computeProvenance(pegged([L5, L7]));
    expect(result.transactions.get(lid(7))).toMatchObject({
      kind: 'internal',
      externalOutputs: [],
    });
    expect(result.transactions.get(lid(7))!.ownInputIds).toEqual([out(lid(5), 1)]);
    expect(result.worklists.outflows.map((row) => row.transactionId)).not.toContain(lid(7));
  });
});

describe('Liquid payments', () => {
  it('asks who received a confidential payment and derives its amount from the wallet side', () => {
    const L8 = ltx(
      8,
      [lspend(lid(1))],
      [blinded(0), lbtc(1, script(8), 29_980_000), fee(2, 10_000)],
      2070,
    );
    const workspace = pegged([L8]);
    let result = computeProvenance(workspace);
    expect(result.transactions.get(lid(8))!.externalOutputs).toEqual([
      expect.objectContaining({ outputId: out(lid(8)), valueSats: 20_000_000, payable: true }),
    ]);
    expect(result.worklists.outflows.find((row) => row.transactionId === lid(8))).toMatchObject({
      chain: 'liquid',
      outputIds: [out(lid(8))],
      valueSats: 20_000_000,
    });

    party(workspace, SHOP, 'Shop');
    relate(workspace, sent(SHOP, LQ.id, lid(8), [out(lid(1))]));
    result = computeProvenance(workspace);
    expect(result.sources.get(`party:${COINBASE}`)!.reachedRecipientIds).toEqual([SHOP]);
    expect(result.worklists.outflows.map((row) => row.transactionId)).not.toContain(lid(8));
  });

  it('pools a Liquid deposit into an own account for later withdrawals on Bitcoin', () => {
    const L8 = ltx(8, [lspend(lid(1))], [blinded(0), fee(1, 10_000)], 2070);
    // Withdrawals from Kraken on Bitcoin: B8 before the deposit by block time, B9 after.
    const B8 = tx(8, [outside(8, 0.2)], [output(0, 7, 0.1)], 120);
    const B9 = tx(9, [outside(9, 0.2)], [output(0, 8, 0.1)], 240);
    const workspace = pegged([L8], [B8, B9]);
    party(workspace, KRAKEN, 'Kraken account', 'own-account');
    relate(workspace, sent(KRAKEN, LQ.id, lid(8), [out(lid(1))]));
    relate(workspace, received(KRAKEN, HOT.id, id(8), [out(id(8))]));
    relate(workspace, received(KRAKEN, HOT.id, id(9), [out(id(9))]));
    const result = computeProvenance(workspace);
    expect(result.transactions.get(lid(8))!.externalOutputs[0]).toMatchObject({
      bridged: 'own-account',
      valueSats: 49_980_000,
    });
    expect(result.bridges.get(id(8))!.emptyPoolIds).toEqual([KRAKEN]);
    expect(names(result, result.outputs.get(out(id(8)))!.sourceIds)).toEqual(['Kraken account']);
    expect(result.bridges.get(id(9))!.fundingTransactionIds).toEqual([lid(8)]);
    expect(names(result, result.outputs.get(out(id(9)))!.sourceIds)).toEqual([
      'Coinbase',
      'Kraken account',
    ]);
    expect(result.outputs.get(out(id(9)))!.status).toBe('kyc');
    expect(result.deposits.get(KRAKEN)!.sourceIds).toEqual([`party:${COINBASE}`]);
  });

  it('marks the spend of a coin the wallet could not unblind as missing data', () => {
    const L9 = ltx(9, [partner(3)], [blinded(0, script(9))], 2080);
    const L10 = ltx(10, [lspend(lid(9))], [lbtc(0, script(10), 1_000), fee(1, 100)], 2090);
    const result = computeProvenance(workspaceWith([], [L9, L10]));
    // The unopened output is no L-BTC coin of the result.
    expect(result.outputs.has(out(lid(9)))).toBe(false);
    expect(result.transactions.has(lid(9))).toBe(false);
    const coin = result.outputs.get(out(lid(10)))!;
    expect(coin.incomplete).toBe(true);
    expect(coin.sourceIds).toEqual([MISSING_SOURCE_ID]);
  });

  it('counts an input from an unloaded transaction as unknown while a scan is incomplete', () => {
    const L11 = ltx(11, [partner(4)], [lbtc(0, script(11), 5_000)], 2100);
    const complete = computeProvenance(workspaceWith([], [L11]));
    expect(complete.transactions.get(lid(11))).toMatchObject({
      unknownInputCount: 0,
      incomplete: false,
    });
    const partial = computeProvenance(workspaceWith([], [L11], [{ ...LQ, scanComplete: false }]));
    expect(partial.transactions.get(lid(11))).toMatchObject({
      unknownInputCount: 1,
      incomplete: true,
    });
  });
});

describe('missing Liquid data', () => {
  it('counts an input as unknown when a wallet history names its unloaded transaction', () => {
    // The scan is complete, but the parent the wallet's history lists was not loaded: it
    // may have been the wallet's own coin, so it is no outside input.
    const L12 = ltx(12, [lspend(lid(30))], [lbtc(0, script(11), 5_000)], 2100);
    const workspace = workspaceWith([], [L12]);
    const scripthash = LQ.addresses[11].scripthash;
    const entry = (txid: string, minutes: number) => ({
      tx_hash: txid,
      height: LIQUID_HEIGHT + minutes,
    });
    workspace.chainData.liquid!.histories = {
      [scripthash]: { history: [entry(lid(30), 2000), entry(lid(12), 2100)], truncated: false },
    };
    let result = computeProvenance(workspace);
    expect(result.transactions.get(lid(12))).toMatchObject({
      unknownInputCount: 1,
      incomplete: true,
    });
    expect(result.outputs.get(out(lid(12)))!.incomplete).toBe(true);

    // A parent that no wallet history lists spent someone else's coin.
    workspace.chainData.liquid!.histories = {
      [scripthash]: { history: [entry(lid(12), 2100)], truncated: false },
    };
    result = computeProvenance(workspace);
    expect(result.transactions.get(lid(12))).toMatchObject({
      unknownInputCount: 0,
      incomplete: false,
    });
  });

  it('marks confidential payments of unknown amount as unknown, not as zero', () => {
    // Two confidential outside outputs share the 0.2 L-BTC the wallet sent: neither amount
    // is known.
    const L8 = ltx(
      8,
      [lspend(lid(1))],
      [blinded(0), blinded(1), lbtc(2, script(8), 29_980_000), fee(3, 10_000)],
      2070,
    );
    // A Bitcoin inflow half an hour later, which the payment may have been swapped into.
    const B15 = tx(15, [outside(15, 0.2)], [output(0, 6, 0.1999)], 210);
    // Only L1's peg-in is linked: B4's peg-in payment stays a Bitcoin outflow to label.
    const workspace = pegIn(pegScenario([L8], [B15]), 301, lid(1), [out(id(3))]);
    const result = computeProvenance(workspace);
    expect(result.transactions.get(lid(8))!.externalOutputs).toEqual([
      expect.objectContaining({ outputId: out(lid(8), 0), valueSats: 0, valueUnknown: true }),
      expect.objectContaining({ outputId: out(lid(8), 1), valueSats: 0, valueUnknown: true }),
    ]);
    expect(result.worklists.outflows.find((row) => row.transactionId === lid(8))).toMatchObject({
      outputIds: [out(lid(8), 0), out(lid(8), 1)],
      valueSats: 0,
      valueUnknown: true,
    });
    // A payment of known amount carries no marker.
    expect(
      result.worklists.outflows.find((row) => row.transactionId === id(4))!.valueUnknown,
    ).toBeUndefined();

    const candidates = rankLinkCandidates(
      result,
      workspace.chainData.transactions,
      id(15),
      new Set(),
      workspace.chainData.liquid!.transactions,
    ).filter((candidate) => candidate.chain === 'liquid');
    expect(candidates).toEqual([
      expect.objectContaining({ outputId: out(lid(8), 0), match: 'near', valueUnknown: true }),
      expect.objectContaining({ outputId: out(lid(8), 1), match: 'near', valueUnknown: true }),
    ]);
    expect(candidates.every((candidate) => candidate.feePercent === undefined)).toBe(true);
  });
});

describe('own-account pools across the chains', () => {
  /** L8 deposits L1's 0.4999 L-BTC (Coinbase, KYC) into the Kraken account; B8 and B9 are
   * withdrawals from it on Bitcoin, before and after the deposit by block time. */
  function poolScenario(
    deposit: Partial<LiquidTransaction> = {},
    withdrawal: Partial<Transaction> = {},
  ) {
    const L8 = { ...ltx(8, [lspend(lid(1))], [blinded(0), fee(1, 10_000)], 2070), ...deposit };
    const B8 = tx(8, [outside(8, 0.2)], [output(0, 7, 0.1)], 120);
    const B9 = { ...tx(9, [outside(9, 0.2)], [output(0, 8, 0.1)], 240), ...withdrawal };
    const workspace = pegged([L8], [B8, B9]);
    party(workspace, KRAKEN, 'Kraken account', 'own-account');
    relate(workspace, sent(KRAKEN, LQ.id, lid(8), [out(lid(1))]));
    relate(workspace, received(KRAKEN, HOT.id, id(8), [out(id(8))]));
    relate(workspace, received(KRAKEN, HOT.id, id(9), [out(id(9))]));
    return computeProvenance(workspace);
  }

  it('inherits nothing it cannot order and marks the withdrawal incomplete', () => {
    // The Liquid deposit's block time is unknown: B9 might have come before it.
    const unknownDeposit = poolScenario({
      status: { kind: 'confirmed', blockHeight: LIQUID_HEIGHT + 2070 },
    });
    for (const withdrawal of [id(8), id(9)]) {
      expect(unknownDeposit.bridges.get(withdrawal)).toMatchObject({
        fundingTransactionIds: [],
        incomplete: true,
        emptyPoolIds: [],
      });
      const coin = unknownDeposit.outputs.get(out(withdrawal))!;
      expect(coin.incomplete).toBe(true);
      expect(coin.sourceIds).toContain(MISSING_SOURCE_ID);
      expect(names(unknownDeposit, coin.sourceIds)).not.toContain('Coinbase');
      expect(coin.status).not.toBe('kyc');
    }

    // The Bitcoin withdrawal's block time is unknown.
    const unknownWithdrawal = poolScenario({}, { status: { kind: 'confirmed', blockHeight: 240 } });
    expect(unknownWithdrawal.bridges.get(id(9))).toMatchObject({
      fundingTransactionIds: [],
      incomplete: true,
    });
    expect(unknownWithdrawal.outputs.get(out(id(9)))!.sourceIds).toContain(MISSING_SOURCE_ID);
    // B8's time is known and earlier than the deposit's: still an empty pool.
    expect(unknownWithdrawal.bridges.get(id(8))).toMatchObject({
      emptyPoolIds: [KRAKEN],
      incomplete: false,
    });

    // An unconfirmed withdrawal comes after every confirmed deposit.
    const pending = poolScenario({}, { status: { kind: 'mempool' } });
    expect(pending.bridges.get(id(9))).toMatchObject({
      fundingTransactionIds: [lid(8)],
      incomplete: false,
    });
    expect(pending.outputs.get(out(id(9)))!.status).toBe('kyc');
  });

  it('does not let an unconfirmed withdrawal inherit a confirmed deposit of unknown time', () => {
    const result = poolScenario(
      { status: { kind: 'confirmed', blockHeight: LIQUID_HEIGHT + 2070 } },
      { status: { kind: 'mempool' } },
    );
    expect(result.bridges.get(id(9))).toMatchObject({
      fundingTransactionIds: [],
      incomplete: true,
    });
    const coin = result.outputs.get(out(id(9)))!;
    expect(coin.incomplete).toBe(true);
    expect(coin.sourceIds).toContain(MISSING_SOURCE_ID);
    expect(names(result, coin.sourceIds)).not.toContain('Coinbase');
  });

  it('counts a deposit of the same block time, unless it carries the withdrawal on', () => {
    const SAME = 2400; // Liquid minutes; Bitcoin height 240 has the same block time.
    // D2 deposits B3's change (Coinbase) into Kraken at that time.
    const D2 = tx(12, [spend(id(3), 1)], [output(0, 73, 0.4998)], 240);
    // W is a Liquid withdrawal from Kraken; P pegs its L-BTC out, it comes back as B13 on
    // Bitcoin, and D deposits that into Kraken again, all at the same block time.
    const W = ltx(20, [partner(20)], [lbtc(0, script(6), 30_000_000)], SAME);
    const P = ltx(
      21,
      [lspend(lid(20))],
      [
        { n: 0, kind: 'explicit', scriptPubKey: PEG_OUT_SCRIPT, asset: LBTC, amount: 29_990_000 },
        fee(1, 10_000),
      ],
      SAME,
    );
    const B13 = tx(13, [outside(13, 0.3)], [output(0, 5, 0.2999)], 240);
    const D = tx(14, [spend(id(13))], [output(0, 74, 0.2998)], 240);
    const workspace = pegOut(pegScenario([W, P], [D2, B13, D]), 310, id(13), [out(lid(21))]);
    party(workspace, KRAKEN, 'Kraken account', 'own-account');
    relate(workspace, sent(KRAKEN, HOT.id, id(12), [out(id(3), 1)]));
    relate(workspace, sent(KRAKEN, HOT.id, id(14), [out(id(13))]));
    relate(workspace, received(KRAKEN, LQ.id, lid(20), [out(lid(20))]));
    const result = computeProvenance(workspace);
    expect(result.bridges.get(lid(20))).toMatchObject({
      fundingTransactionIds: [id(12)],
      incomplete: false,
    });
    const coin = result.outputs.get(out(lid(20)))!;
    expect(coin.sourceIds).not.toContain(MISSING_SOURCE_ID);
    expect(names(result, coin.sourceIds)).toEqual(['Coinbase', 'Kraken account']);
    // The value went round once and came back: no missing data anywhere on the way.
    for (const outputId of [out(id(13)), out(lid(20))])
      expect(result.outputs.get(outputId)!.incomplete).toBe(false);
  });
});

describe('workspaces without Liquid links', () => {
  /** The canonical text of a value, maps and sets in order, undefined kept. */
  const canonical = (value: unknown) =>
    JSON.stringify(value, (_key, entry: unknown) =>
      entry === undefined ? '\u0000undefined' : entry instanceof Map ? [...entry] : entry,
    );
  const bitcoinOnly = (result: ProvenanceResult) => ({
    outputs: [...result.outputs].filter(([, entry]) => !entry.chain),
    transactions: [...result.transactions].filter(([, entry]) => !entry.chain),
    inflows: result.worklists.inflows.filter((row) => !row.chain),
    outflows: result.worklists.outflows.filter((row) => !row.chain),
    events: result.contaminationEvents.filter((event) => !event.transactionId.startsWith('e')),
    disclosures: result.disclosureEvents,
    bridges: result.bridges,
    coins: result.coins.filter((coin) => !coin.chain),
    recipients: result.recipients,
    deposits: result.deposits,
  });

  it('derives Bitcoin exactly as without Liquid data when nothing links the chains', () => {
    const bitcoin = pegScenario();
    delete bitcoin.wallets.liquid;
    delete bitcoin.chainData.liquid;
    const withLiquid = pegScenario([
      ltx(3, [lspend(lid(1)), lspend(lid(2))], [lbtc(0, script(2), 79_970_000), fee(1, 1)], 2020),
    ]);
    const expected = computeProvenance(bitcoin);
    const actual = computeProvenance(withLiquid);
    expect(actual.transactions.size).toBeGreaterThan(expected.transactions.size);
    expect(canonical(bitcoinOnly(actual))).toBe(canonical(bitcoinOnly(expected)));
  });

  it('ignores Liquid chain data without Liquid wallets entirely', () => {
    const bitcoin = pegScenario();
    delete bitcoin.wallets.liquid;
    delete bitcoin.chainData.liquid;
    const orphan = pegScenario();
    delete orphan.wallets.liquid;
    expect(orphan.chainData.liquid).toBeDefined();
    expect(canonical(computeProvenance(orphan))).toBe(canonical(computeProvenance(bitcoin)));
  });

  it('leaves out a Liquid transaction whose ID is a loaded Bitcoin transaction', () => {
    const clash: LiquidTransaction = { ...L1, txid: id(1) };
    const workspace = workspaceWith([B1], [clash]);
    const result = computeProvenance(workspace);
    expect([...result.transactions.keys()]).toEqual([id(1)]);
    expect(result.outputs.get(out(id(1)))!.chain).toBeUndefined();
  });
});

describe('Liquid performance', () => {
  it('derives 4,000 Bitcoin and 1,000 Liquid transactions with pegs, swaps and pools within the interactive budget', () => {
    const workspace = provenancePerformanceWorkspace(4000);
    const wallet = liquidWallet(uuid(3), 200);
    workspace.wallets.liquid = [wallet];
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const own = () => wallet.addresses[Math.floor(random() * 200)].scriptPubKey;
    const transactions: Record<string, LiquidTransaction> = {};
    const unspent: { txid: string; vout: number; amount: number }[] = [];
    const definitions = workspace.counterparties!.definitions;
    for (const definition of definitions.slice(0, 3)) definition.rampKind = 'own-account';
    const links = workspace.counterparties!.links;
    const bridges: NonNullable<Workspace['annotations']['bridges']> = [];
    const kyc: string[] = [];
    for (let k = 1; k <= 1000; k++) {
      const txid = lid(k);
      const minutes = 1_000 + k * 30;
      const status = {
        kind: 'confirmed' as const,
        blockHeight: LIQUID_HEIGHT + minutes,
        blocktime: 1_600_000_000 + minutes * 60,
      };
      if (k <= 300 || unspent.length < 3) {
        const amount = 1_000_000 + Math.floor(random() * 50_000_000);
        transactions[txid] = {
          txid,
          vin: [k % 3 === 0 ? pegin(id(200_000 + k)) : partner(10_000 + k)],
          vout: [lbtc(0, own(), amount), fee(1, 100)],
          status,
        };
        unspent.push({ txid, vout: 0, amount });
        if (k % 4 === 0) links.push(received(definitions[k % 50].id, wallet.id, txid, [out(txid)]));
        if (k % 5 === 0) kyc.push(`tx:${txid}`);
        continue;
      }
      const inputs = unspent.splice(
        Math.floor(random() * (unspent.length - 3)),
        1 + Math.floor(random() * 3),
      );
      const total = inputs.reduce((sum, input) => sum + input.amount, 0);
      const change = Math.floor(total * 0.6);
      const vout: LiquidTxOutput[] = [lbtc(0, own(), change)];
      const vin: LiquidTransaction['vin'] = inputs.map((input) => lspend(input.txid, input.vout));
      if (k % 10 === 0) {
        // A swap of the rest into EURx.
        vin.push(partner(20_000 + k));
        vout.push(eurx(1, own(), 1_000_000), blinded(2), fee(3, total - change));
      } else if (random() < 0.5) {
        vout.push(blinded(1), fee(2, 100));
        const paid = out(txid, 1);
        if (k % 7 === 0)
          links.push(
            sent(
              definitions[k % 3].id,
              wallet.id,
              txid,
              inputs.map((input) => out(input.txid, input.vout)),
            ),
          );
        else if (k % 9 === 0 && bridges.length < 50)
          // Pegged out, coming back as a later Bitcoin inflow of the fixture.
          bridges.push({
            id: uuid(40_000 + k),
            kind: 'link',
            outflowOutputIds: [paid],
            inflowTransactionIds: [id(1000 - bridges.length * 3)],
            provider: 'peg',
            outflowChain: 'liquid',
          });
      } else vout.push(fee(1, total - change));
      transactions[txid] = { txid, vin, vout, status };
      unspent.push({ txid, vout: 0, amount: change });
    }
    workspace.chainData.liquid = { network: 'liquid', transactions };
    workspace.annotations.bridges = [...(workspace.annotations.bridges ?? []), ...bridges];
    tag(workspace, 'KYC', kyc);

    computeProvenance(workspace); // warm up the JIT
    const started = performance.now();
    const result = computeProvenance(workspace);
    const elapsed = performance.now() - started;
    console.info(
      `computeProvenance: 4000 Bitcoin and 1000 Liquid transactions in ${elapsed.toFixed(0)} ms`,
    );
    const liquid = [...result.transactions.values()].filter((entry) => entry.chain);
    expect(liquid.length).toBe(1000);
    expect(liquid.some((entry) => entry.swap?.direction === 'from-bitcoin')).toBe(true);
    expect([...result.bridges.values()].some((bridge) => bridge.kind === 'link')).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });
});
