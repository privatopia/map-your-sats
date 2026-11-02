import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  createLndWallets,
  LndImportError,
  lndAddressBudget,
  lndWalletName,
  parseLndAccountList,
  planManualLndAccounts,
  readLndAccounts,
  type LndAccountPlan,
} from './lndAccounts';
import { deriveWalletAddresses } from './walletDerivation';
import type { Wallet } from './wallets';

// Synthetic accounts from a public all-sevens seed, shaped like the JSON printed by
// `lncli wallet accounts list` (snake_case, enum names, null fingerprint for defaults).
const root = HDKey.fromMasterSeed(new Uint8Array(32).fill(7));
const base58 = base58check(sha256);
const VERSIONS = {
  xpub: 0x0488b21e,
  ypub: 0x049d7cb2,
  zpub: 0x04b24746,
  tpub: 0x043587cf,
  upub: 0x044a5262,
  vpub: 0x045f1cf6,
};
function accountKey(path: string, prefix: keyof typeof VERSIONS): string {
  const bytes = base58.decode(root.derive(path).publicExtendedKey);
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(0, VERSIONS[prefix]);
  return base58.encode(bytes);
}
function account(
  path: string,
  addressType: string,
  key: string,
  counts: [number, number] = [0, 0],
  name = 'default',
) {
  return {
    name,
    address_type: addressType,
    extended_public_key: key,
    master_key_fingerprint: null,
    derivation_path: path,
    external_key_count: counts[0],
    internal_key_count: counts[1],
    watch_only: false,
  };
}
function mainnetExport() {
  return {
    accounts: [
      account(
        "m/49'/0'/0'",
        'HYBRID_NESTED_WITNESS_PUBKEY_HASH',
        accountKey("m/49'/0'/0'", 'ypub'),
        [12, 3],
      ),
      account("m/84'/0'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/84'/0'/0'", 'zpub'), [140, 37]),
      account("m/86'/0'/0'", 'TAPROOT_PUBKEY', accountKey("m/86'/0'/0'", 'xpub'), [2, 61]),
      account(
        "m/1017'/0'/0'",
        'WITNESS_PUBKEY_HASH',
        accountKey("m/1017'/0'/0'", 'xpub'),
        [0, 0],
        'act:0',
      ),
      account(
        "m/1017'/0'/6'",
        'WITNESS_PUBKEY_HASH',
        accountKey("m/1017'/0'/6'", 'xpub'),
        [0, 0],
        'act:6',
      ),
      { ...account('', 'WITNESS_PUBKEY_HASH', ''), name: 'imported' },
    ],
  };
}
const wallets = (plans: LndAccountPlan[]) =>
  plans.filter(
    (plan): plan is Extract<LndAccountPlan, { kind: 'wallet' }> => plan.kind === 'wallet',
  );

