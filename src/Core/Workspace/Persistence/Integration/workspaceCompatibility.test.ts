import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exportTestWorkspace } from '../../../../../scripts/generate-test-workspace';
import { liquidLightningWorkspace } from '../../../../../tests/fixtures/liquidLightningWorkspace';
import { nextFeaturesWorkspace } from '../../../../../tests/fixtures/nextFeaturesWorkspace';
import {
  buildTestWorkspace,
  TEST_WORKSPACE_PASSWORD,
} from '../../../../../tests/fixtures/test-workspace';
import { createPublicChainConsent } from '../../../ChainData/esplora/consent';
import { CURRENT_WORKSPACE_VERSION, type Workspace } from '../../workspace';
import { decryptWorkspace } from '../Codec/encryptedEnvelope';
import { createWorkspacePersistence } from '../workspacePersistence';

// A workspace saved by the version 9 release line: encrypted envelope plus the decrypted
// document it holds. Synthetic data from public key test vectors; frozen, never regenerated.
const fixture = (name: string) =>
  readFileSync(new URL(`../../../../../tests/fixtures/${name}`, import.meta.url), 'utf8');
const V9_PASSWORD = 'workspace-v9-fixture';
const V9_FILE = fixture('workspace-v9.chaingraph');
const V9_DOCUMENT = JSON.parse(fixture('workspace-v9.json')) as Record<string, unknown>;
// The same for the version 10 release line (v0.1.0): Liquid, Lightning and public chain data.
const V10_PASSWORD = 'workspace-v10-fixture';
const V10_FILE = fixture('workspace-v10.chaingraph');
const V10_DOCUMENT = JSON.parse(fixture('workspace-v10.json')) as Record<string, unknown>;

const persistence = createWorkspacePersistence();
const open = (contents: string, password: string) =>
  persistence.readFile(new Blob([contents]), password);
const saveAndOpen = async (workspace: Workspace, password: string) =>
  open((await persistence.exportFile(workspace, password)).contents, password);

/** Every top-level field equal, reported by name, apart from the schema version. */
function expectSameContent(actual: object, expected: object) {
  const { version: _actual, ...actualFields } = actual as Record<string, unknown>;
  const { version: _expected, ...expectedFields } = expected as Record<string, unknown>;
  expect(Object.keys(actualFields).sort()).toEqual(Object.keys(expectedFields).sort());
  for (const [key, value] of Object.entries(expectedFields))
    expect(actualFields[key], key).toEqual(value);
}

describe('workspaces saved before version 10', () => {
  it('the committed file is a version 9 document', async () => {
    expect(V9_DOCUMENT.version).toBe(9);
    expect(await decryptWorkspace(JSON.parse(V9_FILE), V9_PASSWORD)).toEqual(V9_DOCUMENT);
  });

  it('opens a version 9 file with every wallet, label, link, trade and view intact', async () => {
    const opened = await open(V9_FILE, V9_PASSWORD);
    expect(opened.version).toBe(CURRENT_WORKSPACE_VERSION);
    expectSameContent(opened, V9_DOCUMENT);
    // The fixture covers what users have saved: these checks keep it doing so.
    expect(opened.wallets.definitions).toHaveLength(2);
    expect(Object.keys(opened.wallets.reviews ?? {})).toHaveLength(2);
    expect(opened.annotations.tags).toHaveLength(1);
    expect(opened.annotations.bridges).toHaveLength(1);
    expect(opened.counterparties?.definitions.map((party) => party.boxKind)).toContain('lightning');
    expect(opened.trades?.entries).toHaveLength(4);
    expect(opened.view.prices?.series).toHaveLength(1);
    expect(opened.wallets.liquid).toBeUndefined();
    expect(opened.chainData.liquid).toBeUndefined();
    expect(opened.lightning).toBeUndefined();
    // Nothing connects after the update by itself: a saved workspace has no consent.
    expect(opened.publicChainAccess).toBeUndefined();
  });

  it('saves a version 9 workspace in the current version and opens it again unchanged', async () => {
    const opened = await open(V9_FILE, V9_PASSWORD);
    const saved = await persistence.exportFile(opened, V9_PASSWORD);
    expect(await decryptWorkspace(JSON.parse(saved.contents), V9_PASSWORD)).toMatchObject({
      version: CURRENT_WORKSPACE_VERSION,
    });
    const reopened = await open(saved.contents, V9_PASSWORD);
    expect(reopened).toEqual(opened);
    expectSameContent(reopened, V9_DOCUMENT);
  });

  it('opens the generated test workspace and keeps it through save and load', async () => {
    const { workspace } = buildTestWorkspace();
    const opened = await open(await exportTestWorkspace(), TEST_WORKSPACE_PASSWORD);
    expect(opened.version).toBe(CURRENT_WORKSPACE_VERSION);
    expect(opened).toEqual(workspace);
    expect(await saveAndOpen(opened, TEST_WORKSPACE_PASSWORD)).toEqual(workspace);
  });
});

