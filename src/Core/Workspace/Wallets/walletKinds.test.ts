// Keys of the BIP-129 2-of-2 test vector (BSD-2-Clause); see tests/fixtures/multisig/SOURCE.md.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../ChainData/api';
import { addressToScriptHash } from '../../Bitcoin/index';
import { deriveMultisigAddresses, type MultisigPolicy } from './multisig';
import { parseAddressList } from './addressList';
import { startingIndexScanFloor } from './multisigImport';
import {
  bitcoinWalletAddressCount,
  bitcoinWalletViews,
  createAddressSetWallet,
  createMultisigWallet,
  scanAddressSetWallet,
  scanMultisigWallet,
  verifyMultisigWallet,
} from './walletKinds';
import type { Wallet } from './wallets';

afterEach(() => vi.restoreAllMocks());

const KEY_1 =
  'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz';
const KEY_2 =
  'xpub6EebMbEps7ZcV3FYEnddRsvrFWDrt2tiPmCeM7pPXQEmphvq9ZfJ1LWFUDjf3vxCeBuPrfyGrMazWUsYsetrnHatQZVLJH7LsgCjtMqdzgj';
const POLICY: MultisigPolicy = {
  scriptType: 'p2wsh',
  threshold: 2,
  sorted: true,
  cosigners: [
    { key: KEY_1, origin: { fingerprint: '1cf0bf7e', path: "48'/0'/0'/2'" } },
    { key: KEY_2 },
  ],
};
const IDS = {
  single: '50000000-0000-4000-8000-000000000001',
  multisig: '50000000-0000-4000-8000-000000000002',
  list: '50000000-0000-4000-8000-000000000003',
};
const TX = 'd'.repeat(64);
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';

function stubChain(used: ReadonlySet<string>) {
  const looked: string[] = [];
  vi.spyOn(api, 'fetchHistory').mockImplementation(async (_network, scripthash) => {
    looked.push(scripthash);
    return used.has(scripthash) ? [{ tx_hash: TX, height: 800_000 }] : [];
  });
  vi.spyOn(api, 'fetchTransaction').mockImplementation(async (_network, txid) => ({
    txid,
    vin: [{ coinbase: '00' }],
    vout: [],
  }));
  return looked;
}

describe('multisig and address-list wallet records', () => {
  it('creates records with the saved shapes', () => {
    const multisig = createMultisigWallet(POLICY, {
      id: IDS.multisig,
      name: 'Vault',
      color: '#123456',
      scanFloor: { receive: 50, change: 0 },
    });
    expect(multisig).toEqual({
      id: IDS.multisig,
      name: 'Vault',
      color: '#123456',
      ...POLICY,
      addresses: [],
      scanFloor: { receive: 50, change: 0 },
    });
    const list = createAddressSetWallet(parseAddressList(P2WPKH, 'mainnet').addresses, {
      id: IDS.list,
      name: 'Muun',
      color: '#654321',
    });
    expect(list.addresses).toEqual([
      { address: P2WPKH, scripthash: addressToScriptHash(P2WPKH, 'mainnet') },
    ]);
    expect(() =>
      createAddressSetWallet([], { id: IDS.list, name: 'x', color: '#000000' }),
    ).toThrow();
  });

  it('shows every wallet kind as one list of owned addresses', () => {
    const single = {
      id: IDS.single,
      name: 'Single',
      color: '#111111',
      key: KEY_1,
      scriptType: 'p2wpkh',
      addresses: [],
    } as unknown as Wallet;
    const multisig = {
      ...createMultisigWallet(POLICY, { id: IDS.multisig, name: 'Vault', color: '#222222' }),
      addresses: deriveMultisigAddresses(POLICY, 'mainnet', 0, 0, 2),
    };
    const list = createAddressSetWallet(parseAddressList(P2WPKH, 'mainnet').addresses, {
      id: IDS.list,
      name: 'Muun',
      color: '#333333',
    });
    const wallets = { definitions: [single], multisig: [multisig], addressSets: [list] };
    const views = bitcoinWalletViews(wallets);
    expect(views.map((view) => [view.id, view.kind, view.addresses.length])).toEqual([
      [IDS.single, 'single-key', 0],
      [IDS.multisig, 'multisig', 2],
      [IDS.list, 'address-list', 1],
    ]);
    expect(views[2].addresses[0]).toEqual({
      address: P2WPKH,
      scripthash: addressToScriptHash(P2WPKH, 'mainnet'),
      path: 'list/0',
      index: 0,
      branch: 0,
    });
    expect(bitcoinWalletAddressCount(wallets)).toBe(3);
    // Workspaces without the version 11 lists read as before.
    expect(bitcoinWalletViews({ definitions: [single] })).toHaveLength(1);
  });
});

