import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { validateWorkspace } from '../workspace';
import type { ScanRun } from '../ConnectionScan/connectionScans';
import { createWorkspacePersistence, parseWorkspace } from '../Persistence';
import { WorkspacePersistenceImplementation } from './workspacePersistence';
import { encryptWorkspace, decryptWorkspace } from './Codec/encryptedEnvelope';
import { legacyWorkspace } from '../../../../tests/fixtures/legacyWorkspace';
import { setTransactionFiat, transactionFiatRecords } from '../Trades/transactionTrade';
import { decideOwnWallet } from '../Annotations/ownWallets';
import { linkInflowToOutflows } from '../Annotations/bridges';
import { saveCounterparty } from '../Counterparties/counterparties';
import { setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { computeProvenance } from '../Provenance/provenance';

const password = 'public persistence facade fixture';

afterEach(() => vi.unstubAllGlobals());

function runningWorkspace() {
  const workspace = createWorkspace('Public scan fixture', 'mainnet');
  const run: ScanRun = {
    id: 'public-run',
    source: `tx:${'a'.repeat(64)}`,
    targetIds: [],
    settings: {
      direction: 'both',
      targetScope: 'custom',
      maxHops: 3,
      maxTransactions: 200,
      maxMilliseconds: 30_000,
      fanOut: 1000,
    },
    startedAt: '2026-01-01T00:00:00.000Z',
    status: 'running',
    examined: 0,
    stopReasons: [],
    results: [],
  };
  workspace.connectionScans = { runs: [run], evidence: {} };
  return workspace;
}

describe('public workspace persistence facade', () => {
  it('exports and opens files without touching unavailable browser storage', async () => {
    const storage = vi.fn(() => {
      throw new Error('Public fixture storage denied');
    });
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: storage });
    try {
      const persistence = createWorkspacePersistence();
      const workspace = createWorkspace('Public file fixture', 'testnet4');
      const file = await persistence.exportFile(workspace, password);
      expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
      expect(parseWorkspace(workspace)).toEqual(workspace);
      expect(storage).not.toHaveBeenCalled();
      expect(persistence.initialError).toContain('unreadable');
      expect(storage).toHaveBeenCalledOnce();
      // Even after a storage failure, portable file operations remain usable.
      expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it.each(['mainnet', 'testnet4'] as const)(
    'uses one legacy document pipeline for parsing, file reads and browser loads on %s',
    async (network) => {
      const current = createWorkspace('Public legacy fixture', network);
      const legacy = legacyWorkspace(current, 4);
      const before = structuredClone(legacy);
      const envelope = await encryptWorkspace(legacy, password);
      const entry = { id: current.id, publicName: current.name, savedAt: current.createdAt };
      const raw = JSON.stringify([{ ...entry, envelope }]);
      const persistence = new WorkspacePersistenceImplementation({
        storage: {
          getItem: () => raw,
          setItem: () => {
            throw new Error('Unexpected write');
          },
        },
      });
      expect(parseWorkspace(legacy)).toEqual(current);
      expect(await persistence.readFile(new Blob([JSON.stringify(envelope)]), password)).toEqual(
        current,
      );
      expect(await persistence.load(persistence.list()[0], password)).toEqual(current);
      expect(legacy).toEqual(before);
    },
  );

  it('preserves running scans in model validation and save/export, and interrupts only on reopening', async () => {
    const workspace = runningWorkspace();
    const persistence = createWorkspacePersistence();
    expect(validateWorkspace(workspace).connectionScans?.runs[0].status).toBe('running');
    const file = await persistence.exportFile(workspace, password);
    expect(await decryptWorkspace(JSON.parse(file.contents), password)).toMatchObject({
      connectionScans: { runs: [{ status: 'running' }] },
    });
    expect(parseWorkspace(workspace).connectionScans?.runs[0].status).toBe('interrupted');
    expect(
      (await persistence.readFile(new Blob([file.contents]), password)).connectionScans?.runs[0]
        .status,
    ).toBe('interrupted');
    expect(workspace.connectionScans?.runs[0].status).toBe('running');
  });

  it('keeps recorded fiat values through encryption, browser save and reopening', async () => {
    const workspace = setTransactionFiat(
      createWorkspace('Public fiat fixture', 'mainnet'),
      'c'.repeat(64),
      {
        amount: 1234.5,
        premiumPercent: -2.5,
      },
    );
    let raw: string | null = null;
    const persistence = new WorkspacePersistenceImplementation({
      storage: { getItem: () => raw, setItem: (_key, value) => void (raw = value) },
    });
    await persistence.save(workspace, password);
    const reopened = await persistence.load(persistence.list()[0], password);
    expect(transactionFiatRecords(reopened)).toEqual({
      [`tx:${'c'.repeat(64)}`]: { currency: 'EUR', amount: 1234.5, premiumPercent: -2.5 },
    });
    const file = await persistence.exportFile(workspace, password);
    expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
  });

  it('opens a saved workspace without fiat values unchanged', async () => {
    const workspace = createWorkspace('Public pre-fiat fixture', 'mainnet');
    // A document saved before trades existed has no `trades` key at all.
    expect('trades' in workspace).toBe(false);
    const envelope = await encryptWorkspace(workspace, password);
    const persistence = createWorkspacePersistence();
    const reopened = await persistence.readFile(new Blob([JSON.stringify(envelope)]), password);
    expect(reopened).toEqual(workspace);
    expect('trades' in reopened).toBe(false);
  });

  it('opens counterparties and fiat records saved before ramp details unchanged', async () => {
    const party = '50000000-0000-4000-8000-000000000001';
    const workspace = setTransactionFiat(
      saveCounterparty(createWorkspace('Public pre-ramp fixture', 'mainnet'), {
        id: party,
        name: 'Exchange',
        category: 'Venue',
      }),
      'c'.repeat(64),
      { amount: 10, premiumPercent: 1 },
    );
    expect(workspace.counterparties?.definitions).toEqual([{ id: party, category: 'Venue' }]);
    expect('bridges' in workspace.annotations).toBe(false);
    const envelope = await encryptWorkspace(workspace, password);
    const reopened = await createWorkspacePersistence().readFile(
      new Blob([JSON.stringify(envelope)]),
      password,
    );
    expect(reopened).toEqual(workspace);
    expect(computeProvenance(reopened).bridges.size).toBe(0);
  });

  it('keeps ramp kinds, fiat details and links through encryption and reopening', async () => {
    const party = '50000000-0000-4000-8000-000000000002';
    let workspace = saveCounterparty(createWorkspace('Public ramp fixture', 'mainnet'), {
      id: party,
      name: 'Bisq',
    });
    workspace = setCounterpartyRamp(
      workspace,
      party,
      { rampKind: 'p2p-online', platform: 'Bisq' },
      { kyc: '#5d83d4', noKyc: '#a4c977' },
    );
    workspace = setTransactionFiat(workspace, 'c'.repeat(64), {
      amount: 500,
      feeAmount: 0.0001,
      feeCurrency: 'BTC',
      method: 'cash',
      tradeDate: '2025-01-31',
      externalRef: 'trade 42',
      evidence: [{ name: 'receipt.jpg', sha256: 'f'.repeat(64), note: 'Photo' }],
    });
    workspace = linkInflowToOutflows(workspace, {
      id: '50000000-0000-4000-8000-000000000003',
      inflowTransactionId: 'a'.repeat(64),
      outflowOutputIds: [`out:${'b'.repeat(64)}:1`],
      provider: 'sideswap',
      note: 'Peg-out',
    });
    const persistence = createWorkspacePersistence();
    const file = await persistence.exportFile(workspace, password);
    expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
  });

  it('loads swap services saved as a category before the swap-service kind existed', async () => {
    const boltz = '50000000-0000-4000-8000-000000000004';
    const sideswap = '50000000-0000-4000-8000-000000000005';
    let workspace = createWorkspace('Public swap fixture', 'mainnet');
    workspace = saveCounterparty(workspace, { id: boltz, name: 'Boltz', category: 'Swap service' });
    workspace = saveCounterparty(workspace, { id: sideswap, name: 'SideSwap' });
    workspace = setCounterpartyRamp(
      workspace,
      sideswap,
      { rampKind: 'swap-service' },
      { kyc: '#5d83d4', noKyc: '#a4c977' },
    );
    expect(parseWorkspace(workspace).counterparties?.definitions).toEqual([
      { id: boltz, category: 'Swap service' },
      { id: sideswap, rampKind: 'swap-service' },
    ]);
    const persistence = createWorkspacePersistence();
    const file = await persistence.exportFile(workspace, password);
    expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
  });

  it('rejects invalid fiat values in a saved version 8 document and invalid trades', () => {
    const workspace = createWorkspace('Public invalid fiat fixture', 'mainnet');
    const key = `tx:${'d'.repeat(64)}`;
    const version8 = (fiat: unknown) => ({
      ...workspace,
      version: 8,
      annotations: { entities: {}, fiat },
    });
    for (const record of [
      { currency: 'EUR', amount: -1 },
      { currency: 'EUR', amount: 1.234 },
      { currency: 'EUR', amount: Number.POSITIVE_INFINITY },
      { currency: 'EUR', premiumPercent: 1001 },
      { currency: 'EUR', premiumPercent: -101 },
      { currency: 'XYZ', amount: 1 },
      { currency: 'EUR' },
    ])
      expect(() => parseWorkspace(version8({ [key]: record }))).toThrow();
    expect(() => parseWorkspace(version8({ 'out:x': { currency: 'EUR', amount: 1 } }))).toThrow();
    const id = '50000000-0000-4000-8000-0000000000aa';
    for (const trade of [
      { id, kind: 'buy', fiatAmount: -1 },
      { id, kind: 'buy', fiatAmount: 1.234 },
      { id, kind: 'buy', sats: 1.5 },
      { id, kind: 'swap' },
      { id },
      { id, kind: 'buy', feeAmount: 1.5, feeCurrency: 'BTC' },
      { id, kind: 'buy', accountId: '50000000-0000-4000-8000-0000000000ab' },
    ])
      expect(() => validateWorkspace({ ...workspace, trades: { entries: [trade] } })).toThrow();
  });

  it('keeps own wallet decisions through encryption, browser save and reopening', async () => {
    const mine = [
      'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
      'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
    ];
    const rejected = ['bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'];
    let workspace = createWorkspace('Public own wallet fixture', 'mainnet');
    workspace = decideOwnWallet(workspace, {
      addresses: mine,
      status: 'confirmed',
      name: 'Old phone',
    });
    workspace = decideOwnWallet(workspace, { addresses: rejected, status: 'rejected' });
    let raw: string | null = null;
    const persistence = new WorkspacePersistenceImplementation({
      storage: { getItem: () => raw, setItem: (_key, value) => void (raw = value) },
    });
    await persistence.save(workspace, password);
    expect(raw).not.toContain(mine[0]);
    const reopened = await persistence.load(persistence.list()[0], password);
    expect(reopened.annotations.ownWallets).toEqual([
      {
        id: [...mine].sort()[0],
        status: 'confirmed',
        name: 'Old phone',
        addresses: [...mine].sort(),
      },
      { id: rejected[0], status: 'rejected', addresses: rejected },
    ]);
  });

  it('keeps own wallet decisions and links together through browser save and reopening', async () => {
    const mine = ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'];
    let workspace = createWorkspace('Public own wallet and link fixture', 'mainnet');
    workspace = decideOwnWallet(workspace, { addresses: mine, status: 'confirmed' });
    workspace = linkInflowToOutflows(workspace, {
      id: '50000000-0000-4000-8000-000000000004',
      inflowTransactionId: 'a'.repeat(64),
      outflowOutputIds: [`out:${'b'.repeat(64)}:1`],
      provider: 'boltz',
    });
    let raw: string | null = null;
    const persistence = new WorkspacePersistenceImplementation({
      storage: { getItem: () => raw, setItem: (_key, value) => void (raw = value) },
    });
    await persistence.save(workspace, password);
    const reopened = await persistence.load(persistence.list()[0], password);
    expect(reopened.annotations.ownWallets).toEqual(workspace.annotations.ownWallets);
    expect(reopened.annotations.bridges).toEqual(workspace.annotations.bridges);
    expect(reopened).toEqual(workspace);
    const file = await persistence.exportFile(reopened, password);
    expect(await persistence.readFile(new Blob([file.contents]), password)).toEqual(workspace);
    // Either annotation alone, or neither, still opens.
    for (const annotations of [
      { entities: {}, ownWallets: workspace.annotations.ownWallets },
      { entities: {}, bridges: workspace.annotations.bridges },
      { entities: {} },
    ])
      expect(validateWorkspace({ ...workspace, annotations }).annotations).toEqual(annotations);
  });

  it('rejects own wallet decisions that overlap or belong to another network', () => {
    const workspace = createWorkspace('Public invalid own wallet fixture', 'mainnet');
    const address = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const decision = (addresses: string[], status = 'confirmed') => ({
      id: [...addresses].sort()[0],
      status,
      addresses,
    });
    for (const ownWallets of [
      [decision([address]), decision([address], 'rejected')],
      [decision(['tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'])],
      [{ ...decision([address]), id: 'other' }],
      [decision([address], 'maybe')],
    ])
      expect(() =>
        validateWorkspace({ ...workspace, annotations: { entities: {}, ownWallets } }),
      ).toThrow();
  });

  it('rejects an aborted file read without making browser storage part of cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      createWorkspacePersistence().readFile(new Blob(['invalid']), password, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
