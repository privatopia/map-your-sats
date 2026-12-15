import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../createWorkspace';
import { CURRENT_WORKSPACE_VERSION } from '../../workspace';
import { parseWorkspace } from '../Codec/parseWorkspace';
import { migrateWorkspace, WorkspaceSchemaVersionError } from './workspaceMigrations';
import { laboratoryWorkspace } from '../../../../../tests/fixtures/laboratory';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { legacyWorkspace } from '../../../../../tests/fixtures/legacyWorkspace';
import { liquidLightningWorkspace } from '../../../../../tests/fixtures/liquidLightningWorkspace';
import { transactionFiatRecords } from '../../Trades/transactionTrade';

describe('decrypted workspace schema boundary', () => {
  it('migrates a versionless backup without changing its original data', () => {
    const current = laboratoryWorkspace();
    const legacy = legacyWorkspace(current);
    const original = structuredClone(legacy);
    const parsed = parseWorkspace(legacy);
    expect(parsed).toEqual(current);
    expect(parsed.version).toBe(CURRENT_WORKSPACE_VERSION);
    expect(legacy).toEqual(original);
    expect(Object.hasOwn(legacy, 'version')).toBe(false);
    parsed.annotations.entities[Object.keys(parsed.annotations.entities)[0]].note =
      'Edited after unlock';
    expect(legacy).toEqual(original);
  });

  it('keeps current backups and repeated migrations stable', () => {
    const current = laboratoryWorkspace();
    expect(migrateWorkspace(current)).toBe(current);
    const parsed = parseWorkspace(current);
    expect(parsed).toEqual(current);
    expect(parseWorkspace(parsed)).toEqual(parsed);
    expect(createWorkspace('Public fixture', 'testnet4').version).toBe(CURRENT_WORKSPACE_VERSION);
  });

  it('preserves every field at the migration boundary', () => {
    const legacy = { name: 'Public fixture', custom: { preserved: true } };
    expect(migrateWorkspace(legacy)).toMatchObject({
      ...legacy,
      version: CURRENT_WORKSPACE_VERSION,
    });
    expect(legacy).toEqual({ name: 'Public fixture', custom: { preserved: true } });
  });

  it.each([
    null,
    0,
    CURRENT_WORKSPACE_VERSION + 1,
    -1,
    1.5,
    '1',
    undefined,
    {},
    ['private fixture detail'],
  ])('rejects an explicit unsupported schema version without exposing its value: %j', (version) => {
    const original = { ...createWorkspace('Public fixture', 'mainnet'), version };
    const snapshot = structuredClone(original);
    let failure: unknown;
    try {
      parseWorkspace(original);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(WorkspaceSchemaVersionError);
    expect(failure).toMatchObject({
      code: 'unsupported-workspace-version',
      message:
        'Unsupported workspace schema version. Open it with a compatible Map Your Sats version.',
    });
    expect(original).toEqual(snapshot);
  });

  it('validates migrated data before use, including the Bitcoin network', () => {
    const legacy = legacyWorkspace(createWorkspace('Public fixture', 'mainnet'));
    expect(() => parseWorkspace({ ...legacy, network: 'testnet' })).toThrow();
    expect(() => parseWorkspace({ ...legacy, name: '' })).toThrow();
    expect(() => parseWorkspace({ name: 'Incomplete legacy workspace' })).toThrow();
    for (const invalid of [null, [], 1, 'workspace'])
      expect(() => parseWorkspace(invalid)).toThrow();
  });

  it('round-trips optional address balance and UTXO observations at schema v5', () => {
    const workspace = createWorkspace('Address observations', 'mainnet');
    const target = bitcoinAddress.toBech32(new Uint8Array(20).fill(9), 0, 'bc');
    workspace.chainData.addressBalances = {
      [target]: {
        network: 'mainnet',
        confirmedSats: 100_000,
        unconfirmedSats: 0,
        checkedAt: new Date().toISOString(),
      },
    };
    workspace.chainData.addressUtxos = {
      [target]: {
        network: 'mainnet',
        utxos: [{ txid: 'a'.repeat(64), vout: 0, valueSats: 100_000, height: 10 }],
        checkedAt: new Date().toISOString(),
      },
    };
    const parsed = parseWorkspace(workspace);
    expect(parsed.version).toBe(CURRENT_WORKSPACE_VERSION);
    expect(parsed.chainData.addressBalances?.[target].confirmedSats).toBe(100_000);
    expect(parsed.chainData.addressUtxos?.[target].utxos[0]).toMatchObject({
      txid: 'a'.repeat(64),
      valueSats: 100_000,
    });
  });

  it.each([1, 2, 3, 4] as const)(
    'migrates a flat v%s document without inventing observation times',
    (version) => {
      const current = laboratoryWorkspace();
      const legacy = legacyWorkspace(current, version);
      const before = structuredClone(legacy);
      expect(parseWorkspace(legacy)).toEqual(current);
      expect(legacy).toEqual(before);
      expect(JSON.stringify(migrateWorkspace(legacy))).not.toContain('checkedAt');
    },
  );

  it.each([2, 3, 4, 5, 6, 7, 8, 9] as const)(
    'rejects missing v%s graph membership before accepting the document',
    (version) => {
      const current = createWorkspace('Public migration fixture', 'mainnet');
      const payload =
        version === 2 || version === 3 || version === 4
          ? legacyWorkspace(current, version)
          : { ...current, version };
      delete payload.view.graphNodeIds;
      expect(() => parseWorkspace(payload)).toThrow('explicit graph entity membership');
    },
  );

  it('migrates nested v7 human work without inventing identities or changing existing decisions', () => {
    const current = laboratoryWorkspace();
    const legacy = { ...current, version: 7 };
    const before = structuredClone(legacy);
    const parsed = parseWorkspace(legacy);
    expect(parsed).toEqual(current);
    expect(parsed.counterparties).toBeUndefined();
    expect(parsed.annotations).toEqual(before.annotations);
    expect(parsed.wallets.reviews).toEqual(before.wallets.reviews);
    expect(legacy).toEqual(before);
  });

  it('moves v8 per-transaction fiat records into trades linked to their transaction', () => {
    const current = laboratoryWorkspace();
    const bought = 'a'.repeat(64);
    const sold = 'b'.repeat(64);
    const fiat = {
      [`tx:${bought}`]: {
        currency: 'EUR',
        amount: 3000,
        premiumPercent: 4,
        feeAmount: 44.85,
        feeCurrency: 'EUR',
        method: 'sepa',
        tradeDate: '2026-04-02',
        externalRef: 'BP-1',
        evidence: [{ name: 'statement.pdf', sha256: 'f'.repeat(64), note: 'Statement' }],
      },
      [`tx:${sold}`]: { currency: 'EUR', amount: 387.3, feeAmount: 0.00012, feeCurrency: 'BTC' },
    };
    const legacy = { ...current, version: 8, annotations: { ...current.annotations, fiat } };
    const before = structuredClone(legacy);
    const parsed = parseWorkspace(legacy);
    expect(legacy).toEqual(before);
    expect(parsed.version).toBe(CURRENT_WORKSPACE_VERSION);
    expect(parsed.annotations).toEqual(current.annotations);
    expect(parsed.trades?.entries).toEqual([
      expect.objectContaining({ txid: bought, fiatAmount: 3000, occurredAt: '2026-04-02' }),
      expect.objectContaining({ txid: sold, feeAmount: 12_000, feeCurrency: 'BTC' }),
    ]);
    // Every v8 field reads back unchanged through the per-transaction view.
    expect(transactionFiatRecords(parsed)).toEqual(fiat);
    expect(parseWorkspace(parsed)).toEqual(parsed);
    // A v8 document without fiat records gains no trades.
    expect(parseWorkspace({ ...current, version: 8 }).trades).toBeUndefined();
  });

  it.each([9, 10] as const)(
    'opens a version %s document in the current version without changing anything else',
    (version) => {
      const current = laboratoryWorkspace();
      const legacy = { ...current, version };
      const before = structuredClone(legacy);
      expect(migrateWorkspace(legacy)).toEqual(current);
      expect(parseWorkspace(legacy)).toEqual(current);
      expect(legacy).toEqual(before);
    },
  );

  it('opens version 10 Liquid and Lightning data as version 11 unchanged', () => {
    const current = liquidLightningWorkspace();
    const legacy = { ...structuredClone(current), version: 10 };
    expect(CURRENT_WORKSPACE_VERSION).toBe(11);
    const opened = parseWorkspace(legacy);
    expect(opened.lightning?.ledgers[0].deferHashTransfers).toBe(true);
    current.lightning!.ledgers[0].deferHashTransfers = true;
    expect(opened).toEqual(current);
    expect(parseWorkspace(opened)).toEqual(opened);
  });

  it('requires explicit graph membership in a version 10 document', () => {
    const { graphNodeIds: _members, ...view } = laboratoryWorkspace().view;
    expect(() => parseWorkspace({ ...laboratoryWorkspace(), version: 10, view })).toThrow(
      'explicit graph entity membership',
    );
  });

  it.each([5, 6, 7] as const)(
    'keeps per-transaction fiat records found in a nested v%s document as trades',
    (version) => {
      const current = laboratoryWorkspace();
      const bought = 'a'.repeat(64);
      const fiat = { [`tx:${bought}`]: { currency: 'EUR', amount: 120, tradeDate: '2026-04-02' } };
      const legacy = { ...current, version, annotations: { ...current.annotations, fiat } };
      const before = structuredClone(legacy);
      const parsed = parseWorkspace(legacy);
      expect(legacy).toEqual(before);
      expect(parsed.annotations).toEqual(current.annotations);
      expect(parsed.trades?.entries).toEqual([
        expect.objectContaining({ txid: bought, fiatAmount: 120, occurredAt: '2026-04-02' }),
      ]);
      expect(transactionFiatRecords(parsed)).toEqual(fiat);
      expect(parseWorkspace({ ...current, version }).trades).toBeUndefined();
    },
  );
});