describe('reading lncli wallet accounts list', () => {
  it('plans hybrid, segwit and taproot wallets and keeps channel key families out', () => {
    const plans = readLndAccounts(JSON.stringify(mainnetExport(), null, 2), 'mainnet');
    expect(plans.map((plan) => plan.kind)).toEqual([
      'wallet',
      'wallet',
      'wallet',
      'channel-keys',
      'channel-keys',
      'skipped',
    ]);
    const [nested, segwit, taproot] = wallets(plans);
    expect(nested).toMatchObject({
      label: 'nested',
      policy: { scriptType: 'p2sh-p2wpkh', changeScriptType: 'p2wpkh' },
      scanFloor: { receive: 112, change: 103 },
    });
    expect(segwit).toMatchObject({ label: 'segwit', policy: { scriptType: 'p2wpkh' } });
    expect(segwit.scanFloor).toEqual({ receive: 240, change: 137 });
    expect(taproot).toMatchObject({ label: 'taproot', policy: { scriptType: 'p2tr' } });
    expect(taproot.scanFloor).toEqual({ receive: 102, change: 161 });
    expect(plans[3]).toMatchObject({ kind: 'channel-keys', family: 0 });
    expect(plans[4]).toMatchObject({ kind: 'channel-keys', family: 6 });
  });

  it('accepts camelCase fields, a bare array, numeric enums and string counts', () => {
    const camel = mainnetExport()
      .accounts.slice(0, 3)
      .map((item, index) => ({
        name: item.name,
        addressType: index === 0 ? 3 : item.address_type,
        extendedPublicKey: item.extended_public_key,
        masterKeyFingerprint: '',
        derivationPath: item.derivation_path,
        externalKeyCount: String(item.external_key_count),
        internalKeyCount: item.internal_key_count,
        watchOnly: true,
      }));
    const parsed = parseLndAccountList(JSON.stringify(camel));
    expect(parsed[0]).toMatchObject({
      addressType: 'HYBRID_NESTED_WITNESS_PUBKEY_HASH',
      externalKeyCount: 12,
      watchOnly: true,
    });
    const plans = readLndAccounts(JSON.stringify(camel), 'mainnet');
    expect(wallets(plans).map((plan) => plan.label)).toEqual(['nested', 'segwit', 'taproot']);
  });

  it('reports unknown address types and mismatched accounts on their rows', () => {
    const data = mainnetExport();
    data.accounts.push(
      account("m/84'/0'/1'", 'FUTURE_SCRIPT', accountKey("m/84'/0'/1'", 'xpub')),
      account("m/86'/0'/1'", 'WITNESS_PUBKEY_HASH', accountKey("m/86'/0'/1'", 'xpub')),
      account("m/84'/0'/2'", 'WITNESS_PUBKEY_HASH', accountKey("m/84'/0'/3'", 'zpub')),
      account("m/44'/0'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/44'/0'/0'", 'xpub')),
    );
    const skipped = readLndAccounts(JSON.stringify(data), 'mainnet')
      .slice(6)
      .map((plan) => (plan.kind === 'skipped' ? plan.reason : plan.kind));
    expect(skipped[0]).toContain('FUTURE_SCRIPT');
    expect(skipped[1]).toContain("m/86'");
    expect(skipped[2]).toContain('derivation path');
    expect(skipped[3]).toContain("m/44'");
  });

  it('names additional accounts and derives LND key counts plus margin within the ceiling', () => {
    const data = {
      accounts: [
        account(
          "m/84'/0'/1'",
          'WITNESS_PUBKEY_HASH',
          accountKey("m/84'/0'/1'", 'zpub'),
          [7000, 4],
          'savings',
        ),
      ],
    };
    const [plan] = wallets(readLndAccounts(JSON.stringify(data), 'mainnet'));
    expect(plan.scanFloor).toEqual({ receive: 5000, change: 104 });
    expect(plan.capped).toBe(true);
    expect(lndWalletName('Umbrel LND', plan)).toBe('Umbrel LND · savings · segwit');
  });

  it('handles testnet coin type 1 with tpub/upub/vpub keys in a testnet4 workspace', () => {
    const data = {
      accounts: [
        account(
          "m/49'/1'/0'",
          'HYBRID_NESTED_WITNESS_PUBKEY_HASH',
          accountKey("m/49'/1'/0'", 'upub'),
        ),
        account("m/84'/1'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/84'/1'/0'", 'vpub')),
        account("m/86'/1'/0'", 'TAPROOT_PUBKEY', accountKey("m/86'/1'/0'", 'tpub')),
        account("m/1017'/1'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/1017'/1'/0'", 'tpub')),
      ],
    };
    const plans = readLndAccounts(JSON.stringify(data), 'testnet4');
    expect(plans.map((plan) => plan.kind)).toEqual(['wallet', 'wallet', 'wallet', 'channel-keys']);
    const created = createLndWallets(wallets(plans), 'Test node', '#8e5cd9');
    expect(deriveWalletAddresses(created[0], 'testnet4', 1, 0, 1)[0].address).toMatch(/^tb1q/);
  });

  it('rejects a node on another network before planning anything', () => {
    expect(() => readLndAccounts(JSON.stringify(mainnetExport()), 'testnet4')).toThrow(
      expect.objectContaining({ code: 'network' }),
    );
    const testnet = {
      accounts: [account("m/84'/1'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/84'/1'/0'", 'vpub'))],
    };
    expect(() => readLndAccounts(JSON.stringify(testnet), 'mainnet')).toThrow(LndImportError);
    // A mainnet path with a testnet key is a mismatch too.
    const mixed = {
      accounts: [account("m/84'/0'/0'", 'WITNESS_PUBKEY_HASH', accountKey("m/84'/0'/0'", 'vpub'))],
    };
    expect(() => readLndAccounts(JSON.stringify(mixed), 'mainnet')).toThrow(
      expect.objectContaining({ code: 'network' }),
    );
  });

  it('rejects any private key anywhere in the text and reports malformed input', () => {
    const xprv = root.derive("m/84'/0'/0'").privateExtendedKey;
    const data = mainnetExport();
    data.accounts[1].extended_public_key = xprv;
    expect(() => readLndAccounts(JSON.stringify(data), 'mainnet')).toThrow(
      expect.objectContaining({ code: 'private-key' }),
    );
    expect(() =>
      readLndAccounts(JSON.stringify({ ...mainnetExport(), note: `backup ${xprv}` }), 'mainnet'),
    ).toThrow(expect.objectContaining({ code: 'private-key' }));
    // The BIP39 test vector for an all-zero seed.
    const seed = `${'abandon '.repeat(11)}about`;
    expect(() =>
      readLndAccounts(JSON.stringify({ ...mainnetExport(), note: seed }), 'mainnet'),
    ).toThrow(expect.objectContaining({ code: 'private-key' }));
    expect(() => readLndAccounts('{"accounts": [', 'mainnet')).toThrow(
      expect.objectContaining({ code: 'format' }),
    );
    expect(() => readLndAccounts('{"accounts": []}', 'mainnet')).toThrow(
      expect.objectContaining({ code: 'format' }),
    );
  });
});

