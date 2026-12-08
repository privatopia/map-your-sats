import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { exportTestWorkspace } from '../../../scripts/generate-test-workspace';
import { detectTransactionCoinJoin } from '../../../src/Core/ChainData/coinJoin';
import { counterpartyClass } from '../../../src/Core/Workspace/Counterparties/rampProfiles';
import { createWorkspacePersistence } from '../../../src/Core/Workspace/Persistence';
import {
  findPossibleOwnWallets,
  type PossibleOwnWalletResult,
} from '../../../src/Core/Workspace/Provenance/possibleOwnWallets';
import {
  computeProvenance,
  type ProvenanceResult,
} from '../../../src/Core/Workspace/Provenance/provenance';
import { createLndWallets, readLndAccounts } from '../../../src/Core/Workspace/Wallets/lndAccounts';
import { deriveWalletAddresses } from '../../../src/Core/Workspace/Wallets/walletDerivation';
import type { Workspace } from '../../../src/Core/Workspace/workspace';
import {
  transactionFiat,
  transactionFiatRecords,
} from '../../../src/Core/Workspace/Trades/transactionTrade';
import { buildTradeLedger, type TradeLedger } from '../../../src/Core/Workspace/Trades/ledger';
import { filterLedger, ledgerKpis } from '../../../src/Core/Workspace/Trades/ledgerQuery';
import { venueAccountSummaries } from '../../../src/Core/Workspace/Trades/venueAccounts';
import { blackBoxes, blackBoxLanes } from '../../../src/Core/Workspace/Trades/blackBoxes';
import { blackBoxKindColors } from '../../../src/App/Controls/Display/blackBoxKind';
import { suggestTradeMatches } from '../../../src/Core/Workspace/Trades/tradeMatching';
import { computeLedgerLots } from '../../../src/Core/Workspace/Trades/ledgerLots';
import { ALL_POOL } from '../../../src/Core/Workspace/Trades/pooledFifo';
import { linkTradeToTransaction, unlinkTrade } from '../../../src/Core/Workspace/Trades/tradeEdits';
import {
  buildTestWorkspace,
  buildUmbrelLndAccounts,
  TEST_PARTIES,
  TEST_WORKSPACE_PASSWORD,
  UMBREL_LND_GROUP,
  type TestPartyKey,
  type TestWorkspaceStory,
} from '../../fixtures/test-workspace';

const party = (key: TestPartyKey) => `party:${TEST_PARTIES[key].id}`;
const recipientNames = (result: ProvenanceResult, key: TestPartyKey) =>
  (result.sources.get(party(key))?.reachedRecipientIds ?? [])
    .map((id) => result.recipients.get(id)?.name)
    .sort();

