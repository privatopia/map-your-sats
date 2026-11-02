import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { parseWorkspace } from '../Persistence';
import { validateWorkspace } from '../workspace';
import { scanWallet } from './scanning';
import { buildWalletMatches } from './walletMatches';
import { deriveAddresses, deriveWalletAddresses, LND_HYBRID_NESTED } from './walletDerivation';
import type { Wallet } from './wallets';
import * as api from '../../ChainData/api';
import { PUBLIC_ZPUB } from '../../../../tests/fixtures/bitcoin';

// Public BIP49 test vector (public domain); see docs/references.md.
const YPUB =
  'ypub6Ww3ibxVfGzLrAH1PNcjyAWenMTbbAosGNB6VvmSEgytSER9azLDWCxoJwW7Ke7icmizBMXrzBx9979FfaHxHcrArf3zbeJJJUZPf663zsP';

afterEach(() => vi.restoreAllMocks());

function hybridWallet(extra: Partial<Wallet> = {}): Wallet {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    name: 'Umbrel LND · nested',
    key: YPUB,
    ...LND_HYBRID_NESTED,
    color: '#8e5cd9',
    addresses: [],
    ...extra,
  };
}

describe('per-branch wallet script policy in saved workspaces', () => {
  it('opens a saved workspace whose wallets predate change overrides and scan floors unchanged', () => {
    const workspace = createWorkspace('Public old wallet fixture', 'mainnet');
    const wallet: Wallet = {
      id: '40000000-0000-4000-8000-000000000002',
      name: 'Public wallet',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#27c4a7',
      addresses: [
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 2),
        ...deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 1, 0, 1),
      ],
      scanLimit: 200,
      scanGap: 20,
    };
    workspace.wallets.definitions = [wallet];
    const restored = parseWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(restored.version).toBe(workspace.version);
    expect(restored.wallets.definitions).toEqual([wallet]);
    expect(restored.wallets.definitions[0]).not.toHaveProperty('changeScriptType');
    expect(restored.wallets.definitions[0]).not.toHaveProperty('scanFloor');
  });

  it('round-trips a hybrid wallet and verifies native change addresses against the key', () => {
    const workspace = createWorkspace('Public hybrid fixture', 'mainnet');
    const wallet = hybridWallet({
      scanFloor: { receive: 140, change: 103 },
      addresses: [
        ...deriveWalletAddresses(hybridWallet(), 'mainnet', 0, 0, 2),
        ...deriveWalletAddresses(hybridWallet(), 'mainnet', 1, 0, 2),
      ],
    });
    workspace.wallets.definitions = [wallet];
    const restored = parseWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(restored.wallets.definitions).toEqual([wallet]);
    expect(restored.wallets.definitions[0].addresses[2].address).toMatch(/^bc1q/);
  });

  it('rejects change addresses that do not follow the recorded change type', () => {
    const workspace = createWorkspace('Public tampered fixture', 'mainnet');
    const nestedChange = deriveAddresses(YPUB, 'mainnet', 'p2sh-p2wpkh', 1, 0, 1);
    workspace.wallets.definitions = [hybridWallet({ addresses: nestedChange })];
    expect(() => validateWorkspace(workspace)).toThrow('does not match');
    // Without the override the same nested change addresses are valid.
    workspace.wallets.definitions = [
      { ...hybridWallet({ addresses: nestedChange }), changeScriptType: undefined },
    ];
    expect(() => validateWorkspace(workspace)).not.toThrow();
  });

  it('rejects a no-op change override and scan floors above the per-branch ceiling', () => {
    const workspace = createWorkspace('Public invalid policy fixture', 'mainnet');
    workspace.wallets.definitions = [hybridWallet({ changeScriptType: 'p2sh-p2wpkh' })];
    expect(() => validateWorkspace(workspace)).toThrow('must differ');
    workspace.wallets.definitions = [hybridWallet({ scanFloor: { receive: 5001, change: 0 } })];
    expect(() => validateWorkspace(workspace)).toThrow();
  });
});

