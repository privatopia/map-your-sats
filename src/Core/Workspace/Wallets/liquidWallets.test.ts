import { describe, expect, it } from 'vitest';
import { LiquidDescriptorError } from '../../Liquid/descriptor';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../Liquid/fakeLiquidPrimitives';
import { createWorkspace } from '../createWorkspace';
import {
  LIQUID_TEST_BLINDING_KEY,
  LIQUID_TEST_XPUB,
} from '../../../../tests/fixtures/liquidLightningWorkspace';
import {
  createLiquidWallet,
  deriveLiquidScripts,
  deriveUncheckedLiquidWalletAddresses,
  parseLiquidWalletImport,
  verifyLiquidWalletAddresses,
} from './liquidWallets';
import { LiquidImportSecretError } from './privateMaterial';
import { MAX_LIQUID_WALLETS } from './wallets';

const primitives = createFakeLiquidPrimitives();
const text = fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY);
const id = (n: number) => `72000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

describe('Liquid wallet import', () => {
  it('saves the canonical descriptor and its script type', () => {
    const workspace = createWorkspace('Liquid', 'mainnet');
    const wallet = createLiquidWallet(
      {
        id: id(1),
        name: ' Savings ',
        color: '#17becf',
        descriptor: `  ${text.replace(LIQUID_TEST_BLINDING_KEY, LIQUID_TEST_BLINDING_KEY.toUpperCase())}\n`,
      },
      workspace,
      primitives,
    );
    expect(wallet).toEqual({
      id: id(1),
      name: 'Savings',
      color: '#17becf',
      descriptor: text,
      scriptType: 'elwpkh',
      addresses: [],
    });
  });

  it('rejects secrets before parsing and never repeats them', () => {
    const seed =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    for (const input of [seed, `${text} ${seed}`, LIQUID_TEST_BLINDING_KEY]) {
      const error = (() => {
        try {
          parseLiquidWalletImport(input, 'mainnet', primitives);
        } catch (cause) {
          return cause as Error;
        }
      })();
      expect(error).toBeInstanceOf(LiquidImportSecretError);
      expect(error!.message).not.toContain(LIQUID_TEST_BLINDING_KEY);
      expect(error!.message).not.toContain('abandon');
    }
    expect(() =>
      parseLiquidWalletImport(
        `ct(elip151,elwpkh(${LIQUID_TEST_XPUB}/<0;1>/*))`,
        'mainnet',
        primitives,
      ),
    ).toThrow(LiquidDescriptorError);
    // A Liquid mainnet descriptor in a testnet4 workspace belongs to the other Liquid network.
    expect(() => parseLiquidWalletImport(text, 'testnet4', primitives)).toThrow(
      expect.objectContaining({ code: 'network-mismatch' }),
    );
  });

  it('refuses a wallet whose scripts are already watched, a used ID and the wallet limit', () => {
    const workspace = createWorkspace('Liquid', 'mainnet');
    const first = createLiquidWallet(
      { id: id(1), name: 'A', color: '#000000', descriptor: text },
      workspace,
      primitives,
    );
    workspace.wallets.liquid = [first];
    // Another blinding key does not change the scripts.
    const sameScripts = fakeCtDescriptorText(LIQUID_TEST_XPUB, '6b'.repeat(32));
    expect(() =>
      createLiquidWallet(
        { id: id(2), name: 'B', color: '#000000', descriptor: sameScripts },
        workspace,
        primitives,
      ),
    ).toThrow('already in the workspace');
    const nested = fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY, 'elsh-wpkh');
    expect(() =>
      createLiquidWallet(
        { id: id(1), name: 'C', color: '#000000', descriptor: nested },
        workspace,
        primitives,
      ),
    ).toThrow('ID');
    expect(() =>
      createLiquidWallet(
        { id: id(3), name: '  ', color: '#000000', descriptor: nested },
        workspace,
        primitives,
      ),
    ).toThrow('Name');
    workspace.wallets.liquid = Array.from({ length: MAX_LIQUID_WALLETS }, (_, n) => ({
      ...first,
      id: id(10 + n),
    }));
    expect(() =>
      createLiquidWallet(
        { id: id(3), name: 'D', color: '#000000', descriptor: nested },
        workspace,
        primitives,
      ),
    ).toThrow(String(MAX_LIQUID_WALLETS));
  });
});

describe('Liquid wallet derivation', () => {
  const descriptor = primitives.parseCtDescriptor(text, 'liquid');

  it('derives bounded ranges of one branch', () => {
    const scripts = deriveLiquidScripts(descriptor, primitives, 1, 5, 3);
    expect(scripts.map((s) => [s.branch, s.index])).toEqual([
      [1, 5],
      [1, 6],
      [1, 7],
    ]);
    expect(() => deriveLiquidScripts(descriptor, primitives, 0, 0, 1001)).toThrow();
    expect(() => deriveLiquidScripts(descriptor, primitives, 2 as 0, 0, 1)).toThrow();
    expect(() => deriveLiquidScripts(descriptor, primitives, 0, 0x80000000 - 1, 2)).toThrow();
  });

  it('derives unchecked addresses and verifies saved scripts against the descriptor', () => {
    const addresses = deriveUncheckedLiquidWalletAddresses(
      { descriptor: text },
      'mainnet',
      primitives,
      4,
    );
    expect(addresses).toHaveLength(8);
    expect(() =>
      verifyLiquidWalletAddresses({ descriptor: text, addresses }, 'mainnet', primitives),
    ).not.toThrow();
    const tampered = addresses.map((address, index) =>
      index === 2 ? { ...address, index: address.index + 1 } : address,
    );
    expect(() =>
      verifyLiquidWalletAddresses({ descriptor: text, addresses: tampered }, 'mainnet', primitives),
    ).toThrow('does not match');
  });
});