describe('scanning multisig and address-list wallets', () => {
  it('scans a multisig wallet with the gap limit and finds the used address', async () => {
    const receive = deriveMultisigAddresses(POLICY, 'mainnet', 0, 0, 30);
    const looked = stubChain(new Set([receive[4].scripthash]));
    const wallet = createMultisigWallet(POLICY, {
      id: IDS.multisig,
      name: 'Vault',
      color: '#222222',
    });
    const result = await scanMultisigWallet(wallet, 'mainnet', {}, { gap: 20, maxIndex: 100 });
    const byBranch = (branch: 0 | 1) =>
      result.wallet.addresses.filter((address) => address.branch === branch);
    expect(byBranch(0)).toHaveLength(30); // Batches of ten past the gap after index 4.
    expect(byBranch(1)).toHaveLength(20);
    expect(byBranch(0)[4].history).toEqual([{ tx_hash: TX, height: 800_000 }]);
    expect(result.wallet.scanComplete).toBe(true);
    expect(result.wallet.cosigners).toEqual(POLICY.cosigners);
    expect(result.transactions.map((tx) => tx.txid)).toEqual([TX]);
    expect(looked).toHaveLength(50);
    expect(() => verifyMultisigWallet(result.wallet, 'mainnet')).not.toThrow();
  });

  it('scans a wallet whose file starts at a later address through that address', async () => {
    const receive = deriveMultisigAddresses(POLICY, 'mainnet', 0, 100, 1);
    stubChain(new Set([receive[0].scripthash]));
    const wallet = createMultisigWallet(POLICY, {
      id: IDS.multisig,
      name: 'Vault',
      color: '#222222',
      scanFloor: startingIndexScanFloor(100, 20),
    });
    const result = await scanMultisigWallet(wallet, 'mainnet', {}, { gap: 20, maxIndex: 100 });
    const used = result.wallet.addresses.filter((address) => address.history?.length);
    expect(used.map(({ branch, index }) => [branch, index])).toEqual([[0, 100]]);
    expect(result.transactions.map((tx) => tx.txid)).toEqual([TX]);
    expect(result.wallet.scanComplete).toBe(true);
  });

  it('reads every address of a list on each scan, without gap limit', async () => {
    const addresses = deriveMultisigAddresses(POLICY, 'mainnet', 0, 0, 45).map(
      ({ address, scripthash }) => ({ address, scripthash }),
    );
    const looked = stubChain(new Set([addresses[44].scripthash]));
    const set = createAddressSetWallet(addresses, { id: IDS.list, name: 'List', color: '#333333' });
    const result = await scanAddressSetWallet(
      set,
      'mainnet',
      {},
      {
        gap: 5,
        maxIndex: 10,
        activeOnly: true,
      },
    );
    expect(looked).toHaveLength(45);
    expect(result.wallet.addresses.map((entry) => entry.address)).toEqual(
      addresses.map((entry) => entry.address),
    );
    expect(result.wallet.addresses[44].history).toEqual([{ tx_hash: TX, height: 800_000 }]);
    expect(result.wallet.addresses[0].history).toEqual([]);
    expect(result.wallet.addresses[0]).not.toHaveProperty('path');
    expect(result.wallet.scanComplete).toBe(true);
    expect(result.wallet).not.toHaveProperty('scanLimit');
    expect(result.wallet).not.toHaveProperty('scanGap');
    expect(result.transactions.map((tx) => tx.txid)).toEqual([TX]);
  });
});
