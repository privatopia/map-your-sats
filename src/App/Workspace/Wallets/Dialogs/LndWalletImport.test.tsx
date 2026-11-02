// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HDKey } from '@scure/bip32';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { WalletDialog } from './WalletDialog';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { validateWorkspace } from '../../../../Core/Workspace/workspace';
import { deriveWalletAddresses } from '../../../../Core/Workspace/Wallets/walletDerivation';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

// Synthetic accounts from a public all-sevens seed, shaped like lncli output.
const root = HDKey.fromMasterSeed(new Uint8Array(32).fill(7));
const base58 = base58check(sha256);
function accountKey(path: string, version: number): string {
  const bytes = base58.decode(root.derive(path).publicExtendedKey);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(0, version);
  return base58.encode(bytes);
}
const YPUB = 0x049d7cb2,
  ZPUB = 0x04b24746,
  XPUB = 0x0488b21e,
  VPUB = 0x045f1cf6;
const entry = (path: string, type: string, version: number, counts = [0, 0]) => ({
  name: 'default',
  address_type: type,
  extended_public_key: accountKey(path, version),
  master_key_fingerprint: null,
  derivation_path: path,
  external_key_count: counts[0],
  internal_key_count: counts[1],
  watch_only: false,
});
const exportJson = JSON.stringify({
  accounts: [
    entry("m/49'/0'/0'", 'HYBRID_NESTED_WITNESS_PUBKEY_HASH', YPUB, [4, 9]),
    entry("m/84'/0'/0'", 'WITNESS_PUBKEY_HASH', ZPUB, [300, 120]),
    entry("m/86'/0'/0'", 'TAPROOT_PUBKEY', XPUB, [0, 45]),
    { ...entry("m/1017'/0'/0'", 'WITNESS_PUBKEY_HASH', XPUB), name: 'act:0' },
  ],
});

afterEach(() => cleanup());

function openLnd(existingWallets: Wallet[] = [], addressesPerBranch = 200) {
  const onAddMany = vi.fn();
  const onClose = vi.fn();
  render(
    createElement(WalletDialog, {
      network: 'mainnet',
      existingWallets,
      addressesPerBranch,
      onAdd: vi.fn(),
      onAddMany,
      onClose,
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: /LND/ }));
  return { onAddMany, onClose };
}

