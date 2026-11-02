import { beforeAll, describe, expect, it } from 'vitest';
import { exportTestWorkspace } from '../../../scripts/generate-test-workspace';
import { createWorkspacePersistence } from '../../../src/Core/Workspace/Persistence';
import {
  computeProvenance,
  type ProvenanceResult,
} from '../../../src/Core/Workspace/Provenance/provenance';
import type { Workspace } from '../../../src/Core/Workspace/workspace';
import {
  buildTestWorkspace,
  TEST_PARTIES,
  TEST_WORKSPACE_PASSWORD,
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

  beforeAll(async () => {
    story = buildTestWorkspace();
    const file = await exportTestWorkspace();
    imported = await createWorkspacePersistence().readFile(
      new Blob([file]),
      TEST_WORKSPACE_PASSWORD,
    );
    result = computeProvenance(imported);
  });

  it('opens through workspace import as the same deterministic testnet4 document', () => {
    expect(imported).toEqual(story.workspace);
    expect(buildTestWorkspace().workspace).toEqual(story.workspace);
    expect(imported.network).toBe('testnet4');
    expect(imported.wallets.definitions).toHaveLength(6);
    expect(new Set(imported.wallets.definitions.map((wallet) => wallet.scriptType))).toEqual(
      new Set(['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh']),
    );
    for (const wallet of imported.wallets.definitions) expect(wallet.key).toMatch(/^[tuv]pub/);
    expect(JSON.stringify(imported)).not.toMatch(/[xyztuv]prv/);
    const count = Object.keys(imported.chainData.transactions).length;
    expect(count).toBeGreaterThanOrEqual(40);
    expect(count).toBeLessThanOrEqual(80);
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

  it('records exactly the intended contamination event', () => {
    expect(result.contaminationEvents).toHaveLength(1);
    expect(result.contaminationEvents[0]).toMatchObject({
      transactionId: story.contamination,
      kycSourceIds: [party('coinbase')],
      noKycSourceIds: [party('joe')],
    });
    expect(result.coins.filter((coin) => coin.status === 'mixed')).toHaveLength(1);
  });

  it('reaches the expected recipients from each source', () => {
    expect(recipientNames(result, 'kraken')).toEqual([]);
    expect(recipientNames(result, 'bitpanda')).toEqual([]);
    expect(recipientNames(result, 'coinbase')).toEqual(['Hardware shop']);
    expect(recipientNames(result, 'joe')).toEqual(['Hardware shop', 'P2P sale to Anna']);
    expect(recipientNames(result, 'bisq')).toEqual(['P2P sale to Anna']);
    expect(recipientNames(result, 'parents')).toEqual(['Friend loan']);
  });

  it('leaves the unlabeled inflow and outflow in the worklists', () => {
    expect(result.worklists.inflows).toEqual([
      expect.objectContaining({
        transactionId: story.unlabeledInflow,
        missingSender: true,
        missingClassification: true,
      }),
    ]);
    const outflows = result.worklists.outflows;
    expect(outflows.find((row) => row.transactionId === story.unlabeledOutflow)).toMatchObject({
      collaborative: false,
      outputIds: [expect.stringContaining(story.unlabeledOutflow)],
    });
    // The CoinJoin's other participants' outputs are listed as a collaborative outflow.
    expect(outflows.map((row) => row.transactionId).sort()).toEqual(
      [story.unlabeledOutflow, story.coinJoin].sort(),
    );
    expect(outflows.find((row) => row.transactionId === story.coinJoin)?.collaborative).toBe(true);
  });

  it('recognises the CoinJoin and carries its outside inputs to the Post-mix coin', () => {
    expect(result.transactions.get(story.coinJoin)).toMatchObject({
      kind: 'mixed',
      likelyCoinJoin: true,
    });
    expect(result.outputs.get(story.postMixCoin)?.status).toBe('nokyc+unknown');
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
          },
        ]),
    );
    expect(imported.annotations.fiat).toEqual(expected);
    const premiums = story.inflows.filter((flow) => flow.premiumPercent !== undefined);
    expect(premiums.map((flow) => flow.sender).sort()).toEqual(['bisq', 'bisq', 'joe', 'joe']);
    expect(story.outflows.filter((flow) => flow.premiumPercent !== undefined)).toHaveLength(2);
  });
});
