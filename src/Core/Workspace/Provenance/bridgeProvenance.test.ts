import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import { linkInflowToOutflows } from '../Annotations/bridges';
import { decideOwnWallet } from '../Annotations/ownWallets';
import { saveCounterparty, setCounterpartySelection } from '../Counterparties/counterparties';
import { setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import type { Wallet } from '../Wallets/wallets';
import { removeWorkspaceEntity } from '../entityRemoval';
import { validateWorkspace, type Workspace } from '../workspace';
import { rankLinkCandidates } from './bridgeCandidates';
import { findPossibleOwnWallets } from './possibleOwnWallets';
import { computeProvenance, MISSING_SOURCE_ID } from './provenance';
import { exportInheritedLabels } from './provenanceLabels';
import { setProvenanceClass } from './provenanceTags';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 11;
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
const spend = (n: number, vout = 0): TxInput => ({ txid: id(n), vout });
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height, blocktime: 1_700_000_000 + height * 600 },
});
const out = (n: number, vout = 0) => outpointReference(id(n), vout);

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

const HOT = wallet(1, 'Hot', [1, 2, 3, 4, 5, 6, 7, 8]);
const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };
const PARENTS = uuid(201);
const COINBASE = uuid(202);
const KRAKEN = uuid(203);
const PHOENIX = uuid(204);
const SHOP = uuid(205);
/** Outside addresses: Kraken deposit, Phoenix, swap lockups. */
const KRAKEN_DEPOSIT = 60;
const PHOENIX_NODE = 61;
const LOCKUP_A = 62;
const LOCKUP_B = 63;

function base(transactions: Transaction[]): Workspace {
  const workspace = createWorkspace('Bridges', 'mainnet');
  workspace.wallets.definitions = [HOT];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((t) => [t.txid, t]));
  return workspace;
}

function sender(workspace: Workspace, party: string, name: string, txid: string) {
  const subject = walletTransactionCounterpartySubject(workspace, HOT, txid, 'received');
  const known = workspace.counterparties?.definitions.some((item) => item.id === party);
  return known
    ? setCounterpartySelection(workspace, party, subject!, 'all')
    : saveCounterparty(workspace, { id: party, name }, subject);
}

function recipient(workspace: Workspace, party: string, name: string, txid: string) {
  const subject = walletTransactionCounterpartySubject(workspace, HOT, txid, 'sent')!;
  const known = workspace.counterparties?.definitions.some((item) => item.id === party);
  const saved = known ? workspace : saveCounterparty(workspace, { id: party, name });
  return setCounterpartySelection(saved, party, subject, 'all');
}

const classify = (workspace: Workspace, ids: string[], kind: 'kyc' | 'noKyc') =>
  setProvenanceClass(workspace, ids, kind, COLORS);

/** Parents (noKYC) and Coinbase (KYC) pay the hot wallet; both coins go to Kraken at
 * different heights; Kraken pays back three times around them. */
function krakenScenario() {
  let workspace = base([
    tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100), // Parents -> Hot
    tx(2, [outside(2, 2.1)], [output(0, 2, 2)], 101), // Coinbase -> Hot
    tx(3, [outside(3, 0.6)], [output(0, 3, 0.5)], 102), // Kraken withdrawal, before deposits
    tx(4, [spend(1)], [output(0, KRAKEN_DEPOSIT, 0.99)], 103), // noKYC deposit
    tx(5, [outside(5, 0.5)], [output(0, 4, 0.4)], 104), // Kraken withdrawal
    tx(6, [spend(2)], [output(0, KRAKEN_DEPOSIT, 1.99)], 105), // KYC deposit
    tx(7, [outside(7, 1.5)], [output(0, 5, 1.4)], 106), // Kraken withdrawal
  ]);
  workspace = sender(workspace, PARENTS, 'Parents', id(1));
  workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
  workspace = sender(workspace, COINBASE, 'Coinbase', id(2));
  workspace = classify(workspace, [`party:${COINBASE}`], 'kyc');
  workspace = recipient(workspace, KRAKEN, 'Kraken account', id(4));
  workspace = recipient(workspace, KRAKEN, 'Kraken account', id(6));
  workspace = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
  workspace = classify(workspace, [`party:${KRAKEN}`], 'kyc');
  for (const n of [3, 5, 7]) workspace = sender(workspace, KRAKEN, 'Kraken account', id(n));
  return workspace;
}

