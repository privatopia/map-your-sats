// Keys of the BIP-129 2-of-2 test vector (BSD-2-Clause); see tests/fixtures/multisig/SOURCE.md.
import { describe, expect, it } from 'vitest';
import { addressToScript, addressToScriptHash } from '../../Bitcoin/index';
import type { Transaction } from '../../ChainData';
import { createWorkspace } from '../createWorkspace';
import { validateWorkspace, type Workspace } from '../workspace';
import { computeProvenance } from '../Provenance/provenance';
import { allWalletScripthashes } from '../Provenance/inheritance';
import { carryAcceptedObservations } from '../Session/observationHistory';
import { carryScanMetadata } from './walletActivity';
import { deriveMultisigAddresses, type MultisigPolicy } from './multisig';
import { parseAddressList } from './addressList';
import { buildWalletMatches } from './walletMatches';
import {
  addWalletKind,
  applyWalletKindScan,
  createAddressSetWallet,
  createMultisigWallet,
  removeWalletKind,
  renameBitcoinWallet,
  type WalletKindRecord,
} from './walletKinds';
import { MAX_WORKSPACE_WALLET_ADDRESSES } from './wallets';

const POLICY: MultisigPolicy = {
  scriptType: 'p2wsh',
  threshold: 2,
  sorted: true,
  cosigners: [
    {
      key: 'xpub6FL8FhxNNUVnG64YurPd16AfGyvFLhh7S2uSsDqR3Qfcm6o9jtcMYwh6DvmcBF9qozxNQmTCVvWtxLpKTnhVLN3Pgnu2D3pAoXYFgVyd8Yz',
    },
    {
      key: 'xpub6EebMbEps7ZcV3FYEnddRsvrFWDrt2tiPmCeM7pPXQEmphvq9ZfJ1LWFUDjf3vxCeBuPrfyGrMazWUsYsetrnHatQZVLJH7LsgCjtMqdzgj',
    },
  ],
};
const MULTISIG_ID = '52000000-0000-4000-8000-000000000001';
const LIST_ID = '52000000-0000-4000-8000-000000000002';
const P2WPKH = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const PAYER = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3';
const FUNDING = 'a'.repeat(64);
const INFLOW = 'b'.repeat(64);

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

function multisigRecord(): WalletKindRecord & { kind: 'multisig' } {
  const wallet = createMultisigWallet(POLICY, { id: MULTISIG_ID, name: 'Vault', color: '#8c564b' });
  wallet.addresses = deriveMultisigAddresses(POLICY, 'mainnet', 0, 0, 2);
  return { kind: 'multisig', wallet };
}

function listRecord(): WalletKindRecord & { kind: 'address-list' } {
  return {
    kind: 'address-list',
    wallet: createAddressSetWallet(parseAddressList(P2WPKH, 'mainnet').addresses, {
      id: LIST_ID,
      name: 'Muun',
      color: '#7f7f7f',
    }),
  };
}

function withKinds(): Workspace {
  let workspace = createWorkspace('Kinds', 'mainnet');
  workspace = addWalletKind(workspace, multisigRecord()).workspace;
  return addWalletKind(workspace, listRecord()).workspace;
}

function output(address: string, value: number, n: number) {
  return { value, n, scriptPubKey: { hex: hex(addressToScript(address, 'mainnet')), address } };
}

/** An outside payer funds the vault's first receive address and the address list. */
function inflow(vault: string): Record<string, Transaction> {
  return {
    [FUNDING]: { txid: FUNDING, vin: [{ coinbase: '00' }], vout: [output(PAYER, 100_000, 0)] },
    [INFLOW]: {
      txid: INFLOW,
      vin: [{ txid: FUNDING, vout: 0 }],
      vout: [output(vault, 60_000, 0), output(P2WPKH, 30_000, 1)],
      status: { kind: 'confirmed', blockHeight: 800_000 },
    },
  };
}