describe('scanning with a per-branch script policy and scan floor', () => {
  function stubHistory(used: ReadonlySet<string>) {
    const looked: string[] = [];
    vi.spyOn(api, 'fetchHistory').mockImplementation(async (_network, scripthash) => {
      looked.push(scripthash);
      return used.has(scripthash) ? [{ tx_hash: 'c'.repeat(64), height: 800_000 }] : [];
    });
    vi.spyOn(api, 'fetchTransaction').mockImplementation(async (_network, txid) => ({
      txid,
      vin: [{ coinbase: '00' }],
      vout: [],
    }));
    return looked;
  }

  it('derives hybrid change as native SegWit and finds activity beyond the gap up to the floor', async () => {
    const wallet = hybridWallet({ scanFloor: { receive: 60, change: 30 } });
    const change = deriveWalletAddresses(wallet, 'mainnet', 1, 0, 30);
    const receive = deriveWalletAddresses(wallet, 'mainnet', 0, 0, 60);
    // Index 55 lies far beyond a 20-address gap; LND key counts make it reachable.
    const used = new Set([receive[55].scripthash, change[25].scripthash]);
    stubHistory(used);
    const result = await scanWallet(wallet, 'mainnet', {}, { gap: 20, maxIndex: 40 });
    const scanned = result.wallet.addresses;
    const changeAddresses = scanned.filter((item) => item.branch === 1);
    expect(changeAddresses.every((item) => item.address.startsWith('bc1q'))).toBe(true);
    expect(
      scanned.filter((item) => item.branch === 0).every((item) => item.address.startsWith('3')),
    ).toBe(true);
    expect(scanned.find((item) => item.branch === 0 && item.index === 55)?.history).toHaveLength(1);
    expect(scanned.find((item) => item.branch === 1 && item.index === 25)?.history).toHaveLength(1);
    // The floor raises this wallet's limit above the session's 40 addresses per branch.
    expect(Math.max(...scanned.filter((item) => item.branch === 0).map((item) => item.index))).toBe(
      59,
    );
    expect(result.wallet.scanComplete).toBe(false);
    expect(result.transactions.map((tx) => tx.txid)).toEqual(['c'.repeat(64)]);
  });

  it('checks the whole floor even without activity, then applies the gap after it', async () => {
    const looked = stubHistory(new Set());
    const result = await scanWallet(
      hybridWallet({ scanFloor: { receive: 35, change: 12 } }),
      'mainnet',
      {},
      { gap: 20, maxIndex: 200 },
    );
    const count = (branch: 0 | 1) =>
      result.wallet.addresses.filter((item) => item.branch === branch).length;
    expect(count(0)).toBe(40); // Batches of ten up to the 35-address floor.
    expect(count(1)).toBe(20); // The gap limit exceeds a small floor.
    expect(looked).toHaveLength(60);
    expect(result.wallet.scanComplete).toBe(true);
  });

  it('keeps ordinary wallets on the session limit and gap', async () => {
    stubHistory(new Set());
    const result = await scanWallet(
      {
        id: '40000000-0000-4000-8000-000000000003',
        name: 'Public wallet',
        key: PUBLIC_ZPUB,
        scriptType: 'p2wpkh',
        color: '#27c4a7',
        addresses: [],
      },
      'mainnet',
      {},
      { gap: 20, maxIndex: 200 },
    );
    expect(result.wallet.addresses).toHaveLength(40);
  });
});

describe('wallet matches for hybrid change', () => {
  it('attributes an output paying native hybrid change to the wallet, not a plain nested twin', () => {
    const wallet = hybridWallet();
    const [change] = deriveWalletAddresses(wallet, 'mainnet', 1, 0, 1);
    const [nestedChange] = deriveAddresses(YPUB, 'mainnet', 'p2sh-p2wpkh', 1, 0, 1);
    const workspace = createWorkspace('Public hybrid match fixture', 'mainnet');
    workspace.wallets.definitions = [{ ...wallet, addresses: [change] }];
    const txid = 'd'.repeat(64);
    workspace.chainData.transactions[txid] = {
      txid,
      vin: [{ coinbase: '00' }],
      vout: [
        { n: 0, value: 0.1, scriptPubKey: { address: change.address } },
        { n: 1, value: 0.2, scriptPubKey: { address: nestedChange.address } },
      ],
    };
    const matches = buildWalletMatches(validateWorkspace(workspace), [
      { id: `out:${txid}:0`, kind: 'output' },
      { id: `out:${txid}:1`, kind: 'output' },
      { id: `addr:${change.address}`, kind: 'address', address: change.address },
    ]);
    expect(matches.get(`out:${txid}:0`)?.walletIds).toEqual([wallet.id]);
    expect(matches.has(`out:${txid}:1`)).toBe(false);
    expect(matches.get(`addr:${change.address}`)?.walletIds).toEqual([wallet.id]);
  });
});