const names = (result: ReturnType<typeof computeProvenance>, ids: readonly string[]) =>
  ids.map((sourceId) => result.sources.get(sourceId)?.name);

describe('own-account pools', () => {
  it('inherits every deposit made up to the withdrawal height, in time order', () => {
    const result = computeProvenance(krakenScenario());
    expect(names(result, result.outputs.get(out(3))!.sourceIds)).toEqual(['Kraken account']);
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
    expect(names(result, result.outputs.get(out(5))!.sourceIds).sort()).toEqual([
      'Kraken account',
      'Parents',
    ]);
    expect(names(result, result.outputs.get(out(7))!.sourceIds).sort()).toEqual([
      'Coinbase',
      'Kraken account',
      'Parents',
    ]);
    expect(result.bridges.get(id(5))).toMatchObject({
      kind: 'own-account',
      counterpartyIds: [KRAKEN],
      fundingTransactionIds: [id(4)],
      incomplete: false,
    });
    expect(result.bridges.get(id(7))!.fundingTransactionIds).toEqual([id(4), id(6)]);
  });

  it('keeps a withdrawal from a KYC venue KYC, adding the pooled sources on top', () => {
    const result = computeProvenance(krakenScenario());
    // Only noKYC coins were deposited, yet the venue knows the withdrawal address.
    const withdrawal = result.outputs.get(out(5))!;
    expect(withdrawal.kyc).toBe(true);
    expect(withdrawal.noKyc).toBe(true);
    expect(withdrawal.status).toBe('mixed');
  });

  it('reports noKYC coins disclosed to a KYC venue, not KYC deposits', () => {
    const result = computeProvenance(krakenScenario());
    expect(result.disclosureEvents).toHaveLength(1);
    expect(result.disclosureEvents[0]).toMatchObject({
      transactionId: id(4),
      counterpartyIds: [KRAKEN],
      outputIds: [out(4)],
    });
    expect(names(result, result.disclosureEvents[0].noKycSourceIds)).toEqual(['Parents']);
  });

  it('lists deposits into an own account apart from the recipients a source reached', () => {
    let workspace = krakenScenario();
    workspace.chainData.transactions[id(8)] = tx(8, [spend(5)], [output(0, 70, 0.39)], 107);
    workspace = recipient(workspace, SHOP, 'Shop', id(8));
    const result = computeProvenance(workspace);
    expect(result.sources.get(`party:${PARENTS}`)).toMatchObject({
      reachedRecipientIds: [SHOP],
      depositedOwnAccountIds: [KRAKEN],
    });
    expect(result.sources.get(`party:${COINBASE}`)).toMatchObject({
      reachedRecipientIds: [],
      depositedOwnAccountIds: [KRAKEN],
    });
    expect([...result.recipients.keys()]).toEqual([SHOP]);
    expect(names(result, result.deposits.get(KRAKEN)!.sourceIds).sort()).toEqual([
      'Coinbase',
      'Parents',
    ]);
    // The deposit still discloses the noKYC coins to the KYC venue.
    expect(result.disclosureEvents.map((event) => event.transactionId)).toEqual([id(4)]);
  });

  it('treats deposits as internal-like and pooled withdrawals as explained', () => {
    const result = computeProvenance(krakenScenario());
    expect(result.worklists.outflows).toEqual([]);
    expect(result.transactions.get(id(4))!.externalOutputs.map((output) => output.bridged)).toEqual(
      ['own-account'],
    );
    expect(result.worklists.inflows.map((row) => row.transactionId)).toEqual([]);
  });

  it('pools an unclassified own wallet transparently and reports a merge once', () => {
    let workspace = base([
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
      tx(2, [outside(2, 1.1)], [output(0, 2, 1)], 101),
      tx(3, [outside(3, 0.6)], [output(0, 3, 0.5)], 102), // Phoenix pays before any deposit
      tx(4, [spend(1)], [output(0, PHOENIX_NODE, 0.99)], 103),
      tx(5, [outside(5, 0.5)], [output(0, 4, 0.4)], 104),
      tx(6, [spend(2)], [output(0, PHOENIX_NODE, 0.99)], 105),
      tx(7, [outside(7, 0.5)], [output(0, 5, 0.4)], 106),
      tx(8, [outside(8, 0.5)], [output(0, 6, 0.4)], 107),
    ]);
    workspace = sender(workspace, PARENTS, 'Parents', id(1));
    workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
    workspace = sender(workspace, COINBASE, 'Coinbase', id(2));
    workspace = classify(workspace, [`tx:${id(2)}`], 'kyc');
    workspace = recipient(workspace, PHOENIX, 'Phoenix', id(4));
    workspace = recipient(workspace, PHOENIX, 'Phoenix', id(6));
    workspace = setCounterpartyRamp(workspace, PHOENIX, { rampKind: 'own-account' }, COLORS);
    for (const n of [3, 5, 7, 8]) workspace = sender(workspace, PHOENIX, 'Phoenix', id(n));
    const result = computeProvenance(workspace);

    // Nothing pooled and no class on the wallet: unknown, and still asks for a class.
    expect(result.outputs.get(out(3))!.status).toBe('unknown');
    expect(result.worklists.inflows.map((row) => row.transactionId)).toEqual([id(3)]);
    expect(result.bridges.get(id(3))!.emptyPoolIds).toEqual([PHOENIX]);
    expect(result.bridges.get(id(5))!.emptyPoolIds).toEqual([]);
    // The own wallet itself adds no unknown part.
    expect(result.outputs.get(out(5))!.status).toBe('nokyc');
    expect(result.outputs.get(out(7))!.status).toBe('mixed');
    expect(result.outputs.get(out(8))!.status).toBe('mixed');
    expect(result.contaminationEvents).toHaveLength(1);
    expect(result.contaminationEvents[0]).toMatchObject({
      transactionId: id(7),
      kycInputIds: [out(6)],
      noKycInputIds: [out(4)],
      bridge: { kind: 'own-account', counterpartyIds: [PHOENIX] },
    });
    expect(names(result, result.contaminationEvents[0].kycSourceIds)).toEqual(['Coinbase']);
  });

  it('includes a deposit confirmed in the same block as the withdrawal', () => {
    let workspace = base([
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
      // The withdrawal sorts before the deposit by txid within block 101.
      tx(2, [outside(2, 0.6)], [output(0, 3, 0.5)], 101),
      tx(9, [spend(1)], [output(0, KRAKEN_DEPOSIT, 0.99)], 101),
    ]);
    workspace = sender(workspace, PARENTS, 'Parents', id(1));
    workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
    workspace = recipient(workspace, KRAKEN, 'Kraken account', id(9));
    workspace = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
    workspace = sender(workspace, KRAKEN, 'Kraken account', id(2));
    const result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(2))!.sourceIds).sort()).toEqual([
      'Kraken account',
      'Parents',
    ]);
    expect(result.outputs.get(out(2))!.incomplete).toBe(false);
  });

  it('does not let a withdrawal inherit its own re-deposit in the same block', () => {
    let workspace = base([
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100), // Parents -> Hot
      tx(4, [spend(1)], [output(0, KRAKEN_DEPOSIT, 0.99)], 103), // noKYC deposit
      tx(5, [outside(5, 0.5)], [output(0, 4, 0.4)], 105), // withdrawal
      tx(6, [spend(5)], [output(0, KRAKEN_DEPOSIT, 0.39)], 105), // re-deposited, same block
      tx(7, [outside(7, 0.2)], [output(0, 5, 0.1)], 106), // later withdrawal
    ]);
    workspace = sender(workspace, PARENTS, 'Parents', id(1));
    workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
    workspace = recipient(workspace, KRAKEN, 'Kraken account', id(4));
    workspace = recipient(workspace, KRAKEN, 'Kraken account', id(6));
    workspace = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
    for (const n of [5, 7]) workspace = sender(workspace, KRAKEN, 'Kraken account', id(n));
    const result = computeProvenance(workspace);
    for (const n of [5, 7]) {
      expect(result.outputs.get(out(n))).toMatchObject({ status: 'nokyc', incomplete: false });
      expect(result.outputs.get(out(n))!.sourceIds).not.toContain(MISSING_SOURCE_ID);
    }
    expect(result.bridges.get(id(5))).toMatchObject({
      fundingTransactionIds: [id(4)],
      incomplete: false,
    });
    expect(result.bridges.get(id(7))!.fundingTransactionIds).toEqual([id(4), id(6)]);
    expect(result.incomplete).toBe(false);
  });

  it('changes nothing for a counterparty that is not an own account', () => {
    const workspace = krakenScenario();
    workspace.counterparties = {
      ...workspace.counterparties!,
      definitions: workspace.counterparties!.definitions.map(({ id: partyId }) => ({
        id: partyId,
      })),
    };
    const result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(7))!.sourceIds)).toEqual(['Kraken account']);
    expect(result.bridges.size).toBe(0);
    expect(result.transactions.get(id(4))!.externalOutputs[0].bridged).toBeUndefined();
  });
});