describe('adding, renaming and removing multisig and address-list wallets', () => {
  it('adds each kind to its own list and keeps one ID space', () => {
    const workspace = withKinds();
    expect(workspace.wallets.multisig?.map((wallet) => wallet.id)).toEqual([MULTISIG_ID]);
    expect(workspace.wallets.addressSets?.map((wallet) => wallet.id)).toEqual([LIST_ID]);
    expect(() => validateWorkspace(structuredClone(workspace))).not.toThrow();
    expect(addWalletKind(workspace, multisigRecord()).error).toBe(
      'That wallet ID is already in use.',
    );
    const again = multisigRecord();
    again.wallet.id = '52000000-0000-4000-8000-000000000009';
    expect(addWalletKind(workspace, again).error).toBe('That wallet is already in this workspace.');
    const list = listRecord();
    list.wallet.id = '52000000-0000-4000-8000-000000000010';
    expect(addWalletKind(workspace, list).error).toMatch('already in another address list');
  });

  it('counts the new kinds in the workspace address limit', () => {
    const workspace = createWorkspace('Full', 'mainnet');
    workspace.wallets.definitions = [
      {
        id: '52000000-0000-4000-8000-000000000020',
        name: 'Big',
        key: 'x',
        scriptType: 'p2wpkh',
        color: '#000000',
        addresses: Array.from({ length: MAX_WORKSPACE_WALLET_ADDRESSES - 1 }, () => ({
          address: P2WPKH,
          scripthash: addressToScriptHash(P2WPKH, 'mainnet'),
          path: '',
          index: 0,
          branch: 0 as const,
        })),
      },
    ];
    expect(addWalletKind(workspace, multisigRecord()).error).toMatch('wallet address limit');
    expect(addWalletKind(workspace, listRecord()).error).toBeUndefined();
  });

  it('renames any kind and removes a list when its last wallet goes', () => {
    let workspace = withKinds();
    workspace = renameBitcoinWallet(workspace, MULTISIG_ID, 'Family vault');
    expect(workspace.wallets.multisig![0].name).toBe('Family vault');
    expect(renameBitcoinWallet(workspace, MULTISIG_ID, 'Family vault')).toBe(workspace);
    workspace = removeWalletKind(workspace, MULTISIG_ID);
    expect(workspace.wallets).not.toHaveProperty('multisig');
    expect(workspace.wallets.addressSets).toHaveLength(1);
  });

  it('refuses saved multisig addresses that do not derive from the keys', () => {
    const workspace = withKinds();
    const [first, second] = workspace.wallets.multisig![0].addresses;
    workspace.wallets.multisig![0].addresses = [
      { ...first, address: second.address, scripthash: second.scripthash },
      second,
    ];
    workspace.wallets.multisig![0].addresses[1] = { ...second, index: 5, path: 'account/0/5' };
    expect(() => validateWorkspace(structuredClone(workspace))).toThrow('does not match its keys');
  });
});

