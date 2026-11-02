// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { BulkWalletImport } from './BulkWalletImport';
import { WalletDialog } from './WalletDialog';
import { PUBLIC_ZPUB } from '../../../../../tests/fixtures/bitcoin';
import { deriveAddresses } from '../../../../Core/Workspace/Wallets/walletDerivation';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

// Public SLIP132/BIP49/BIP86 vectors, as in walletDerivation.test.ts.
const xpub =
  'xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj';
const quietXpub =
  'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ';
const ypub =
  'ypub6Ww3ibxVfGzLrAH1PNcjyAWenMTbbAosGNB6VvmSEgytSER9azLDWCxoJwW7Ke7icmizBMXrzBx9979FfaHxHcrArf3zbeJJJUZPf663zsP';
const xprv =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
const base58 = base58check(sha256);
const zpubAsXpub = (() => {
  const bytes = base58.decode(PUBLIC_ZPUB);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(0, 0x0488b21e);
  return base58.encode(bytes);
})();
const savings: Wallet = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Savings',
  key: PUBLIC_ZPUB,
  scriptType: 'p2wpkh',
  color: '#f7931a',
  addresses: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function rowFor(name: string) {
  return screen.getByDisplayValue(name).closest('tr')!;
}

it('previews pasted wallets, detects types, skips duplicates and adds the selected rows', async () => {
  const used = new Set(
    (['p2tr', 'p2pkh'] as const).map(
      (type) => deriveAddresses(xpub, 'mainnet', type, 0, 0, 1)[0].scripthash,
    ),
  );
  const lookup = vi.fn(async (_network: string, hash: string) =>
    used.has(hash) ? [{ tx_hash: 'a'.repeat(64), height: 1 }] : [],
  );
  const onAdd = vi.fn();
  render(
    createElement(BulkWalletImport, {
      network: 'mainnet',
      existingWallets: [savings],
      canDetect: true,
      lookup,
      onAdd,
    }),
  );
  const list = screen.getByRole('textbox', { name: 'Wallets' });
  fireEvent.change(list, {
    target: {
      value: [
        '# exported from my notes',
        `Savings copy | ${zpubAsXpub}`,
        `Nested\t${ypub}`,
        `Vault;${xpub}`,
        `Empty | ${quietXpub}`,
        `Hot | ${xprv}`,
      ].join('\n'),
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));

  expect(within(rowFor('Savings copy')).getByText('Already in workspace as Savings')).toBeDefined();
  expect(screen.getByText('Private key rejected · not kept')).toBeDefined();
  expect(screen.queryByText(new RegExp(xprv.slice(0, 20)))).toBeNull();
  await waitFor(() =>
    expect(
      within(rowFor('Vault')).getByText('Several types have activity · choose one'),
    ).toBeDefined(),
  );
  await waitFor(() =>
    expect(within(rowFor('Empty')).getByText('No activity found · choose a type')).toBeDefined(),
  );
  expect(lookup.mock.calls.length).toBeLessThanOrEqual(24);
  expect(within(rowFor('Nested')).getByText('Ready')).toBeDefined();
  expect((within(rowFor('Savings copy')).getByRole('checkbox') as HTMLInputElement).checked).toBe(
    false,
  );

  fireEvent.change(screen.getByRole('combobox', { name: 'Type for Vault' }), {
    target: { value: 'p2tr' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Type for Empty' }), {
    target: { value: 'p2wpkh' },
  });
  fireEvent.change(screen.getByDisplayValue('Empty'), { target: { value: 'Cold' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Add Nested' }));
  expect(within(rowFor('Vault')).getByText(/bc1p/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Add 2 wallets' }));

  expect(onAdd).toHaveBeenCalledTimes(1);
  expect(
    onAdd.mock.calls[0][0].map((wallet: Wallet) => [wallet.name, wallet.key, wallet.scriptType]),
  ).toEqual([
    ['Vault', xpub, 'p2tr'],
    ['Cold', quietXpub, 'p2wpkh'],
  ]);

  fireEvent.click(screen.getByRole('button', { name: 'Edit list' }));
  expect(
    (screen.getByRole('textbox', { name: 'Wallets' }) as HTMLTextAreaElement).value,
  ).not.toContain(xprv);
});

it('lets the user pick a type when activity cannot be checked', () => {
  const lookup = vi.fn();
  render(
    createElement(BulkWalletImport, {
      network: 'mainnet',
      existingWallets: [],
      canDetect: false,
      lookup,
      onAdd: vi.fn(),
    }),
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Wallets' }), {
    target: { value: `Vault | ${xpub}` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));
  expect(screen.getByText('Choose a type')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Add 0 wallets' })).toHaveProperty('disabled', true);
  expect(lookup).not.toHaveBeenCalled();
});

it('loads BIP329 public key records as wallets', async () => {
  render(
    createElement(BulkWalletImport, {
      network: 'mainnet',
      existingWallets: [],
      canDetect: false,
      onAdd: vi.fn(),
    }),
  );
  const content = [
    JSON.stringify({ type: 'xpub', ref: ypub, label: 'From Sparrow' }),
    JSON.stringify({ type: 'tx', ref: 'b'.repeat(64), label: 'Rent' }),
  ].join('\n');
  const file = new File([content], 'labels.jsonl');
  fireEvent.change(screen.getByTestId('bulk-wallet-file'), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByDisplayValue('From Sparrow')).toBeDefined());
  expect(screen.getByText('1 non-wallet records skipped.')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Add 1 wallet' })).toHaveProperty('disabled', false);
});

it('switches the add-wallet dialog to several wallets', () => {
  const onAddMany = vi.fn();
  const onClose = vi.fn();
  render(
    createElement(WalletDialog, {
      network: 'mainnet',
      existingWallets: [],
      addressesPerBranch: 200,
      onAdd: vi.fn(),
      onAddMany,
      onClose,
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Several wallets' }));
  expect(screen.getByRole('dialog', { name: 'Add wallets' })).toBeDefined();
  fireEvent.change(screen.getByRole('textbox', { name: 'Wallets' }), {
    target: { value: `Nested | ${ypub}` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 wallet' }));
  expect(onAddMany.mock.calls[0][0][0]).toMatchObject({
    name: 'Nested',
    scriptType: 'p2sh-p2wpkh',
  });
  expect(onClose).toHaveBeenCalled();
});

it('adds a hybrid LND row with native change when the user picks that type', () => {
  const onAdd = vi.fn();
  render(
    createElement(BulkWalletImport, {
      network: 'mainnet',
      existingWallets: [],
      canDetect: false,
      onAdd,
    }),
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Wallets' }), {
    target: { value: `Umbrel | ${ypub}` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));
  const type = within(rowFor('Umbrel')).getByRole('combobox');
  const hybrid = within(type).getByRole('option', { name: /LND/ }) as HTMLOptionElement;
  fireEvent.change(type, { target: { value: hybrid.value } });
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 wallet' }));
  expect(onAdd.mock.calls[0][0][0]).toMatchObject({
    name: 'Umbrel',
    key: ypub,
    scriptType: 'p2sh-p2wpkh',
    changeScriptType: 'p2wpkh',
  });
});