/** Parents (noKYC) and Coinbase (KYC) each fund a swap out; two swap-ins come back. */
function swapScenario() {
  let workspace = base([
    tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
    tx(2, [outside(2, 1.1)], [output(0, 2, 1)], 101),
    tx(3, [spend(1)], [output(0, LOCKUP_A, 0.5), output(1, 3, 0.49)], 102),
    tx(4, [spend(2)], [output(0, LOCKUP_B, 0.5), output(1, 4, 0.49)], 103),
    tx(5, [outside(5, 0.6)], [output(0, 5, 0.498)], 104),
    tx(6, [outside(6, 0.6)], [output(0, 6, 0.497)], 105),
  ]);
  workspace = sender(workspace, PARENTS, 'Parents', id(1));
  workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
  workspace = sender(workspace, COINBASE, 'Coinbase', id(2));
  workspace = classify(workspace, [`tx:${id(2)}`], 'kyc');
  return workspace;
}

describe('confirmed links', () => {
  it('gives each linked inflow exactly its own swap provenance, never a pool', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [out(3)],
      provider: 'boltz',
    });
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(302),
      inflowTransactionId: id(6),
      outflowOutputIds: [out(4)],
      provider: 'boltz',
    });
    const result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(5))!.sourceIds)).toEqual(['Parents']);
    expect(result.outputs.get(out(5))!.status).toBe('nokyc');
    expect(names(result, result.outputs.get(out(6))!.sourceIds)).toEqual(['Coinbase']);
    expect(result.outputs.get(out(6))!.status).toBe('kyc');
    expect(result.bridges.get(id(5))).toMatchObject({
      kind: 'link',
      bridgeId: uuid(301),
      provider: 'boltz',
      fundingOutputIds: [out(3)],
    });
    // Explained on both sides: no sender asked, no recipient asked.
    expect(result.worklists.inflows).toEqual([]);
    expect(result.worklists.outflows).toEqual([]);
    expect(result.contaminationEvents).toEqual([]);
  });

  it('merges every linked outflow for N:M links and reports the merge as mixing', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [out(3), out(4)],
      provider: 'sideswap',
    });
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(399),
      inflowTransactionId: id(6),
      outflowOutputIds: [out(4)],
      provider: 'sideswap',
    });
    expect(workspace.annotations.bridges).toHaveLength(1);
    const result = computeProvenance(workspace);
    for (const n of [5, 6]) {
      expect(names(result, result.outputs.get(out(n))!.sourceIds).sort()).toEqual([
        'Coinbase',
        'Parents',
      ]);
      expect(result.outputs.get(out(n))!.status).toBe('mixed');
    }
    expect(result.contaminationEvents).toHaveLength(1);
    expect(result.contaminationEvents[0]).toMatchObject({
      transactionId: id(5),
      kycInputIds: [out(4)],
      noKycInputIds: [out(3)],
      bridge: { kind: 'link', bridgeId: uuid(301) },
    });
  });

  it('derives a link to an outflow in the same block regardless of txid order', () => {
    let workspace = base([
      tx(9, [outside(9, 1.1)], [output(0, 1, 1)], 100),
      tx(8, [spend(9)], [output(0, LOCKUP_A, 0.99)], 101),
      tx(7, [outside(7, 1)], [output(0, 2, 0.98)], 101),
    ]);
    workspace = sender(workspace, PARENTS, 'Parents', id(9));
    workspace = classify(workspace, [`tx:${id(9)}`], 'noKyc');
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(7),
      outflowOutputIds: [out(8)],
      provider: 'peg',
    });
    const result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(7))!.sourceIds)).toEqual(['Parents']);
    expect(result.outputs.get(out(7))!.incomplete).toBe(false);
  });

  it('keeps a linked output that also pays an own account out of its pool', () => {
    let workspace = base([
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
      tx(4, [spend(1)], [output(0, KRAKEN_DEPOSIT, 0.99)], 103), // to Kraken, and linked
      tx(6, [outside(6, 1)], [output(0, 4, 0.98)], 105), // the linked inflow
      tx(7, [outside(7, 1)], [output(0, 5, 0.5)], 106), // a Kraken withdrawal
    ]);
    workspace = sender(workspace, PARENTS, 'Parents', id(1));
    workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
    workspace = recipient(workspace, KRAKEN, 'Kraken account', id(4));
    workspace = setCounterpartyRamp(workspace, KRAKEN, { rampKind: 'own-account' }, COLORS);
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(6),
      outflowOutputIds: [out(4)],
      provider: 'boltz',
    });
    workspace = sender(workspace, KRAKEN, 'Kraken account', id(7));
    const result = computeProvenance(workspace);
    expect(names(result, result.outputs.get(out(6))!.sourceIds)).toEqual(['Parents']);
    // The value came back through the link; the account received nothing.
    expect(result.bridges.get(id(7))).toMatchObject({
      fundingTransactionIds: [],
      emptyPoolIds: [KRAKEN],
    });
    expect(result.outputs.get(out(7))!.sourceIds).not.toContain(`party:${PARENTS}`);
  });

  it('keeps asking about a linked inflow whose link cannot be resolved', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [outpointReference(id(77), 0)],
      provider: 'other',
    });
    const result = computeProvenance(workspace);
    expect(result.worklists.inflows.find((item) => item.transactionId === id(5))).toMatchObject({
      missingClassification: true,
    });

    // A resolvable link explains the inflow.
    const resolved = linkInflowToOutflows(swapScenario(), {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [out(3)],
      provider: 'boltz',
    });
    const explained = computeProvenance(resolved).worklists.inflows;
    expect(explained.map((item) => item.transactionId)).not.toContain(id(5));
  });

  it('reports a link to an output that is not a loaded payment as missing data', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [outpointReference(id(77), 0)],
      provider: 'other',
    });
    const result = computeProvenance(workspace);
    const linked = result.outputs.get(out(5))!;
    expect(linked.sourceIds).toEqual([MISSING_SOURCE_ID]);
    expect(linked.incomplete).toBe(true);
    expect(result.bridges.get(id(5))!.incomplete).toBe(true);
  });

  it('exports bridged provenance in inherited BIP-329 labels', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [out(3)],
      provider: 'boltz',
    });
    const labels = exportInheritedLabels(computeProvenance(workspace))
      .content.split('\n')
      .map((line) => JSON.parse(line) as { ref: string; label: string });
    expect(labels.find((line) => line.ref === `${id(5)}:0`)?.label).toBe('[noKYC] Parents');
    const pooled = exportInheritedLabels(computeProvenance(krakenScenario()))
      .content.split('\n')
      .map((line) => JSON.parse(line) as { ref: string; label: string });
    expect(pooled.find((line) => line.ref === `${id(5)}:0`)?.label).toBe(
      '[MIXED] Parents, Kraken account',
    );
  });

  it('still lists the payment to a recipient of a partly linked outflow', () => {
    let workspace = swapScenario();
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(301),
      inflowTransactionId: id(5),
      outflowOutputIds: [out(3)],
      provider: 'boltz',
    });
    workspace = recipient(workspace, SHOP, 'Shop', id(4));
    const result = computeProvenance(workspace);
    expect(result.worklists.outflows).toEqual([]);
    expect(result.transactions.get(id(3))!.externalOutputs[0].bridged).toBe('link');
    expect(result.transactions.get(id(4))!.externalOutputs[0].bridged).toBeUndefined();
  });
});