describe('scans and ownership of multisig and address-list wallets', () => {
  it('merges a scan only into the same wallet, and carries it past an Undo snapshot', () => {
    const before = withKinds();
    const scanned = multisigRecord();
    scanned.wallet.addresses = scanned.wallet.addresses.map((address, index) =>
      index ? address : { ...address, history: [{ tx_hash: INFLOW, height: 800_000 }] },
    );
    scanned.wallet.scannedAt = '2026-12-15T00:00:00.000Z';
    scanned.wallet.scanComplete = true;
    const after = applyWalletKindScan(before, scanned, Object.values(inflow(PAYER)));
    expect(after.wallets.multisig![0].scannedAt).toBe('2026-12-15T00:00:00.000Z');
    expect(after.wallets.multisig![0].addresses[0].history).toHaveLength(1);
    expect(Object.keys(after.chainData.transactions).sort()).toEqual([FUNDING, INFLOW]);
    // A wallet removed meanwhile is not brought back.
    const removed = removeWalletKind(before, MULTISIG_ID);
    expect(applyWalletKindScan(removed, scanned, [])).toBe(removed);
    // An Undo snapshot taken before the scan keeps the scanned addresses.
    const snapshot = carryAcceptedObservations(before, before, after);
    expect(snapshot.wallets.multisig![0].addresses).toBe(after.wallets.multisig![0].addresses);
  });

  it('carries scan state past an Undo snapshot, also when the scanned addresses are unchanged', () => {
    // An Undo snapshot taken while both wallets were partly scanned, with queued transactions.
    const snapshot = withKinds();
    const partial = {
      scannedAt: '2026-12-14T00:00:00.000Z',
      scanComplete: false,
      pendingTransactionIds: [INFLOW],
      historyLimitAddresses: [P2WPKH],
    };
    snapshot.wallets.multisig = [{ ...snapshot.wallets.multisig![0], ...partial }];
    snapshot.wallets.addressSets = [{ ...snapshot.wallets.addressSets![0], ...partial }];
    // A later refresh completes both without new addresses or transactions.
    const before = { ...snapshot, view: { ...snapshot.view } };
    const done = { scannedAt: '2026-12-15T00:00:00.000Z', scanComplete: true };
    const {
      pendingTransactionIds: _p,
      historyLimitAddresses: _h,
      ...vault
    } = snapshot.wallets.multisig[0];
    const {
      pendingTransactionIds: _q,
      historyLimitAddresses: _i,
      ...list
    } = snapshot.wallets.addressSets[0];
    const after = {
      ...before,
      wallets: {
        ...before.wallets,
        multisig: [{ ...vault, ...done, refreshedAt: done.scannedAt }],
        addressSets: [{ ...list, ...done }],
      },
    };
    const carried = carryScanMetadata(carryAcceptedObservations(snapshot, before, after), after);
    for (const wallet of [carried.wallets.multisig![0], carried.wallets.addressSets![0]]) {
      expect(wallet).toMatchObject(done);
      expect(wallet).not.toHaveProperty('pendingTransactionIds');
      expect(wallet).not.toHaveProperty('historyLimitAddresses');
    }
    expect(carried.wallets.multisig![0].refreshedAt).toBe(done.scannedAt);
    expect(carried.wallets.multisig![0].addresses).toBe(snapshot.wallets.multisig[0].addresses);
    expect(carryScanMetadata(carried, after)).toBe(carried);
    // A list that now holds other addresses is another wallet: its state stays with the snapshot.
    const replaced = {
      ...after,
      wallets: {
        ...after.wallets,
        addressSets: [
          {
            ...after.wallets.addressSets[0],
            addresses: parseAddressList(PAYER, 'mainnet').addresses,
          },
        ],
      },
    };
    expect(carryScanMetadata(snapshot, replaced).wallets.addressSets![0]).toBe(
      snapshot.wallets.addressSets[0],
    );
  });

  it('owns their outputs in wallet matches and provenance like a single-key wallet', () => {
    const workspace = withKinds();
    const vault = workspace.wallets.multisig![0].addresses[0].address;
    workspace.chainData.transactions = inflow(vault);
    const own = allWalletScripthashes(workspace);
    expect(own.has(addressToScriptHash(vault, 'mainnet'))).toBe(true);
    expect(own.has(addressToScriptHash(P2WPKH, 'mainnet'))).toBe(true);
    const matches = buildWalletMatches(workspace, [
      { id: `out:${INFLOW}:0`, kind: 'output' },
      { id: `out:${INFLOW}:1`, kind: 'output' },
      { id: `tx:${FUNDING}`, kind: 'transaction', txid: FUNDING },
    ]);
    expect(matches.get(`out:${INFLOW}:0`)?.walletIds).toEqual([MULTISIG_ID]);
    expect(matches.get(`out:${INFLOW}:1`)?.walletIds).toEqual([LIST_ID]);
    expect(matches.has(`tx:${FUNDING}`)).toBe(false);
    // The inflow asks for a sender, which the sender picker offers.
    const provenance = computeProvenance(workspace);
    const work = provenance.worklists.inflows.find((item) => item.transactionId === INFLOW);
    expect(work?.walletIds).toEqual([MULTISIG_ID, LIST_ID].sort());
    expect(work?.missingSender).toBe(true);
  });
});
