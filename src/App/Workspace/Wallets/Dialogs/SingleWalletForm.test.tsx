// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WalletDialog } from './WalletDialog';
import vectors from '../../../../Core/Workspace/Wallets/testVectors/walletPresetVectors.json';
import type { Wallet } from '../../../../Core/Workspace/Wallets/wallets';

// Synthetic keys from BIP32 test vector 1; addresses from embit (see testVectors/).
const vector = (name: string) => vectors.cases.find((item) => item.name === name)!;

afterEach(cleanup);

function open(onAddMany?: (wallets: Wallet[]) => void) {
  const onAdd = vi.fn();
  const onClose = vi.fn();
  render(
    createElement(WalletDialog, {
      network: 'mainnet',
      addressesPerBranch: 20,
      onAdd,
      onAddMany,
      onClose,
    }),
  );
  return { onAdd, onClose };
}

const field = (name: string) => screen.getByLabelText(name, { exact: false });
const paste = (text: string) =>
  fireEvent.change(field('Extended public key or descriptor'), { target: { value: text } });
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add wallet' }));
const previewed = () =>
  within(screen.getByRole('list', { name: 'First receive addresses' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

it('adds a Bisq 1 segwit key with its script type and scan floor', () => {
  const bisq = vector('bisq-segwit');
  const { onAdd, onClose } = open();
  fireEvent.change(field('Where is this wallet from?'), { target: { value: 'bisq' } });
  expect(screen.getByText(/Account > Wallet info/)).toBeDefined();
  expect((field('Wallet name') as HTMLInputElement).value).toBe('Bisq');
  expect((field('Address type') as HTMLSelectElement).disabled).toBe(true);
  paste(bisq.key);
  fireEvent.click(screen.getByRole('button', { name: 'Preview first receive addresses' }));
  expect(previewed()).toEqual(bisq.receive);
  add();
  expect(onAdd.mock.calls[0][0]).toMatchObject({
    name: 'Bisq',
    key: bisq.key,
    scriptType: 'p2wpkh',
    scanFloor: { receive: 200, change: 200 },
    addresses: [],
  });
  expect(onAdd.mock.calls[0][0].nonStandardKey).toBeUndefined();
  expect(onClose).toHaveBeenCalled();
});

it('warns when the pasted key is not at the chosen account path', () => {
  open();
  fireEvent.change(field('Where is this wallet from?'), { target: { value: 'bisq' } });
  paste(vector('samourai-deposit-84').key);
  expect(screen.getByText(/This key is not at m\/44'\/0'\/1'/)).toBeDefined();
});

it('refuses a key whose encoding contradicts the preset account', () => {
  const { onAdd } = open();
  fireEvent.change(field('Where is this wallet from?'), { target: { value: 'bisq' } });
  fireEvent.change(field('Account'), { target: { value: 'legacy' } });
  paste(vector('bisq-segwit').key);
  add();
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('uses Legacy');
});

it('previews three addresses of a descriptor and stores its key, origin and marker', () => {
  const item = vector('unhardened-steps');
  const { onAdd } = open();
  paste(item.descriptor.split('#')[0]);
  expect(previewed()).toEqual(item.receive);
  expect(screen.getByTestId('descriptor-summary').textContent).toContain(
    'receive m/84h/0h/0h/7/0/*',
  );
  add();
  expect(onAdd.mock.calls[0][0]).toMatchObject({
    key: item.branchKey,
    scriptType: 'p2wpkh',
    origin: { fingerprint: vectors.fingerprint, path: "84'/0'/0'/7" },
    nonStandardKey: true,
  });
});

it('adds a master key only after the direct-branches choice, with the marker', () => {
  const item = vector('electrum-standard');
  const { onAdd } = open();
  fireEvent.change(field('Where is this wallet from?'), { target: { value: 'electrum' } });
  fireEvent.change(field('Account'), { target: { value: 'standard' } });
  paste(item.key);
  add();
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('not an account-level key');
  fireEvent.click(screen.getByRole('checkbox', { name: /derives receive branch 0/ }));
  expect(previewed()).toEqual(item.receive);
  add();
  const wallet = onAdd.mock.calls[0][0];
  expect(wallet).toMatchObject({ key: item.key, scriptType: 'p2pkh', nonStandardKey: true });
  expect(wallet.origin).toBeUndefined();
});

it('adds the Samourai postmix key with nested and legacy change wallets on request', () => {
  const postmix = vector('samourai-postmix');
  const onAddMany = vi.fn();
  const { onAdd } = open(onAddMany);
  fireEvent.change(field('Where is this wallet from?'), { target: { value: 'samourai' } });
  fireEvent.change(field('Account'), { target: { value: 'postmix' } });
  paste(postmix.key);
  fireEvent.click(screen.getByRole('checkbox', { name: /Also add the same key/ }));
  add();
  expect(onAdd).not.toHaveBeenCalled();
  const wallets = onAddMany.mock.calls[0][0] as Wallet[];
  expect(wallets.map((wallet) => [wallet.key, wallet.scriptType])).toEqual([
    [postmix.key, 'p2wpkh'],
    [vector('samourai-postmix-nested').key, 'p2sh-p2wpkh'],
    [vector('samourai-postmix-legacy').key, 'p2pkh'],
  ]);
  expect(new Set(wallets.map((wallet) => wallet.id)).size).toBe(3);
});

it('clears pasted private material at once and refuses multisig', () => {
  const { onAdd } = open();
  paste(
    'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
  );
  expect((field('Extended public key or descriptor') as HTMLTextAreaElement).value).toBe('');
  expect(screen.getByRole('alert').textContent).toContain('private key');
  paste(`wsh(sortedmulti(1,${vector('bisq-legacy').key}/<0;1>/*))`);
  add();
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe(
    'Add a multisig descriptor in the Multisig tab.',
  );
});
