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
      ].join('\n'),
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));

  expect(within(rowFor('Savings copy')).getByText('Already in workspace as Savings')).toBeDefined();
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

// The BIP39 test vector for an all-zero seed, and the Bitcoin wiki's WIF and raw key examples.
const seed =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const wif = '5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ';
const rawKey = '0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d';
const PRIVATE_TEXT =
  'This text contains a private key or seed phrase. Nothing was imported or kept.';

function renderBulk(onAdd = vi.fn()) {
  render(
    createElement(BulkWalletImport, {
      network: 'mainnet',
      existingWallets: [],
      canDetect: false,
      onAdd,
    }),
  );
  return onAdd;
}

it.each([
  ['an extended private key', `Savings | ${ypub}\nHot | ${xprv}`],
  ['a descriptor with an extended private key', `Hot | wpkh([d34db33f/84h/0h/0h]${xprv}/0/*)`],
  ['a seed phrase as the wallet name', `Savings | ${ypub}\n${seed} | ${xpub}`],
  ['a WIF key', `Savings | ${ypub}\nPaper;${wif}`],
  ['a raw hex key', `Raw | ${rawKey}`],
])('rejects the whole list and clears it when it holds %s', (_kind, value) => {
  const onAdd = renderBulk();
  const list = screen.getByRole('textbox', { name: 'Wallets' }) as HTMLTextAreaElement;
  fireEvent.change(list, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));
  expect(screen.getByRole('alert').textContent).toBe(PRIVATE_TEXT);
  expect(list.value).toBe('');
  expect(screen.queryByRole('table')).toBeNull();
  expect(onAdd).not.toHaveBeenCalled();
});

it('rejects a BIP329 file with a private descriptor and keeps nothing from it', async () => {
  renderBulk();
  const list = screen.getByRole('textbox', { name: 'Wallets' }) as HTMLTextAreaElement;
  fireEvent.change(list, { target: { value: `Savings | ${ypub}` } });
  const content = [
    JSON.stringify({ type: 'xpub', ref: ypub, label: 'From Sparrow' }),
    JSON.stringify({ type: 'xpub', ref: `wpkh(${xprv}/0/*)`, label: 'Hot' }),
  ].join('\n');
  fireEvent.change(screen.getByTestId('bulk-wallet-file'), {
    target: { files: [new File([content], 'labels.jsonl')] },
  });
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'This file contains a private key or seed phrase. Nothing was imported or kept.',
    ),
  );
  expect(list.value).toBe('');
  expect(screen.queryByDisplayValue('From Sparrow')).toBeNull();
});

it('keeps a BIP329 file whose notes are long lowercase prose', async () => {
  renderBulk();
  const content = [
    JSON.stringify({ type: 'xpub', ref: ypub, label: 'From Sparrow' }),
    JSON.stringify({
      type: 'tx',
      ref: 'b'.repeat(64),
      label: 'paid the plumber for the kitchen sink repair after the leak last winter',
    }),
  ].join('\n');
  fireEvent.change(screen.getByTestId('bulk-wallet-file'), {
    target: { files: [new File([content], 'labels.jsonl')] },
  });
  await waitFor(() => expect(screen.getByDisplayValue('From Sparrow')).toBeDefined());
  expect(screen.queryByRole('alert')).toBeNull();
});

it('rejects a BIP329 file with a seed phrase inside a note', async () => {
  renderBulk();
  const content = [
    JSON.stringify({ type: 'xpub', ref: ypub, label: 'From Sparrow' }),
    JSON.stringify({ type: 'tx', ref: 'b'.repeat(64), label: `Backup words: ${seed}` }),
  ].join('\n');
  fireEvent.change(screen.getByTestId('bulk-wallet-file'), {
    target: { files: [new File([content], 'labels.jsonl')] },
  });
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'This file contains a private key or seed phrase. Nothing was imported or kept.',
    ),
  );
  expect(screen.queryByDisplayValue('From Sparrow')).toBeNull();
});

it('refuses to add a wallet whose edited name is a seed phrase', () => {
  const onAdd = renderBulk();
  fireEvent.change(screen.getByRole('textbox', { name: 'Wallets' }), {
    target: { value: `Nested | ${ypub}` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review wallets' }));
  fireEvent.change(screen.getByDisplayValue('Nested'), { target: { value: seed } });
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 wallet' }));
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toMatch(/wallet name contains a private key/);
  expect(screen.queryByDisplayValue(seed)).toBeNull();
  expect((screen.getByRole('textbox', { name: 'Wallets' }) as HTMLTextAreaElement).value).toBe('');
});

it('refuses an oversized label file without reading it', async () => {
  renderBulk();
  const file = new File(['{}'], 'labels.jsonl');
  Object.defineProperty(file, 'size', { value: 6_000_000 });
  const text = vi.spyOn(file, 'text');
  fireEvent.change(screen.getByTestId('bulk-wallet-file'), { target: { files: [file] } });
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('The label file exceeds 5 MB.'),
  );
  expect(text).not.toHaveBeenCalled();
});