/** Outside address of an old phone wallet the user never added. */
const OLD_PHONE = 70;

/** Parents (noKYC) fund Hot. One spend pays 0.5 BTC to the old phone and 0.49 BTC into a
 * swap; the old phone forwards to Hot, and two inflows come back afterwards: one about
 * 0.5% under the swap-out, one about 0.5% under the payment to the old phone. */
function phoneAndSwapScenario() {
  let workspace = base([
    tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
    tx(2, [spend(1)], [output(0, OLD_PHONE, 0.5), output(1, LOCKUP_A, 0.49)], 101),
    tx(3, [spend(2, 0)], [output(0, 2, 0.499)], 102),
    tx(4, [outside(4, 0.6)], [output(0, 3, 0.4877)], 103),
    tx(5, [outside(5, 0.6)], [output(0, 4, 0.4975)], 104),
  ]);
  workspace = sender(workspace, PARENTS, 'Parents', id(1));
  workspace = classify(workspace, [`tx:${id(1)}`], 'noKyc');
  return linkInflowToOutflows(workspace, {
    id: uuid(311),
    inflowTransactionId: id(4),
    outflowOutputIds: [out(2, 1)],
    provider: 'boltz',
  });
}

function confirmOldPhone(workspace: Workspace) {
  const [cluster] = findPossibleOwnWallets(workspace).clusters;
  expect(cluster.addresses).toEqual([addressOf(OLD_PHONE)]);
  return decideOwnWallet(workspace, {
    addresses: cluster.addresses,
    status: 'confirmed',
    name: 'Old phone',
  });
}