describe('generated test workspace', () => {
  let story: TestWorkspaceStory;
  let imported: Workspace;
  let result: ProvenanceResult;
  let suggestions: PossibleOwnWalletResult;

  beforeAll(async () => {
    story = buildTestWorkspace();
    const file = await exportTestWorkspace();
    imported = await createWorkspacePersistence().readFile(
      new Blob([file]),
      TEST_WORKSPACE_PASSWORD,
    );
    result = computeProvenance(imported);
    suggestions = findPossibleOwnWallets(imported);
  });

  const status = (outputId: string) => result.outputs.get(outputId)?.status;
  /** Status of every wallet output of a transaction. */
  const statuses = (txid: string) => result.transactions.get(txid)!.ownOutputIds.map(status);
  const sourceNames = (outputId: string) =>
    result.outputs.get(outputId)!.sourceIds.map((id) => result.sources.get(id)?.name);
  const bridgeEvents = () => result.contaminationEvents.filter((event) => event.bridge);

  it('opens through workspace import as the same deterministic testnet4 document', () => {
    expect(imported).toEqual(story.workspace);
    expect(buildTestWorkspace().workspace).toEqual(story.workspace);
    expect(imported.network).toBe('testnet4');
    expect(imported.wallets.definitions).toHaveLength(9);
    expect(new Set(imported.wallets.definitions.map((wallet) => wallet.scriptType))).toEqual(
      new Set(['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh']),
    );
    for (const wallet of imported.wallets.definitions) expect(wallet.key).toMatch(/^[tuv]pub/);
    expect(JSON.stringify(imported)).not.toMatch(/[xyztuv]prv/);
    const count = Object.keys(imported.chainData.transactions).length;
    expect(count).toBeGreaterThanOrEqual(40);
    expect(count).toBeLessThanOrEqual(150);
    expect(result.incomplete).toBe(false);
  });

  it('keeps the KYC-only and noKYC-only chains clean over several hops', () => {
    expect(story.kycChain.length).toBeGreaterThanOrEqual(4);
    for (const id of story.kycChain) {
      const coin = result.outputs.get(id)!;
      expect(coin.status).toBe('kyc');
      expect(
        coin.sourceIds.every((source) => [party('kraken'), party('bitpanda')].includes(source)),
      ).toBe(true);
    }
    expect(story.noKycChain.length).toBeGreaterThanOrEqual(4);
    for (const id of story.noKycChain) {
      const coin = result.outputs.get(id)!;
      expect(coin.status).toBe('nokyc');
      expect(coin.sourceIds.every((source) => [party('joe'), party('bisq')].includes(source))).toBe(
        true,
      );
    }
    for (const txid of story.internal) expect(result.transactions.get(txid)?.kind).toBe('internal');
  });

  it('records exactly the intended contamination events', () => {
    const onChain = result.contaminationEvents.filter((event) => !event.bridge);
    expect(onChain).toHaveLength(1);
    expect(onChain[0]).toMatchObject({
      transactionId: story.contamination,
      kycSourceIds: [party('coinbase')],
      noKycSourceIds: [party('joe')],
    });
    // The other merges happen inside the Kraken and Phoenix pools and the SideSwap link.
    const { krakenAccount, phoenix, sideSwap } = story.scenarios;
    expect(bridgeEvents().map((event) => event.transactionId)).toEqual(
      expect.arrayContaining([
        krakenAccount.withdrawals.after,
        phoenix.withdrawal,
        sideSwap.inflows[0],
      ]),
    );
    expect(bridgeEvents()).toHaveLength(3);
    // Mixed coins: the Laptop change, the Phoenix withdrawal, both SideSwap payouts and the
    // taproot change of the channel funded by the mixed Kraken withdrawal.
    expect(result.coins.filter((coin) => coin.status === 'mixed')).toHaveLength(5);
  });

  it('reaches the expected recipients from each source', () => {
    expect(recipientNames(result, 'kraken')).toEqual([]);
    expect(recipientNames(result, 'bitpanda')).toEqual(['Lightning channels']);
    expect(recipientNames(result, 'coinbase')).toEqual(['Hardware shop']);
    expect(recipientNames(result, 'joe')).toEqual([
      'Hardware shop',
      'Lightning channels',
      'P2P sale on Bisq',
      'P2P sale to Anna',
    ]);
    expect(recipientNames(result, 'bisq')).toEqual(['P2P sale on Bisq', 'P2P sale to Anna']);
    expect(recipientNames(result, 'parents')).toEqual(['Friend loan']);
    expect(recipientNames(result, 'krakenAccount')).toEqual(['Lightning channels']);
  });

  it('lists deposits into the Kraken account and Phoenix apart from reached recipients', () => {
    const depositNames = (key: TestPartyKey) =>
      (result.sources.get(party(key))?.depositedOwnAccountIds ?? [])
        .map((id) => result.deposits.get(id)?.name)
        .sort();
    expect(depositNames('bitpanda')).toEqual(['Kraken account']);
    // The later Phoenix withdrawal tops up Wallet of Satoshi, so its sources reach it too.
    expect(depositNames('joe')).toEqual(['Kraken account', 'Phoenix', 'Wallet of Satoshi']);
    expect(depositNames('krakenAccount')).toEqual(['Phoenix', 'Wallet of Satoshi']);
    expect(depositNames('phoenix')).toEqual(['Wallet of Satoshi']);
  });

  it('leaves the unlabeled flows, the early Phoenix withdrawal and the suggestions in the worklists', () => {
    const { phoenix, ownWallets, whirlpool } = story.scenarios;
    const inflows = result.worklists.inflows;
    expect(inflows.find((row) => row.transactionId === story.unlabeledInflow)).toMatchObject({
      missingSender: true,
      missingClassification: true,
    });
    // Each path a suggestion explains ends in an inflow nobody labelled yet.
    expect(inflows.map((row) => row.transactionId).sort()).toEqual(
      [
        story.unlabeledInflow,
        phoenix.earlyWithdrawal,
        ownWallets.sweep.transactions[1],
        ownWallets.mixed.transactions[1],
        ownWallets.round.transactions[1],
      ].sort(),
    );
    const outflows = result.worklists.outflows;
    expect(outflows.find((row) => row.transactionId === story.unlabeledOutflow)).toMatchObject({
      collaborative: false,
      outputIds: [expect.stringContaining(story.unlabeledOutflow)],
    });
    // The CoinJoins' other participants' outputs are listed as collaborative outflows; each
    // suggestion starts with a payment nobody labelled.
    expect(outflows.map((row) => row.transactionId).sort()).toEqual(
      [
        story.unlabeledOutflow,
        story.coinJoin,
        whirlpool.transaction,
        ownWallets.sweep.transactions[0],
        ownWallets.mixed.transactions[0],
        ownWallets.round.transactions[0],
      ].sort(),
    );
    for (const txid of [story.coinJoin, whirlpool.transaction])
      expect(outflows.find((row) => row.transactionId === txid)?.collaborative).toBe(true);
  });

  it('recognises the CoinJoin and carries its outside inputs to the Post-mix coin', () => {
    expect(result.transactions.get(story.coinJoin)).toMatchObject({
      kind: 'mixed',
      likelyCoinJoin: true,
      // Five equal outputs, five change outputs and five input addresses fit JoinMarket.
      coinJoinKind: 'joinmarket',
    });
    expect(result.outputs.get(story.postMixCoin)?.status).toBe('nokyc+unknown');
  });

  it('names the Whirlpool mix and keeps its Post-mix output noKYC with unknown peers', () => {
    const { whirlpool } = story.scenarios;
    const transaction = imported.chainData.transactions[whirlpool.transaction];
    expect(detectTransactionCoinJoin(transaction, imported.network)).toBe('whirlpool');
    expect(result.transactions.get(whirlpool.transaction)).toMatchObject({
      kind: 'mixed',
      likelyCoinJoin: true,
      coinJoinKind: 'whirlpool',
    });
    const coin = result.outputs.get(whirlpool.postMixCoin)!;
    expect(coin.walletIds).toEqual([story.wallets.postmix.id]);
    expect(coin.status).toBe('nokyc+unknown');
    // Paths through possible own wallets stop at CoinJoins.
    for (const cluster of suggestions.clusters)
      expect(cluster.transactionIds).not.toContain(whirlpool.transaction);
  });

  it('keeps the recorded EUR values, with premiums on cash purchases and sales', () => {
    const expected = Object.fromEntries(
      [...story.inflows, ...story.outflows]
        .filter((flow) => flow.eur !== undefined)
        .map((flow) => [
          `tx:${flow.txid}`,
          {
            currency: 'EUR',
            amount: flow.eur,
            ...(flow.premiumPercent === undefined ? {} : { premiumPercent: flow.premiumPercent }),
            ...flow.details,
          },
        ]),
    );
    expect(transactionFiatRecords(imported)).toEqual(expected);
    const premiums = story.inflows.filter((flow) => flow.premiumPercent !== undefined);
    expect(premiums.map((flow) => flow.sender).sort()).toEqual([
      'bisq',
      'bisq',
      'joe',
      'joe',
      'joe',
    ]);
    expect(story.outflows.filter((flow) => flow.premiumPercent !== undefined)).toHaveLength(3);
  });

  it('describes the ramps with kinds, classes and trade details', () => {
    const definitions = new Map(
      imported.counterparties!.definitions.map((definition) => [definition.id, definition]),
    );
    const kind = (key: TestPartyKey) => definitions.get(TEST_PARTIES[key].id)?.rampKind;
    expect(['kraken', 'bitpanda', 'coinbase'].map((key) => kind(key as TestPartyKey))).toEqual([
      'exchange',
      'exchange',
      'exchange',
    ]);
    expect(kind('joe')).toBe('p2p-cash');
    expect(definitions.get(TEST_PARTIES.bisq.id)).toMatchObject({
      rampKind: 'p2p-online',
      platform: 'Bisq',
    });
    expect(kind('parents')).toBe('gift');
    expect(kind('krakenAccount')).toBe('own-account');
    expect(kind('phoenix')).toBe('own-account');
    // Each kind applied its usual class; a gift and Phoenix have none.
    const classOf = (key: TestPartyKey) => counterpartyClass(imported, TEST_PARTIES[key].id);
    expect(classOf('kraken')).toBe('kyc');
    expect(classOf('joe')).toBe('noKyc');
    expect(classOf('bisq')).toBe('noKyc');
    expect(classOf('parents')).toBeUndefined();
    expect(classOf('krakenAccount')).toBe('kyc');
    expect(classOf('phoenix')).toBeUndefined();

    const { ramps } = story.scenarios;
    const fiat = (txid: string) => transactionFiat(imported, txid);
    expect(fiat(ramps.exchangeBuy)).toMatchObject({
      feeAmount: 44.85,
      feeCurrency: 'EUR',
      method: 'sepa',
      externalRef: expect.any(String),
      evidence: [
        {
          name: expect.stringContaining('TEST-DATA'),
          sha256: bytesToHex(
            sha256(new TextEncoder().encode('made-up test data: Bitpanda statement, not a file')),
          ),
        },
      ],
    });
    expect(fiat(ramps.cashMeetup)).toMatchObject({
      method: 'cash',
      premiumPercent: 6,
      tradeDate: expect.any(String),
    });
    expect(fiat(ramps.sale)).toMatchObject({
      premiumPercent: 3,
      feeAmount: 0.00012,
      feeCurrency: 'BTC',
    });
    expect(result.transactions.get(ramps.sale)?.recipientIds).toEqual([TEST_PARTIES.bisqBuyer.id]);
  });

  it('pools the Kraken account: a disclosure, then one mixed withdrawal', () => {
    const { krakenAccount } = story.scenarios;
    expect(result.disclosureEvents).toEqual([
      expect.objectContaining({
        transactionId: krakenAccount.noKycDeposit,
        counterpartyIds: [TEST_PARTIES.krakenAccount.id],
        noKycSourceIds: [party('joe')],
      }),
    ]);
    const { before, between, after } = krakenAccount.withdrawals;
    // The venue's own KYC tag classifies every withdrawal; only the last one also carries the
    // noKYC deposit.
    expect(statuses(before)).toEqual(['kyc']);
    expect(statuses(between)).toEqual(['kyc']);
    expect(statuses(after)).toEqual(['mixed']);
    expect(result.bridges.get(before)).toMatchObject({
      kind: 'own-account',
      fundingTransactionIds: [],
    });
    expect(result.bridges.get(between)?.fundingTransactionIds).toEqual([krakenAccount.kycDeposit]);
    expect(result.bridges.get(after)?.fundingTransactionIds).toEqual([
      krakenAccount.kycDeposit,
      krakenAccount.noKycDeposit,
    ]);
    expect(sourceNames(krakenAccount.afterCoin).sort()).toEqual([
      'Bitpanda',
      'Joe (P2P)',
      'Kraken account',
    ]);
    expect(result.contaminationEvents.find((event) => event.transactionId === after)).toMatchObject(
      {
        kycSourceIds: [party('bitpanda')],
        noKycSourceIds: [party('joe')],
        bridge: { kind: 'own-account', counterpartyIds: [TEST_PARTIES.krakenAccount.id] },
      },
    );
  });

  it('keeps the early Phoenix withdrawal unknown and mixes the later one', () => {
    const { phoenix } = story.scenarios;
    expect(statuses(phoenix.earlyWithdrawal)).toEqual(['unknown']);
    expect(
      result.worklists.inflows.find((row) => row.transactionId === phoenix.earlyWithdrawal),
    ).toMatchObject({ missingSender: false, missingClassification: true });
    expect(statuses(phoenix.withdrawal)).toEqual(['mixed']);
    expect(result.bridges.get(phoenix.withdrawal)?.fundingTransactionIds).toEqual([
      phoenix.kycDeposit,
      phoenix.noKycDeposit,
    ]);
    expect(
      result.contaminationEvents.find((event) => event.transactionId === phoenix.withdrawal),
    ).toMatchObject({
      kycSourceIds: [party('krakenAccount')],
      noKycSourceIds: [party('joe')],
      bridge: { kind: 'own-account', counterpartyIds: [TEST_PARTIES.phoenix.id] },
    });
    // An untagged own wallet adds no class of its own and discloses nothing.
    expect(result.disclosureEvents.map((event) => event.transactionId)).not.toContain(
      phoenix.noKycDeposit,
    );
  });

  it('keeps the two Boltz swaps apart', () => {
    const [first, second] = story.scenarios.boltz;
    const links = imported.annotations.bridges!.filter((bridge) => bridge.provider === 'boltz');
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.outflowOutputIds)).toEqual(
      expect.arrayContaining([[first.outputId], [second.outputId]]),
    );
    expect(statuses(first.inflow)).toEqual(['kyc']);
    expect(statuses(second.inflow)).toEqual(['nokyc']);
    expect(result.bridges.get(first.inflow)).toMatchObject({
      kind: 'link',
      provider: 'boltz',
      fundingOutputIds: [first.outputId],
    });
    expect(result.bridges.get(second.inflow)?.fundingOutputIds).toEqual([second.outputId]);
    expect(result.bridges.get(first.inflow)?.bridgeId).not.toBe(
      result.bridges.get(second.inflow)?.bridgeId,
    );
    const events = result.contaminationEvents.map((event) => event.transactionId);
    expect(events).not.toContain(first.inflow);
    expect(events).not.toContain(second.inflow);
    for (const { inflow } of [first, second])
      expect(result.worklists.inflows.map((row) => row.transactionId)).not.toContain(inflow);
  });

  it('merges KYC and noKYC once in the SideSwap N:M link', () => {
    const { sideSwap } = story.scenarios;
    const links = imported.annotations.bridges!.filter((bridge) => bridge.provider === 'sideswap');
    expect(links).toHaveLength(1);
    expect(links[0].outflowOutputIds).toEqual([...sideSwap.outputIds].sort());
    expect(links[0].inflowTransactionIds).toEqual([...sideSwap.inflows].sort());
    for (const txid of sideSwap.inflows) expect(statuses(txid)).toEqual(['mixed']);
    const merges = bridgeEvents().filter((event) => event.bridge?.kind === 'link');
    expect(merges).toEqual([
      expect.objectContaining({
        transactionId: sideSwap.inflows[0],
        kycSourceIds: [party('bitpanda')],
        noKycSourceIds: [party('joe')],
        bridge: expect.objectContaining({ bridgeId: links[0].id }),
      }),
    ]);
  });

  it('ranks the possible own wallets and leaves the confirmed one out', () => {
    const { sweep, round, mixed, confirmed } = story.scenarios.ownWallets;
    expect(suggestions.clusters.map((cluster) => cluster.addresses)).toEqual([
      [sweep.address],
      [round.address],
      [mixed.address],
    ]);
    const [sweepCluster, roundCluster, mixedCluster] = suggestions.clusters;
    expect(sweepCluster.score).toBeGreaterThan(0.9);
    expect(sweepCluster.factors.map((factor) => factor.id)).toEqual(
      expect.arrayContaining(['traced-inputs', 'forwarded', 'fast']),
    );
    expect(roundCluster.factors.map((factor) => factor.id)).toContain('round-amount');
    // Forwarded in full but round, slow and of another address type: a moderate suggestion.
    expect(roundCluster.score).toBeGreaterThan(0.4);
    expect(roundCluster.score).toBeLessThan(0.7);
    expect(mixedCluster).toMatchObject({ mixed: true });
    expect(mixedCluster.factors.map((factor) => factor.id)).toContain('outside-input');
    expect(mixedCluster.score).toBeLessThan(0.15);
    expect(suggestions.byTransaction.get(sweep.transactions[0])).toBe(sweepCluster);
    for (const cluster of suggestions.clusters)
      expect(cluster.addresses.some((address) => confirmed.addresses.includes(address))).toBe(
        false,
      );
  });

  it('propagates labels through the confirmed old phone wallet', () => {
    const { confirmed } = story.scenarios.ownWallets;
    expect(imported.annotations.ownWallets).toEqual([
      expect.objectContaining({
        status: 'confirmed',
        name: confirmed.name,
        addresses: [...confirmed.addresses].sort(),
      }),
    ]);
    for (const txid of confirmed.transactions)
      expect(result.transactions.get(txid)?.kind).toBe('internal');
    const arrival = result.outputs.get(confirmed.arrival)!;
    expect(arrival.walletIds).toEqual([story.wallets.parents.id]);
    expect(arrival).toMatchObject({ status: 'kyc', sourceIds: [party('coinbase')] });
    const listed = [...result.worklists.inflows, ...result.worklists.outflows].map(
      (row) => row.transactionId,
    );
    for (const txid of confirmed.transactions) expect(listed).not.toContain(txid);
  });

  it('derives the hybrid Umbrel account and finds receives past the gap limit', () => {
    const { umbrel } = story.scenarios;
    const nested = story.wallets.umbrelNested;
    expect(nested).toMatchObject({
      name: `${UMBREL_LND_GROUP} · nested`,
      scriptType: 'p2sh-p2wpkh',
      changeScriptType: 'p2wpkh',
      scanFloor: { receive: 126, change: 101 },
    });
    // Nested SegWit receive, native SegWit change from the same m/49' key.
    const [receive] = deriveWalletAddresses(
      nested,
      imported.network,
      0,
      umbrel.farReceive.index,
      1,
    );
    expect(receive.address).toBe(umbrel.farReceive.address);
    expect(receive.address).toMatch(/^2/);
    const [change] = deriveWalletAddresses(nested, imported.network, 1, 0, 1);
    expect(change.address).toBe(umbrel.nestedChange.address);
    expect(change.address).toMatch(/^tb1q/);
    const [nestedChange] = deriveWalletAddresses(
      { key: nested.key, scriptType: 'p2sh-p2wpkh' },
      imported.network,
      1,
      0,
      1,
    );
    expect(nestedChange.address).not.toBe(change.address);
    // Index 23 lies beyond a gap of 20 after index 0, inside the scan floor.
    const used = nested.addresses.filter((address) => address.branch === 0 && address.history);
    expect(used.map((address) => address.index)).toEqual([0, umbrel.farReceive.index]);
    expect(nested.addresses.filter((address) => address.branch === 0)).toHaveLength(126);
    expect(result.transactions.get(umbrel.farReceive.transaction)?.outputWalletIds).toEqual([
      nested.id,
    ]);
    // The taproot account only ever receives change.
    const taproot = story.wallets.umbrelTaproot;
    const taprootUsed = taproot.addresses.filter((address) => address.history);
    expect(taprootUsed.map((address) => [address.branch, address.address])).toEqual([
      [1, umbrel.taprootChange.address],
    ]);
    expect(umbrel.taprootChange.address).toMatch(/^tb1p/);
    expect(result.transactions.get(umbrel.taprootChange.transaction)?.outputWalletIds).toEqual([
      taproot.id,
    ]);
  });

  it('ships an lncli account list that imports as the same Umbrel wallets', () => {
    const json = buildUmbrelLndAccounts();
    expect(json).not.toMatch(/[xyztuv]prv/);
    const plans = readLndAccounts(json, imported.network);
    expect(plans.map((plan) => plan.kind)).toEqual(['wallet', 'wallet', 'wallet', 'channel-keys']);
    const wallets = plans.flatMap((plan) => (plan.kind === 'wallet' ? [plan] : []));
    const created = createLndWallets(wallets, UMBREL_LND_GROUP, '#000000');
    const shape = ({
      name,
      key,
      scriptType,
      changeScriptType,
      scanFloor,
    }: Workspace['wallets']['definitions'][number]) => ({
      name,
      key,
      scriptType,
      changeScriptType,
      scanFloor,
    });
    expect(created.map(shape)).toEqual(
      [story.wallets.umbrelNested, story.wallets.umbrelSegwit, story.wallets.umbrelTaproot].map(
        shape,
      ),
    );
    expect(
      imported.wallets.definitions.filter((wallet) => wallet.name.startsWith(UMBREL_LND_GROUP)),
    ).toHaveLength(3);
  });

  describe('buys and sells', () => {
    let ledger: TradeLedger;
    beforeAll(() => {
      ledger = buildTradeLedger(imported, result);
    });
    const row = (id: string) => ledger.rows.find((entry) => entry.id === id)!;
    const txRow = (txid: string) => ledger.rows.find((entry) => entry.trade.txid === txid)!;

    it('shows every recorded purchase and sale as a trade linked to its transaction', () => {
      const recorded = [...story.inflows, ...story.outflows].filter(
        (flow) => flow.eur !== undefined,
      );
      for (const flow of recorded) {
        const entry = txRow(flow.txid);
        expect(entry.link).toBe('transaction');
        expect(entry.fiatAmount).toBe(flow.eur);
        expect(entry.kind).toBe(story.outflows.includes(flow as never) ? 'sell' : 'buy');
        expect(entry.issues).toEqual([]);
      }
      const { trades } = story.scenarios;
      expect(txRow(trades.cashBuy)).toMatchObject({
        rampKind: 'p2p-cash',
        kycGroup: 'nokyc',
        counterpartyId: TEST_PARTIES.joe.id,
        paymentAccountId: trades.paymentAccounts.cash,
      });
      expect(txRow(trades.bisqBuy)).toMatchObject({
        rampKind: 'p2p-online',
        platform: 'Bisq',
        paymentAccountId: trades.paymentAccounts.n26,
      });
      expect(txRow(trades.bitpandaBuy)).toMatchObject({ kycGroup: 'kyc', feeFiat: 44.85 });
      expect(txRow(trades.sale)).toMatchObject({
        kind: 'sell',
        premiumPercent: 3,
        feeSats: 12_000,
      });
    });

    it('marks only the unlinked cash meetup as needing information', () => {
      const { unlinked } = story.scenarios.trades;
      expect(ledger.missing.map((entry) => entry.id)).toEqual([unlinked]);
      expect(row(unlinked)).toMatchObject({ link: 'missing', issues: ['link', 'sats'] });
      expect(filterLedger(ledger.rows, { needsInformation: true })).toEqual([row(unlinked)]);
    });

    it('accumulates the Kraken account from buys and deposits, less withdrawals and fees', () => {
      const { trades, krakenAccount } = story.scenarios;
      const [summary] = venueAccountSummaries(imported, ledger.rows, result);
      const bought = trades.krakenBuys.reduce((sum, id) => sum + row(id).sats!, 0);
      expect(summary.account.id).toBe(trades.krakenAccountId);
      expect(summary.boughtSats).toBe(bought);
      expect(summary.depositedSats).toBe(1_500_000 + 800_000);
      // The early withdrawal has no trade and counts from the chain; the two linked ones count
      // once each, with their withdrawal fees.
      expect(summary.withdrawnSats).toBe(300_000 + 401_000 + 1_201_000);
      expect(
        summary.movements.filter((entry) => entry.txid === krakenAccount.withdrawals.between),
      ).toHaveLength(1);
      expect(summary.balanceSats).toBe(bought + 2_300_000 - 1_902_000);
      expect(summary.overdrawn).toBe(false);
      // A KYC venue that also received noKYC cash coins carries both classes.
      expect(summary.status).toBe('mixed');
    });

    it('links withdrawals through the account pool and suggests the inflow before linking', () => {
      const { trades, krakenAccount } = story.scenarios;
      const [first, second] = trades.krakenWithdrawals;
      expect(txRow(first.txid)).toMatchObject({
        kind: 'withdrawal',
        accountId: trades.krakenAccountId,
      });
      // The linked withdrawal's inflow is sent by the account, so the pool carries provenance.
      expect(result.transactions.get(second.txid)?.assignedSenderIds).toContain(
        TEST_PARTIES.krakenAccount.id,
      );
      expect(txRow(second.txid).kycStatus).toBe('mixed');
      // Unlinked again, the withdrawal asks for nothing, the inflow is suggested by amount and
      // time, and confirming restores the same trade.
      const unlinked = unlinkTrade(imported, first.tradeId);
      const unlinkedResult = computeProvenance(unlinked);
      const unlinkedLedger = buildTradeLedger(unlinked, unlinkedResult);
      const unlinkedRow = unlinkedLedger.rows.find((entry) => entry.id === first.tradeId)!;
      expect(unlinkedRow.issues).toEqual([]);
      const matches = suggestTradeMatches(unlinked, unlinkedResult, unlinkedRow);
      expect(matches[0]).toMatchObject({
        txid: krakenAccount.withdrawals.between,
        reasons: ['amount', 'time'],
      });
      const relinked = linkTradeToTransaction(unlinked, first.tradeId, matches[0].txid);
      expect(relinked.trades).toEqual(imported.trades);
    });

    it('sums the KPIs and splits purchases by KYC class', () => {
      const kpis = ledgerKpis(ledger.rows);
      const buys = ledger.rows.filter((entry) => entry.kind === 'buy');
      expect(kpis.boughtSats).toBe(buys.reduce((sum, entry) => sum + (entry.sats ?? 0), 0));
      expect(kpis.soldSats).toBe(600_000 + 500_000 + 400_000);
      expect(kpis.received).toBeCloseTo(655 + 488.5 + 387.3, 2);
      expect(kpis.boughtByClass.kyc + kpis.boughtByClass.nokyc).toBe(kpis.boughtSats);
      expect(kpis.boughtByClass.nokyc).toBeGreaterThan(0);
      expect(kpis.unknownAmountRows).toBe(1);
      expect(kpis.premiumPaid).toBeGreaterThan(0);
      // Only the Bisq sale is a P2P platform sale with a premium.
      expect(kpis.premiumEarned).toBeCloseTo(387.3 - 387.3 / 1.03, 2);
    });

    it('computes FIFO lots over one pool for the wallets and the Kraken account', () => {
      const accounts = venueAccountSummaries(imported, ledger.rows, result);
      const lots = computeLedgerLots(imported, ledger.rows, accounts, result, 'fifo');
      // Only imported trades count for tax. The P2P sale was entered as trade details on its
      // transaction and the cash meetup by hand, so both stay out of the pool, listed as notes.
      const saleId = txRow(story.scenarios.trades.sale).id;
      expect(lots.disposals.some((entry) => entry.eventId.startsWith(saleId))).toBe(false);
      const byHand = lots.notes
        .filter((note) => note.kind === 'entered-by-hand')
        .map((note) => note.id);
      expect(byHand).toEqual(expect.arrayContaining([saleId, story.scenarios.trades.unlinked]));
      // Nothing that was left out disappears without a note or a review entry.
      expect(lots.skipped).toEqual([]);
      // One pool for all bitcoin: on-chain activity without a trade never changes it.
      expect(lots.unrecorded.size).toBe(0);
      expect(lots.open.length).toBeGreaterThan(0);
      expect(lots.open.every((lot) => lot.pool === ALL_POOL)).toBe(true);
    });
  });
  describe('black boxes', () => {
    const boxes = () => {
      const ledger = buildTradeLedger(imported, result);
      return blackBoxes(imported, ledger.rows, result);
    };
    const box = (key: TestPartyKey) =>
      boxes().find((entry) => entry.counterpartyId === TEST_PARTIES[key].id)!;

    it('lists every own account with its kind', () => {
      expect(boxes().map((entry) => [entry.name, entry.kind, entry.kindChosen])).toEqual([
        ['Aqua', 'liquid', true],
        ['Kraken account', 'exchange', false],
        ['Phoenix', 'lightning', true],
        ['Wallet of Satoshi', 'lightning', true],
      ]);
    });

    it('explains Phoenix with two recorded balances: received, then spent over Lightning', () => {
      const { phoenix } = story.scenarios;
      const lightning = box('phoenix');
      expect(lightning.checks.map((check) => check.check)).toEqual(phoenix.checks);
      expect(
        lightning.checks.map((check) => [
          check.derivedSats,
          check.receivedInsideSats,
          check.spentInsideSats,
          check.overdrawnAfter,
        ]),
      ).toEqual([
        [0, 200_000, 0, false],
        [200_000, 0, 180_000, false],
      ]);
      expect(lightning.movements.map((entry) => [entry.kind, entry.txid])).toEqual([
        ['received-inside', undefined],
        ['withdrawal', phoenix.earlyWithdrawal],
        ['deposit', phoenix.kycDeposit],
        ['deposit', phoenix.noKycDeposit],
        ['withdrawal', phoenix.withdrawal],
        ['spent-inside', undefined],
      ]);
      // The early withdrawal is covered by the recorded balance, so nothing is incomplete.
      expect(lightning).toMatchObject({
        inSats: 450_000,
        outSats: 450_000,
        netSats: 0,
        balanceSats: 20_000,
        status: 'mixed',
        incomplete: false,
      });
    });

    it('counts the SideSwap link through Aqua as two swaps in and two out', () => {
      const { sideSwap } = story.scenarios;
      const liquid = box('aqua');
      expect(liquid.movements.map((entry) => [entry.kind, entry.provider, entry.txid])).toEqual([
        ['deposit', 'sideswap', sideSwap.outputIds[0].slice(4, 68)],
        ['deposit', 'sideswap', sideSwap.outputIds[1].slice(4, 68)],
        ['withdrawal', 'sideswap', sideSwap.inflows[0]],
        ['withdrawal', 'sideswap', sideSwap.inflows[1]],
      ]);
      expect(liquid).toMatchObject({
        depositedSats: 800_000,
        withdrawnSats: 795_500,
        balanceSats: 4_500,
        status: 'mixed',
      });
      // Provenance still follows the link, not a pool.
      expect(result.bridges.get(sideSwap.inflows[0])?.kind).toBe('link');
    });

    it('keeps Wallet of Satoshi at its only deposit and agrees with the venue summary', () => {
      expect(box('walletOfSatoshi')).toMatchObject({
        depositedSats: 100_000,
        withdrawnSats: 0,
        balanceSats: 100_000,
        status: 'mixed',
        incomplete: false,
      });
      expect(box('walletOfSatoshi').movements).toMatchObject([
        { kind: 'deposit', txid: story.scenarios.walletOfSatoshi.deposit },
      ]);
      const [summary] = venueAccountSummaries(
        imported,
        buildTradeLedger(imported, result).rows,
        result,
      );
      expect(box('krakenAccount')).toEqual(summary);
    });

    it('hands the Flow graph one lane per box', () => {
      const lanes = blackBoxLanes(boxes(), blackBoxKindColors('light'));
      expect(lanes.map((lane) => lane.label)).toEqual([
        'Aqua',
        'Kraken account',
        'Phoenix',
        'Wallet of Satoshi',
      ]);
      const phoenix = lanes[2];
      expect(phoenix.events.map((event) => event.direction)).toEqual([
        'inside',
        'out',
        'in',
        'in',
        'out',
        'inside',
      ]);
      expect(phoenix.events.at(-1)?.balanceSats).toBe(20_000);
      expect(phoenix.summary).toMatch(/^Phoenix, lightning wallet: /);
    });
  });
});