it('imports an Umbrel account list as grouped wallets that a workspace accepts and scans', () => {
  const { onAddMany, onClose } = openLnd();
  fireEvent.change(screen.getByRole('textbox', { name: /accounts list/ }), {
    target: { value: exportJson },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  const table = screen.getByRole('table', { name: 'Accounts to add' });
  expect(within(table).getAllByRole('checkbox')).toHaveLength(3);
  expect(screen.getByText("m/1017'/0'/0'")).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Add 3 wallets' }));
  const added: Wallet[] = onAddMany.mock.calls[0][0];
  expect(onClose).toHaveBeenCalled();
  expect(added.map((wallet) => wallet.name)).toEqual([
    'Umbrel LND · nested',
    'Umbrel LND · segwit',
    'Umbrel LND · taproot',
  ]);
  expect(added[0]).toMatchObject({
    scriptType: 'p2sh-p2wpkh',
    changeScriptType: 'p2wpkh',
    scanFloor: { receive: 104, change: 109 },
  });
  expect(added[1].scanFloor).toEqual({ receive: 400, change: 220 });
  expect(new Set(added.map((wallet) => wallet.color)).size).toBe(1);
  // The created definitions pass workspace validation with derived hybrid change.
  const workspace = createWorkspace('Public LND fixture', 'mainnet');
  workspace.wallets.definitions = added.map((wallet) => ({
    ...wallet,
    addresses: [
      ...deriveWalletAddresses(wallet, 'mainnet', 0, 0, 1),
      ...deriveWalletAddresses(wallet, 'mainnet', 1, 0, 1),
    ],
  }));
  const validated = validateWorkspace(workspace);
  expect(validated.wallets.definitions[0].addresses[1].address).toMatch(/^bc1q/);
});

it('lets the user deselect accounts and marks wallets already in the workspace', () => {
  const nested = {
    id: '60000000-0000-4000-8000-000000000001',
    name: 'My LND nested',
    key: accountKey("m/49'/0'/0'", YPUB),
    scriptType: 'p2sh-p2wpkh' as const,
    changeScriptType: 'p2wpkh' as const,
    color: '#8e5cd9',
    addresses: [],
  };
  const { onAddMany } = openLnd([nested]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Node' } });
  fireEvent.change(screen.getByRole('textbox', { name: /accounts list/ }), {
    target: { value: exportJson },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  expect(screen.getByRole('checkbox', { name: 'Add Node · nested' })).toHaveProperty(
    'disabled',
    true,
  );
  expect(screen.getByText(/My LND nested/)).toBeDefined();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Add Node · taproot' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 wallet' }));
  expect(onAddMany.mock.calls[0][0].map((wallet: Wallet) => wallet.name)).toEqual([
    'Node · segwit',
  ]);
});

it('rejects a testnet node export in a mainnet workspace', () => {
  const { onAddMany } = openLnd();
  fireEvent.change(screen.getByRole('textbox', { name: /accounts list/ }), {
    target: {
      value: JSON.stringify({
        accounts: [entry("m/84'/1'/0'", 'WITNESS_PUBKEY_HASH', VPUB)],
      }),
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  expect(screen.getByRole('alert').textContent).toMatch(/Nothing was imported/);
  expect(screen.queryByRole('table')).toBeNull();
  expect(onAddMany).not.toHaveBeenCalled();
});

it('clears pasted text that contains a private key', () => {
  openLnd();
  const box = screen.getByRole('textbox', { name: /accounts list/ }) as HTMLTextAreaElement;
  const leaked = JSON.stringify({
    accounts: [
      {
        ...entry("m/84'/0'/0'", 'WITNESS_PUBKEY_HASH', ZPUB),
        extended_public_key: root.derive("m/84'/0'/0'").privateExtendedKey,
      },
    ],
  });
  fireEvent.change(box, { target: { value: leaked } });
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  expect(screen.getByRole('alert').textContent).toMatch(/private key/);
  expect(box.value).toBe('');
});

it('loads the account list from a file', async () => {
  openLnd();
  const file = new File([exportJson], 'accounts.json');
  fireEvent.change(screen.getByTestId('lnd-accounts-file'), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole('table', { name: 'Accounts to add' })).toBeDefined());
});

it('refuses an oversized account list file without reading it', async () => {
  const { onAddMany } = openLnd();
  const file = new File([exportJson], 'accounts.json');
  Object.defineProperty(file, 'size', { value: 6_000_000 });
  const text = vi.spyOn(file, 'text');
  fireEvent.change(screen.getByTestId('lnd-accounts-file'), { target: { files: [file] } });
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('The account list exceeds 5 MB.'),
  );
  expect(text).not.toHaveBeenCalled();
  expect(screen.queryByRole('table')).toBeNull();
  expect(onAddMany).not.toHaveBeenCalled();
});

it('adds manually entered account keys with the hybrid m/49 option', () => {
  const { onAddMany } = openLnd();
  fireEvent.click(screen.getByRole('radio', { name: 'Account keys' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Nested SegWit account key/ }), {
    target: { value: accountKey("m/49'/0'/0'", YPUB) },
  });
  fireEvent.change(screen.getByRole('textbox', { name: /Taproot account key/ }), {
    target: { value: accountKey("m/86'/0'/0'", XPUB) },
  });
  expect(screen.getByRole('checkbox', { name: /Hybrid/ })).toHaveProperty('checked', true);
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 2 wallets' }));
  const added: Wallet[] = onAddMany.mock.calls[0][0];
  expect(added[0]).toMatchObject({ scriptType: 'p2sh-p2wpkh', changeScriptType: 'p2wpkh' });
  expect(added[0]).not.toHaveProperty('scanFloor');
  expect(added[1]).toMatchObject({ scriptType: 'p2tr' });
});

it('counts manual keys at the session addresses per branch against the workspace limit', () => {
  const crowded = {
    id: '60000000-0000-4000-8000-000000000002',
    name: 'Large wallet',
    key: accountKey("m/84'/0'/5'", ZPUB),
    scriptType: 'p2wpkh' as const,
    color: '#8e5cd9',
    addresses: Array.from({ length: 49_700 }),
  } as unknown as Wallet;
  const { onAddMany } = openLnd([crowded], 200);
  fireEvent.click(screen.getByRole('radio', { name: 'Account keys' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Taproot account key/ }), {
    target: { value: accountKey("m/86'/0'/0'", XPUB) },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
  // Two branches of 200 addresses do not fit in the remaining 300.
  expect(screen.getByRole('alert').textContent).toMatch(/up to 400 addresses.*room for 300/);
  const add = screen.getByRole('button', { name: 'Add 1 wallet' });
  expect(add).toHaveProperty('disabled', true);
  fireEvent.click(add);
  expect(onAddMany).not.toHaveBeenCalled();
});