/** Document validation without the synthetic wallets, which have no extended key. */
const validated = (workspace: Workspace) =>
  validateWorkspace(
    structuredClone({ ...workspace, wallets: { ...workspace.wallets, definitions: [] } }),
  );

describe('bridges with confirmed own wallets', () => {
  it('carries labels through a confirmed unknown wallet and a link in the same workspace', () => {
    const before = computeProvenance(phoneAndSwapScenario());
    expect(before.worklists.outflows.map((item) => item.transactionId)).toEqual([id(2)]);
    expect(before.worklists.inflows.map((item) => item.transactionId)).toContain(id(3));

    const result = computeProvenance(confirmOldPhone(phoneAndSwapScenario()));
    // The payment to the old phone is internal: not external, no recipient asked.
    const spend = result.transactions.get(id(2))!;
    expect(spend.externalOutputs.map((output) => output.outputId)).toEqual([out(2, 1)]);
    expect(spend.externalOutputs[0].bridged).toBe('link');
    expect(spend.outputWalletIds).toEqual([`unknown:${addressOf(OLD_PHONE)}`]);
    // Hot -> old phone -> Hot keeps the Parents label.
    expect(result.transactions.get(id(3))!.kind).toBe('internal');
    expect(names(result, result.outputs.get(out(3))!.sourceIds)).toEqual(['Parents']);
    expect(result.outputs.get(out(3))!.status).toBe('nokyc');
    // The swap-in inherits the same funding through its link.
    expect(result.bridges.get(id(4))).toMatchObject({
      kind: 'link',
      fundingOutputIds: [out(2, 1)],
    });
    expect(names(result, result.outputs.get(out(4))!.sourceIds)).toEqual(['Parents']);
    expect(result.worklists.outflows).toEqual([]);
    expect(result.worklists.inflows.map((item) => item.transactionId)).toEqual([id(5)]);
  });

  it('keeps a link whose output was later confirmed as an own wallet output', () => {
    let workspace = base([
      tx(2, [outside(2, 2.1)], [output(0, 2, 2)], 101), // Coinbase -> Hot
      tx(5, [spend(2)], [output(0, LOCKUP_A, 1.99)], 104), // to an address, linked
      tx(6, [spend(5)], [output(0, LOCKUP_B, 1.98)], 105), // that address pays onwards
      tx(7, [outside(7, 1)], [output(0, 4, 0.98)], 106), // the linked inflow
    ]);
    workspace = sender(workspace, COINBASE, 'Coinbase', id(2));
    workspace = classify(workspace, [`party:${COINBASE}`], 'kyc');
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(302),
      inflowTransactionId: id(7),
      outflowOutputIds: [out(5)],
      provider: 'boltz',
    });
    expect(computeProvenance(workspace).outputs.get(out(7))!.status).toBe('kyc');
    workspace = decideOwnWallet(workspace, {
      addresses: [addressOf(LOCKUP_A)],
      status: 'confirmed',
    });
    const result = computeProvenance(workspace);
    expect(result.transactions.get(id(5))!.kind).toBe('internal');
    expect(result.outputs.get(out(7))).toMatchObject({ status: 'kyc', incomplete: false });
    expect(names(result, result.outputs.get(out(7))!.sourceIds)).toEqual(['Coinbase']);
    expect(result.bridges.get(id(7))!.incomplete).toBe(false);
  });

  it('never offers a payment into a confirmed unknown wallet as a link candidate', () => {
    const offered = (workspace: Workspace) =>
      rankLinkCandidates(computeProvenance(workspace), workspace.chainData.transactions, id(5)).map(
        (candidate) => candidate.outputId,
      );
    expect(offered(phoneAndSwapScenario())).toEqual([out(2, 0)]);
    expect(offered(confirmOldPhone(phoneAndSwapScenario()))).toEqual([]);
  });

  it('validates both annotations together and cleans up the link when its outflow is removed', () => {
    const workspace = confirmOldPhone(phoneAndSwapScenario());
    expect(validated(workspace).annotations).toMatchObject({
      ownWallets: workspace.annotations.ownWallets,
      bridges: workspace.annotations.bridges,
    });
    const next = removeWorkspaceEntity(workspace, `tx:${id(2)}`);
    expect(next.chainData.transactions[id(2)]).toBeUndefined();
    expect(next.annotations.bridges).toBeUndefined();
    // The decision names addresses, not the removed transaction.
    expect(next.annotations.ownWallets).toEqual(workspace.annotations.ownWallets);
    expect(validated(next).annotations.ownWallets).toEqual(workspace.annotations.ownWallets);
    const result = computeProvenance(next);
    expect(result.bridges.size).toBe(0);
    expect(result.worklists.inflows.map((item) => item.transactionId)).toContain(id(4));
  });
});
