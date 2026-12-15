import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { payments } from 'bitcoinjs-lib';
import plans from '../../../../tests/fixtures/kassiber/descriptors/plans.json';
import vectors from './testVectors/walletPresetVectors.json';
import {
  descriptorWalletFields,
  looksLikeDescriptor,
  MAX_WALLET_DESCRIPTOR_LENGTH,
  parseWalletDescriptor,
  WalletDescriptorError,
  type WalletDescriptorErrorCode,
} from './descriptorImport';
import { deriveWalletAddresses } from './walletDerivation';
import { assertKeyOrigin } from './wallets';
import type { Network } from '../../Bitcoin';

// Synthetic keys only: Kassiber's published descriptor vectors (tests/fixtures/kassiber) and
// keys from BIP32 test vector 1 generated with embit (testVectors/).
const KASSIBER_XPUB =
  'xpub6CFtfy4QXsEUW5CtgE7mZe1Lvs15Yw7ctjdyaDRy89JdhtyM1wFf8uY2BdyJ3JmAFfrHdw77hEit1ebVXxB2dytGAvq9mmQJ2c83G1q8P7A';
const byName = (name: string) => vectors.cases.find((item) => item.name === name)!;

function errorCode(text: string, network: Network = 'mainnet'): WalletDescriptorErrorCode {
  try {
    parseWalletDescriptor(text, network);
  } catch (cause) {
    expect(cause).toBeInstanceOf(WalletDescriptorError);
    const error = cause as WalletDescriptorError;
    // Messages never repeat the input.
    for (const fragment of text.match(/[1-9A-HJ-NP-Za-km-z]{20,}/g) ?? [])
      expect(error.message).not.toContain(fragment.slice(0, 20));
    return error.code;
  }
  throw new Error('Expected the descriptor to be refused.');
}

function addresses(text: string, network: Network, branch: 0 | 1, count: number): string[] {
  const parsed = parseWalletDescriptor(text, network);
  return deriveWalletAddresses(descriptorWalletFields(parsed), network, branch, 0, count).map(
    (item) => item.address,
  );
}

describe('Kassiber single-signature descriptor vectors', () => {
  it.each(plans.accepted)(
    'derives the receive and change addresses of $name',
    ({ text, network, receive, change }) => {
      const net = network as Network;
      expect(addresses(text, net, 0, receive.length)).toEqual(receive);
      expect(addresses(text, net, 1, change.length)).toEqual(change);
    },
  );

  it('reads the multipath form, the pair and the lone receive descriptor as one wallet', () => {
    const texts = (['wpkh-multipath', 'wpkh-pair', 'wpkh', 'checksum-correct'] as const).map(
      (name) => plans.accepted.find((item) => item.name === name)!.text,
    );
    const canonical = texts.map((text) => parseWalletDescriptor(text, 'mainnet').text);
    expect(new Set(canonical).size).toBe(1);
    expect(canonical[0]).toMatch(
      /^wpkh\(\[4ba43603\/84h\/0h\/0h\]xpub[^/]+\/<0;1>\/\*\)#[a-z0-9]{8}$/,
    );
    expect(
      parseWalletDescriptor(
        plans.accepted.find((item) => item.name === 'origin-hardened-apostrophe')!.text,
        'mainnet',
      ).text,
    ).toBe(canonical[0]);
  });

  it('reads a Sparrow text export with a comment and receive and change labels', () => {
    const { text, addresses: expected } = plans.sparrowText;
    expect(looksLikeDescriptor(text)).toBe(true);
    const receive = expected.filter((item) => item.branch === 'receive');
    const change = expected.filter((item) => item.branch === 'change');
    expect(addresses(text, 'mainnet', 0, receive.length)).toEqual(receive.map((a) => a.address));
    expect(addresses(text, 'mainnet', 1, change.length)).toEqual(change.map((a) => a.address));
  });

  it.each(plans.rejected)('refuses $name', ({ name, text }) => {
    const expected: Record<string, WalletDescriptorErrorCode> = {
      'plan-pkh-fixed': 'not-ranged',
      'plan-wpkh-fixed': 'not-ranged',
      'plan-static-key': 'unsupported-key',
      'plan-static-xonly-tr': 'unsupported-key',
      'plan-tr-script-tree': 'unsupported-script',
      'plan-wsh-multi-multipath': 'multisig',
      'plan-wsh-sortedmulti-multipath': 'multisig',
      'plan-sh-wsh-sortedmulti-multipath': 'multisig',
      'plan-sh-multi-multipath': 'multisig',
      'plan-checksum-invalid-ignored': 'checksum',
    };
    expect(errorCode(text)).toBe(expected[name] ?? 'private-key');
  });
});