describe('creating LND wallets', () => {
  it('creates grouped wallets with the hybrid policy and scan floors', () => {
    const plans = wallets(readLndAccounts(JSON.stringify(mainnetExport()), 'mainnet'));
    const created = createLndWallets(plans, 'Umbrel LND', '#8e5cd9');
    expect(created.map((wallet) => wallet.name)).toEqual([
      'Umbrel LND · nested',
      'Umbrel LND · segwit',
      'Umbrel LND · taproot',
    ]);
    expect(new Set(created.map((wallet) => wallet.color))).toEqual(new Set(['#8e5cd9']));
    expect(created[0]).toMatchObject({
      scriptType: 'p2sh-p2wpkh',
      changeScriptType: 'p2wpkh',
      scanFloor: { receive: 112, change: 103 },
    });
    expect(created[1]).not.toHaveProperty('changeScriptType');
    expect(deriveWalletAddresses(created[0], 'mainnet', 0, 0, 1)[0].address).toMatch(/^3/);
    expect(deriveWalletAddresses(created[0], 'mainnet', 1, 0, 1)[0].address).toMatch(/^bc1q/);
  });

  it('counts each branch at the larger of the session limit and the floor against the workspace limit', () => {
    const plans = wallets(readLndAccounts(JSON.stringify(mainnetExport()), 'mainnet'));
    const floor = 112 + 103 + 240 + 137 + 102 + 161;
    expect(lndAddressBudget(plans, [], 100)).toEqual({
      planned: 112 + 103 + 240 + 137 + 102 + 161,
      floor,
      existing: 0,
      limit: 50_000,
      fits: true,
    });
    // A refresh checks up to the session's addresses per branch even where the floor is lower.
    expect(lndAddressBudget(plans, [], 200).planned).toBe(200 + 200 + 240 + 200 + 200 + 200);
    const full = [{ addresses: Array.from({ length: 49_500 }) }] as unknown as Wallet[];
    expect(lndAddressBudget(plans, full, 0).fits).toBe(false);
  });
});

describe('manual LND keys', () => {
  it('counts manual keys without key counts at the session limit on both branches', () => {
    const plans = wallets(
      planManualLndAccounts(
        { nested: '', segwit: accountKey("m/84'/0'/0'", 'zpub'), taproot: '' },
        false,
        'mainnet',
      ),
    );
    expect(plans).toHaveLength(1);
    expect(lndAddressBudget(plans, [], 200)).toMatchObject({ planned: 400, floor: 0 });
    const nearlyFull = [{ addresses: Array.from({ length: 49_700 }) }] as unknown as Wallet[];
    expect(lndAddressBudget(plans, nearlyFull, 200).fits).toBe(false);
  });
  it('plans up to three keys with an optional hybrid m/49 account', () => {
    const keys = {
      nested: accountKey("m/49'/0'/0'", 'ypub'),
      segwit: accountKey("m/84'/0'/0'", 'zpub'),
      taproot: '',
    };
    const hybrid = planManualLndAccounts(keys, true, 'mainnet');
    expect(hybrid.map((plan) => plan.kind)).toEqual(['wallet', 'wallet']);
    expect(wallets(hybrid)[0].policy).toEqual({
      scriptType: 'p2sh-p2wpkh',
      changeScriptType: 'p2wpkh',
    });
    expect(wallets(hybrid)[0].scanFloor).toBeUndefined();
    expect(wallets(planManualLndAccounts(keys, false, 'mainnet'))[0].policy).toEqual({
      scriptType: 'p2sh-p2wpkh',
    });
  });

  it('reports a key in the wrong field and rejects private keys', () => {
    const misplaced = planManualLndAccounts(
      { segwit: accountKey("m/49'/0'/0'", 'ypub') },
      true,
      'mainnet',
    );
    expect(misplaced[0]).toMatchObject({ kind: 'skipped' });
    expect(() =>
      planManualLndAccounts(
        { taproot: root.derive("m/86'/0'/0'").privateExtendedKey },
        true,
        'mainnet',
      ),
    ).toThrow(expect.objectContaining({ code: 'private-key' }));
  });
});