describe('workspaces saved by version 10', () => {
  // Opening a file drops a saved public chain consent: whoever opens the file must agree.
  const { publicChainAccess: consent, ...V10_WITHOUT_CONSENT } = V10_DOCUMENT;

  const migrated = structuredClone(V10_WITHOUT_CONSENT) as unknown as Workspace;
  for (const ledger of migrated.lightning!.ledgers)
    if (ledger.entries.some((entry) => entry.paymentHash)) ledger.deferHashTransfers = true;

  it('the committed file is a version 10 document with every kind of version 10 data', async () => {
    expect(V10_DOCUMENT.version).toBe(10);
    expect(await decryptWorkspace(JSON.parse(V10_FILE), V10_PASSWORD)).toEqual(V10_DOCUMENT);
    expect(consent).toMatchObject({ provider: 'blockstream' });
  });

  it('opens a version 10 file with every wallet, ledger, link, trade and observation intact', async () => {
    const opened = await open(V10_FILE, V10_PASSWORD);
    expect(opened.version).toBe(CURRENT_WORKSPACE_VERSION);
    expectSameContent(opened, migrated);
    expect(opened.wallets.definitions).toHaveLength(2);
    expect(opened.wallets.liquid).toHaveLength(1);
    expect(opened.chainData.liquid?.transactions['1'.repeat(64)].status).toMatchObject({
      observation: { source: 'esplora', provider: 'blockstream' },
    });
    expect(opened.lightning?.ledgers[0].entries).toHaveLength(2);
    expect(opened.annotations.bridges?.map((bridge) => bridge.outflowChain)).toEqual([
      undefined,
      'liquid',
    ]);
    expect(opened.trades?.entries.some((trade) => trade.liquidTxid)).toBe(true);
    // Nothing version 11 adds appears by itself.
    expect(opened.wallets.multisig).toBeUndefined();
    expect(opened.wallets.addressSets).toBeUndefined();
    expect(opened.trades?.fiatPayments).toBeUndefined();
    expect(opened.lightning?.settings).toBeUndefined();
    expect(opened.lightning?.explanations).toBeUndefined();
    expect(opened.lightning?.transfers).toBeUndefined();
    expect(opened.publicChainAccess).toBeUndefined();
  });

  it('saves a version 10 workspace in the current version and opens it again unchanged', async () => {
    const opened = await open(V10_FILE, V10_PASSWORD);
    const saved = await persistence.exportFile(opened, V10_PASSWORD);
    expect(await decryptWorkspace(JSON.parse(saved.contents), V10_PASSWORD)).toMatchObject({
      version: CURRENT_WORKSPACE_VERSION,
    });
    const reopened = await open(saved.contents, V10_PASSWORD);
    expect(reopened).toEqual(opened);
    expectSameContent(reopened, migrated);
  });
});

describe('version 10 data in the current version', () => {
  it('keep Liquid wallets, Liquid chain data, Lightning ledgers, Liquid links and swap trades', async () => {
    const workspace = liquidLightningWorkspace();
    const reopened = await saveAndOpen(workspace, 'liquid-lightning-fixture');
    expect(reopened).toEqual(workspace);
    expect(reopened.wallets.liquid?.[0].descriptor).toContain('slip77(');
    expect(reopened.chainData.liquid?.transactions['2'.repeat(64)].vout[1]).toEqual({
      n: 1,
      kind: 'blinded',
      scriptPubKey: '0014' + 'ee'.repeat(20),
    });
    expect(reopened.lightning?.ledgers[0].entries).toHaveLength(2);
    expect(reopened.annotations.bridges?.[0].outflowChain).toBe('liquid');
    expect(reopened.trades?.entries[0].liquidTxid).toBe('2'.repeat(64));
    expect(reopened.publicChainAccess).toBeUndefined();
  });

  it('keep esplora observations through export and import, without the consent', async () => {
    const workspace = liquidLightningWorkspace();
    workspace.publicChainAccess = createPublicChainConsent(
      'blockstream',
      new Date('2026-12-11T08:00:00.000Z'),
    );
    const transaction = workspace.chainData.liquid!.transactions['1'.repeat(64)];
    transaction.status = {
      ...transaction.status!,
      kind: 'confirmed',
      observation: {
        source: 'esplora',
        provider: 'blockstream',
        observedAt: '2026-12-11T09:00:00.000Z',
      },
    };
    const file = await persistence.exportFile(workspace, 'public-chain-fixture');
    // The file still carries the consent; opening a file drops it, so whoever opens it must agree.
    expect(await decryptWorkspace(JSON.parse(file.contents), 'public-chain-fixture')).toMatchObject(
      { publicChainAccess: workspace.publicChainAccess },
    );
    const reopened = await open(file.contents, 'public-chain-fixture');
    const { publicChainAccess: _consent, ...withoutConsent } = workspace;
    expect(reopened).toEqual(withoutConsent);
    expect('publicChainAccess' in reopened).toBe(false);
    expect(reopened.version).toBe(CURRENT_WORKSPACE_VERSION);
  });
});

describe('version 11 workspaces', () => {
  it('keep multisig and address-list wallets, outside payments, Lightning answers and round trips', async () => {
    const workspace = nextFeaturesWorkspace();
    const reopened = await saveAndOpen(workspace, 'next-features-fixture');
    expect(reopened).toEqual(workspace);
    expect(reopened.version).toBe(11);
    expect(reopened.wallets.multisig?.[0].cosigners).toHaveLength(2);
    expect(reopened.wallets.addressSets?.[0].addresses).toHaveLength(2);
    expect(reopened.wallets.definitions[0].origin?.path).toBe("84'/0'/0'");
    expect(reopened.trades?.fiatPayments?.map((payment) => payment.status)).toEqual([
      'matched',
      'open',
    ]);
    expect(reopened.lightning?.transfers).toHaveLength(2);
    expect(reopened.annotations.bridges?.some((bridge) => bridge.medium === 'monero')).toBe(true);
  });
});
