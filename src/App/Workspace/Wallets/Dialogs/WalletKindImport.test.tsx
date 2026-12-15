// @vitest-environment jsdom
// Synthetic files over the BIP-129 2-of-2 test vector keys; see tests/fixtures/multisig/SOURCE.md.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MultisigWalletImport } from './MultisigWalletImport';
import { AddressListWalletImport } from './AddressListWalletImport';
import { setLocale } from '../../../i18n';
import { walletKindTranslations } from '../../../walletKindTranslations';
import { MULTISIG_IMPORT_NOTE_MESSAGES } from '../../../../Core/Workspace/Wallets/multisigImport';
import { ADDRESS_LIST_REJECTION_MESSAGES } from '../../../../Core/Workspace/Wallets/addressList';

afterEach(() => {
  cleanup();
  setLocale('en');
});

const fixture = (name: string) => readFileSync(`tests/fixtures/multisig/${name}`, 'utf8');
const FIRST = 'bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej';

it('previews a multisig file and adds its policy under the file name', () => {
  const onAdd = vi.fn((_wallet: unknown) => undefined);
  render(createElement(MultisigWalletImport, { network: 'mainnet', onAdd }));
  const add = screen.getByRole('button', { name: 'Add multisig wallet' });
  expect(add).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('Multisig descriptor or wallet file'), {
    target: { value: fixture('multisig-coldcard-p2wsh.txt') },
  });
  expect(screen.getByText('2 of 2 · Native SegWit multisig (P2WSH)')).toBeTruthy();
  expect(screen.getByText(FIRST)).toBeTruthy();
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'SyntheticVault',
      policy: expect.objectContaining({ scriptType: 'p2wsh', threshold: 2, sorted: true }),
    }),
  );
});

it('asks for the threshold of bare Electrum keys and refuses private keys', () => {
  render(createElement(MultisigWalletImport, { network: 'mainnet', onAdd: () => undefined }));
  const keys = fixture('multisig-electrum-2of2-zpub.txt')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .slice(0, 2)
    .join('\n');
  const field = screen.getByLabelText('Multisig descriptor or wallet file');
  fireEvent.change(field, { target: { value: keys } });
  expect(screen.getByRole('alert').textContent).toMatch(/how many signatures/);
  fireEvent.change(screen.getByLabelText('Signatures required'), { target: { value: '2' } });
  expect(
    screen.getByText('bc1qvzezdcv6vs5h45ugkavp896e0nde5c5lg5h0fwe2xyfhnpkxq6gq7pnwlc'),
  ).toBeTruthy();
  fireEvent.change(field, {
    target: {
      value:
        'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
    },
  });
  expect(screen.getByRole('alert').textContent).toMatch(/extended private key/);
  fireEvent.click(screen.getByRole('button', { name: 'Clear the text' }));
  expect((field as HTMLTextAreaElement).value).toBe('');
});

it('adds an address list with its count and the entries left out', () => {
  const onAdd = vi.fn((_wallet: unknown) => undefined);
  render(createElement(AddressListWalletImport, { network: 'mainnet', onAdd }));
  fireEvent.change(screen.getByLabelText('Wallet name'), { target: { value: 'Muun' } });
  fireEvent.change(screen.getByLabelText('Addresses'), {
    target: { value: `${fixture('address-list-sample.txt').trim()}\nnot-an-address` },
  });
  expect(screen.getByText('3 addresses found.')).toBeTruthy();
  expect(screen.getByText('Line 5: not a Bitcoin address')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add address list' }));
  expect(onAdd).toHaveBeenCalledWith({
    name: 'Muun',
    addresses: expect.arrayContaining([expect.objectContaining({ address: FIRST })]),
  });
});

it('has German for every text of both forms and the parser messages', async () => {
  const { MultisigImportError } = await import('../../../../Core/Workspace/Wallets/multisigImport');
  const { AddressListError } = await import('../../../../Core/Workspace/Wallets/addressList');
  const texts = new Set<string>([
    ...Object.values(MULTISIG_IMPORT_NOTE_MESSAGES),
    ...Object.values(ADDRESS_LIST_REJECTION_MESSAGES),
  ]);
  for (const code of [
    'extended-private-key',
    'wif',
    'seed',
    'raw-hex-key',
    'too-long',
    'empty',
    'unrecognized',
    'checksum',
    'script-unsupported',
    'key-invalid',
    'key-network',
    'key-duplicate',
    'path-missing',
    'path-unsupported',
    'path-mixed',
    'threshold',
    'too-many-keys',
    'descriptors-differ',
    'receive-missing',
    'bsms-version',
    'bsms-restrictions',
    'first-address-mismatch',
    'format-missing',
    'threshold-needed',
    'script-type-mixed',
    'network-mismatch',
    'quorum-mismatch',
    'starting-index-unsupported',
  ] as const)
    texts.add(new MultisigImportError(code).message);
  for (const code of [
    'extended-private-key',
    'wif',
    'seed',
    'raw-hex-key',
    'too-long',
    'empty',
    'no-addresses',
    'too-many',
  ] as const)
    texts.add(new AddressListError(code).message);
  for (const file of ['MultisigWalletImport.tsx', 'AddressListWalletImport.tsx']) {
    const source = readFileSync(`src/App/Workspace/Wallets/Dialogs/${file}`, 'utf8');
    for (const call of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)+)'/g)) texts.add(call[1]);
    for (const label of source.matchAll(/^\s+'?[\w-]+'?: '([^']+ \([A-Z0-9-]+\))',$/gm))
      texts.add(label[1]);
  }
  const known = new Set([
    ...Object.keys(walletKindTranslations),
    // Shared with the Liquid and single-key wallet forms.
    'Wallet name',
    'Enter a wallet name.',
    'Script type',
  ]);
  expect(texts.size).toBeGreaterThan(60);
  expect([...texts].filter((text) => !known.has(text))).toEqual([]);
});