describe('descriptor parsing', () => {
  const origin = '[4ba43603/84h/0h/0h]';
  const wpkh = (suffix: string, prefix = origin) => `wpkh(${prefix}${KASSIBER_XPUB}${suffix})`;

  it('writes the same checksums as an independent implementation', () => {
    for (const item of vectors.cases)
      expect(parseWalletDescriptor(item.descriptor, item.network as Network).text).toBe(
        item.descriptor,
      );
  });

  it('reports script type, origin, path and depth', () => {
    const parsed = parseWalletDescriptor(wpkh('/<0;1>/*'), 'mainnet');
    expect(parsed).toMatchObject({
      scriptType: 'p2wpkh',
      origin: { fingerprint: '4ba43603', path: '84h/0h/0h' },
      key: KASSIBER_XPUB,
      steps: [],
      walletKey: KASSIBER_XPUB,
      depth: 3,
      path: 'm/84h/0h/0h',
    });
    const withoutOrigin = parseWalletDescriptor(wpkh('/<0;1>/*', ''), 'mainnet');
    expect(withoutOrigin.origin).toBeUndefined();
    expect(withoutOrigin.path).toBeUndefined();
    expect(parseWalletDescriptor(`sh(${wpkh('/<0;1>/*')})`, 'mainnet').scriptType).toBe(
      'p2sh-p2wpkh',
    );
  });

  it('derives unhardened steps after the key into the wallet key', () => {
    const item = byName('unhardened-steps');
    const parsed = parseWalletDescriptor(item.descriptor, 'mainnet');
    expect(parsed.steps).toEqual([7]);
    expect(parsed.walletKey).toBe(item.branchKey);
    expect(parsed.depth).toBe(4);
    expect(parsed.path).toBe('m/84h/0h/0h/7');
    expect(addresses(item.descriptor, 'mainnet', 0, 3)).toEqual(item.receive);
    expect(addresses(item.descriptor, 'mainnet', 1, 3)).toEqual(item.change);
  });

  it('accepts a master key with its own fingerprint as origin and checks it', () => {
    const item = byName('electrum-standard');
    const parsed = parseWalletDescriptor(item.descriptor, 'mainnet');
    expect(parsed.depth).toBe(0);
    expect(parsed.path).toBe('m');
    expect(errorCode(item.descriptor.replace(/\[[0-9a-f]{8}\]/, '[00000000]').split('#')[0])).toBe(
      'origin-mismatch',
    );
  });

  it('refuses an origin that does not match the key depth or index', () => {
    expect(errorCode(wpkh('/<0;1>/*', '[4ba43603/84h/0h/1h]'))).toBe('origin-mismatch');
    expect(errorCode(wpkh('/<0;1>/*', '[4ba43603/84h/0h]'))).toBe('origin-mismatch');
    expect(errorCode(wpkh('/<0;1>/*', '[4ba43603/84h/0h/0]'))).toBe('origin-mismatch');
  });

  it('refuses hardened steps, hardened wildcards and other branches', () => {
    expect(errorCode(wpkh('/1h/<0;1>/*'))).toBe('hardened-step');
    expect(errorCode(wpkh("/0/*'"))).toBe('hardened-step');
    expect(errorCode(wpkh('/0h/*'))).toBe('hardened-step');
    expect(errorCode(wpkh('/<0;2>/*'))).toBe('unsupported-branches');
    expect(errorCode(wpkh('/<1;0>/*'))).toBe('unsupported-branches');
    expect(errorCode(wpkh('/2/*'))).toBe('unsupported-branches');
    expect(errorCode(wpkh('/<0;1>/<0;1>/*'))).toBe('unsupported-branches');
    expect(errorCode(wpkh('/1/*'))).toBe('pair-mismatch');
    expect(errorCode(wpkh('/*'))).toBe('unsupported-branches');
    expect(errorCode(`${wpkh('/0/*')}\n${wpkh('/1/*', '')}`)).toBe('pair-mismatch');
    expect(errorCode(`${wpkh('/0/*')}\n${wpkh('/0/*')}`)).toBe('pair-mismatch');
    expect(errorCode(`${wpkh('/0/*')}\n${wpkh('/1/*')}\n${wpkh('/1/*')}`)).toBe('not-descriptor');
  });

  it('checks the network and the key encoding against the script type', () => {
    const testnet = byName('bisq-segwit-testnet');
    expect(() => parseWalletDescriptor(testnet.descriptor, 'mainnet')).toThrow('belongs to');
    expect(parseWalletDescriptor(testnet.descriptor, 'testnet4').walletKey).toMatch(/^tpub/);
    const zpub = byName('bisq-segwit').key;
    expect(parseWalletDescriptor(`wpkh(${zpub}/<0;1>/*)`, 'mainnet').walletKey).toBe(zpub);
    expect(errorCode(`pkh(${zpub}/<0;1>/*)`)).toBe('script-mismatch');
    expect(errorCode(`wpkh(${zpub.slice(0, -1)}1/<0;1>/*)`)).toBe('invalid-key');
  });

  it('refuses unsupported scripts, junk and oversize text', () => {
    expect(errorCode(`combo(${KASSIBER_XPUB}/<0;1>/*)`)).toBe('unsupported-script');
    expect(errorCode(`addr(bc1qe0g7q5f92pqjy3jfaana4qyzs5y9d2vrdx64ff)`)).toBe(
      'unsupported-script',
    );
    expect(errorCode(`wpkh(${KASSIBER_XPUB}/<0;1>/*`)).toBe('unsupported-script');
    expect(errorCode(`[4ba43603]${KASSIBER_XPUB}/<0;1>/*`)).toBe('not-descriptor');
    expect(errorCode('')).toBe('not-descriptor');
    expect(errorCode(`# ${'x'.repeat(2_100)}\n${wpkh('/<0;1>/*')}`)).toBe('too-long');
    expect(MAX_WALLET_DESCRIPTOR_LENGTH).toBeGreaterThan(
      parseWalletDescriptor(byName('unhardened-steps').descriptor, 'mainnet').text.length,
    );
  });

  it('sets wallet fields: key, origin in W0 form and the marker for non-account keys', () => {
    const account = byName('bisq-segwit');
    expect(descriptorWalletFields(parseWalletDescriptor(account.descriptor, 'mainnet'))).toEqual({
      key: parseWalletDescriptor(account.descriptor, 'mainnet').key,
      scriptType: 'p2wpkh',
      origin: { fingerprint: vectors.fingerprint, path: "44'/0'/1'" },
    });
    const steps = byName('unhardened-steps');
    const stepFields = descriptorWalletFields(parseWalletDescriptor(steps.descriptor, 'mainnet'));
    expect(stepFields).toEqual({
      key: steps.branchKey,
      scriptType: 'p2wpkh',
      origin: { fingerprint: vectors.fingerprint, path: "84'/0'/0'/7" },
      nonStandardKey: true,
    });
    expect(() => assertKeyOrigin(stepFields.origin!, stepFields.key, 'mainnet')).not.toThrow();
    const root = byName('unhardened-steps-root');
    const rootFields = descriptorWalletFields(parseWalletDescriptor(root.descriptor, 'testnet4'));
    expect(rootFields.origin).toEqual({ fingerprint: vectors.fingerprint, path: '0/5' });
    expect(() => assertKeyOrigin(rootFields.origin!, rootFields.key, 'testnet4')).not.toThrow();
    const item = byName('electrum-standard');
    const master = descriptorWalletFields(parseWalletDescriptor(item.descriptor, 'mainnet'));
    expect(master).toMatchObject({ key: item.key, nonStandardKey: true });
    expect(() => assertKeyOrigin(master.origin!, master.key, 'mainnet')).not.toThrow();
    expect(
      descriptorWalletFields(parseWalletDescriptor(`pkh(${item.key}/<0;1>/*)`, 'mainnet')).origin,
    ).toBeUndefined();
    // The same addresses as bitcoinjs-lib derives from the master key directly.
    const node = HDKey.fromExtendedKey(item.key);
    const expected = [0, 1, 2].map(
      (index) =>
        payments.p2pkh({ pubkey: node.deriveChild(0).deriveChild(index).publicKey! }).address,
    );
    expect(addresses(item.descriptor, 'mainnet', 0, 3)).toEqual(expected);
    expect(expected).toEqual(item.receive);
  });
});
