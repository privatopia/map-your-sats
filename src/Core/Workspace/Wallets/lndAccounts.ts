import { HARDENED_OFFSET } from '@scure/bip32';
import { parseExtendedPublicKey, type Network } from '../../Bitcoin';
import {
  assertWalletScriptPolicy,
  LND_HYBRID_NESTED,
  type WalletScriptPolicy,
} from './walletDerivation';
import { containsPrivateMaterial } from './privateMaterial';
import {
  MAX_SCAN_FLOOR,
  MAX_WALLET_NAME_LENGTH,
  MAX_WORKSPACE_WALLET_ADDRESSES,
  type Wallet,
} from './wallets';

/** Addresses checked beyond LND's reported key counts. LND hands out addresses that are
 * never used, so its counts are a better bound than a gap limit. */
export const LND_KEY_COUNT_MARGIN = 100;
export const MAX_LND_EXPORT_BYTES = 5_000_000;
const MAX_LND_ACCOUNTS = 1_000;

/** One account of `lncli wallet accounts list`, with field names normalized. */
export interface LndAccount {
  name: string;
  addressType: string;
  key: string;
  derivationPath: string;
  externalKeyCount: number;
  internalKeyCount: number;
  watchOnly: boolean;
}

export type LndWalletLabel = 'nested' | 'segwit' | 'taproot';

export type LndAccountPlan =
  | {
      kind: 'wallet';
      account: LndAccount;
      label: LndWalletLabel;
      policy: WalletScriptPolicy;
      /** Absent when key counts are unknown (manual key entry). */
      scanFloor?: { receive: number; change: number };
      /** The reported counts plus margin exceeded the per-branch ceiling. */
      capped: boolean;
    }
  | { kind: 'channel-keys'; account: LndAccount; family: number }
  | { kind: 'skipped'; account: LndAccount; reason: string };

export class LndImportError extends Error {
  constructor(
    readonly code: 'private-key' | 'network' | 'format' | 'size',
    message: string,
  ) {
    super(message);
    this.name = 'LndImportError';
  }
}

/** lnrpc.walletrpc.AddressType, by name and by enum number. */
const ADDRESS_TYPES: Record<string, string> = {
  '1': 'WITNESS_PUBKEY_HASH',
  '2': 'NESTED_WITNESS_PUBKEY_HASH',
  '3': 'HYBRID_NESTED_WITNESS_PUBKEY_HASH',
  '4': 'TAPROOT_PUBKEY',
};

const ACCOUNT_POLICIES: Record<
  string,
  { purpose: number; label: LndWalletLabel; policy: WalletScriptPolicy }
> = {
  HYBRID_NESTED_WITNESS_PUBKEY_HASH: { purpose: 49, label: 'nested', policy: LND_HYBRID_NESTED },
  NESTED_WITNESS_PUBKEY_HASH: {
    purpose: 49,
    label: 'nested',
    policy: { scriptType: 'p2sh-p2wpkh' },
  },
  WITNESS_PUBKEY_HASH: { purpose: 84, label: 'segwit', policy: { scriptType: 'p2wpkh' } },
  TAPROOT_PUBKEY: { purpose: 86, label: 'taproot', policy: { scriptType: 'p2tr' } },
};

/** Purposes LND uses for on-chain address accounts, and for channel key families. */
const CHANNEL_KEY_PURPOSE = 1017;

function field(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[snake] ?? record[camel];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function count(value: unknown): number {
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function addressType(value: unknown): string {
  if (typeof value === 'number') return ADDRESS_TYPES[String(value)] ?? String(value);
  const name = text(value).toUpperCase();
  return ADDRESS_TYPES[name] ?? name;
}

function parsePath(path: string): { purpose: number; coin: number; account: number } | undefined {
  const match = /^m\/(\d+)['hH]\/(\d+)['hH]\/(\d+)['hH]$/.exec(path);
  if (!match) return undefined;
  const [purpose, coin, account] = match.slice(1).map(Number);
  return [purpose, coin, account].every((value) => value < HARDENED_OFFSET)
    ? { purpose, coin, account }
    : undefined;
}

function expectedCoin(network: Network): number {
  return network === 'mainnet' ? 0 : 1;
}

function networkName(coin: number): string {
  return coin === 0 ? 'mainnet' : 'a test network';
}

function rejectPrivateKeys(content: string) {
  // Bare 64-character hex is ambiguous; only unambiguous key and seed formats are rejected.
  if (containsPrivateMaterial(content, { rawHex: false }))
    throw new LndImportError(
      'private-key',
      'This text contains a private key or seed phrase. Nothing was imported or kept.',
    );
}

/** Normalize the JSON of `lncli wallet accounts list` (snake_case as printed by lncli, or
 * camelCase from other gRPC clients). Accepts the full response or its `accounts` array. */
export function parseLndAccountList(content: string): LndAccount[] {
  if (new TextEncoder().encode(content).byteLength > MAX_LND_EXPORT_BYTES)
    throw new LndImportError('size', 'The account list exceeds 5 MB.');
  rejectPrivateKeys(content);
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^﻿/, ''));
  } catch {
    throw new LndImportError(
      'format',
      'Could not read the account list. Paste the complete JSON printed by lncli.',
    );
  }
  const list =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as { accounts?: unknown }).accounts
      : parsed;
  if (!Array.isArray(list) || !list.length)
    throw new LndImportError('format', 'No accounts found in this JSON.');
  if (list.length > MAX_LND_ACCOUNTS)
    throw new LndImportError('size', 'The account list has too many accounts.');
  return list.map((item) => {
    const record =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    return {
      name: text(record.name).slice(0, 100),
      addressType: addressType(field(record, 'address_type', 'addressType')),
      key: text(field(record, 'extended_public_key', 'extendedPublicKey')),
      derivationPath: text(field(record, 'derivation_path', 'derivationPath')),
      externalKeyCount: count(field(record, 'external_key_count', 'externalKeyCount')),
      internalKeyCount: count(field(record, 'internal_key_count', 'internalKeyCount')),
      watchOnly: field(record, 'watch_only', 'watchOnly') === true,
    };
  });
}

export function lndScanFloor(account: Pick<LndAccount, 'externalKeyCount' | 'internalKeyCount'>): {
  scanFloor: { receive: number; change: number };
  capped: boolean;
} {
  const receive = account.externalKeyCount + LND_KEY_COUNT_MARGIN;
  const change = account.internalKeyCount + LND_KEY_COUNT_MARGIN;
  return {
    scanFloor: {
      receive: Math.min(receive, MAX_SCAN_FLOOR),
      change: Math.min(change, MAX_SCAN_FLOOR),
    },
    capped: receive > MAX_SCAN_FLOOR || change > MAX_SCAN_FLOOR,
  };
}

function keyError(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Invalid extended public key.';
}

/** Decide what each account becomes. Throws for a different network or private keys;
 * every other problem is reported on its row. */
export function planLndAccounts(
  accounts: readonly LndAccount[],
  network: Network,
): LndAccountPlan[] {
  for (const account of accounts) {
    rejectPrivateKeys(account.key);
    const path = parsePath(account.derivationPath);
    if (
      path &&
      (path.purpose === CHANNEL_KEY_PURPOSE || [49, 84, 86].includes(path.purpose)) &&
      path.coin !== expectedCoin(network)
    )
      throw new LndImportError(
        'network',
        `These accounts belong to ${networkName(path.coin)} (coin type ${path.coin}'), but this workspace uses ${network === 'mainnet' ? 'mainnet' : 'testnet4'}. Nothing was imported.`,
      );
    if (account.key) {
      try {
        parseExtendedPublicKey(account.key, network);
      } catch (cause) {
        if (/belongs to/.test(keyError(cause)))
          throw new LndImportError(
            'network',
            `${keyError(cause)} Use a workspace for the node's network. Nothing was imported.`,
          );
      }
    }
  }
  return accounts.map((account): LndAccountPlan => {
    const path = parsePath(account.derivationPath);
    if (!account.key)
      return { kind: 'skipped', account, reason: 'No account key (imported addresses)' };
    if (!path) return { kind: 'skipped', account, reason: 'Unrecognized derivation path' };
    if (path.purpose === CHANNEL_KEY_PURPOSE)
      return { kind: 'channel-keys', account, family: path.account };
    const known = ACCOUNT_POLICIES[account.addressType];
    if (!known)
      return {
        kind: 'skipped',
        account,
        reason: `Unknown address type ${account.addressType.slice(0, 60) || '(missing)'}`,
      };
    if (known.purpose !== path.purpose)
      return {
        kind: 'skipped',
        account,
        reason: `Address type does not match m/${path.purpose}'`,
      };
    try {
      assertWalletScriptPolicy(account.key, network, known.policy);
      const { node } = parseExtendedPublicKey(account.key, network);
      if (node.depth !== 3 || node.index !== HARDENED_OFFSET + path.account)
        return {
          kind: 'skipped',
          account,
          reason: 'Key does not match its derivation path',
        };
    } catch (cause) {
      return { kind: 'skipped', account, reason: keyError(cause) };
    }
    return {
      kind: 'wallet',
      account,
      label: known.label,
      policy: known.policy,
      ...lndScanFloor(account),
    };
  });
}

/** Read and plan an `lncli wallet accounts list` export for this workspace's network. */
export function readLndAccounts(content: string, network: Network): LndAccountPlan[] {
  return planLndAccounts(parseLndAccountList(content), network);
}

/** Without the JSON: up to three account keys, with m/49' optionally treated as hybrid. */
export function planManualLndAccounts(
  keys: { nested?: string; segwit?: string; taproot?: string },
  hybrid: boolean,
  network: Network,
): LndAccountPlan[] {
  const coin = expectedCoin(network);
  const entries = [
    {
      key: keys.nested,
      purpose: 49,
      label: 'nested' as const,
      policy: hybrid ? LND_HYBRID_NESTED : ({ scriptType: 'p2sh-p2wpkh' } as WalletScriptPolicy),
      addressType: hybrid ? 'HYBRID_NESTED_WITNESS_PUBKEY_HASH' : 'NESTED_WITNESS_PUBKEY_HASH',
    },
    {
      key: keys.segwit,
      purpose: 84,
      label: 'segwit' as const,
      policy: { scriptType: 'p2wpkh' } as WalletScriptPolicy,
      addressType: 'WITNESS_PUBKEY_HASH',
    },
    {
      key: keys.taproot,
      purpose: 86,
      label: 'taproot' as const,
      policy: { scriptType: 'p2tr' } as WalletScriptPolicy,
      addressType: 'TAPROOT_PUBKEY',
    },
  ];
  return entries.flatMap((entry): LndAccountPlan[] => {
    const key = entry.key?.trim() ?? '';
    if (!key) return [];
    rejectPrivateKeys(key);
    const account: LndAccount = {
      name: 'default',
      addressType: entry.addressType,
      key,
      derivationPath: `m/${entry.purpose}'/${coin}'/0'`,
      externalKeyCount: 0,
      internalKeyCount: 0,
      watchOnly: false,
    };
    try {
      assertWalletScriptPolicy(key, network, entry.policy);
      if (parseExtendedPublicKey(key, network).node.depth !== 3)
        return [
          {
            kind: 'skipped',
            account,
            reason: "Use the account key at depth 3 (m/purpose'/coin'/account')",
          },
        ];
    } catch (cause) {
      if (/private key/i.test(keyError(cause)))
        throw new LndImportError(
          'private-key',
          'A private key was entered. Nothing was imported or kept.',
        );
      return [{ kind: 'skipped', account, reason: keyError(cause) }];
    }
    return [{ kind: 'wallet', account, label: entry.label, policy: entry.policy, capped: false }];
  });
}

export function lndWalletName(
  groupName: string,
  plan: Extract<LndAccountPlan, { kind: 'wallet' }>,
): string {
  const account =
    plan.account.name && plan.account.name !== 'default' ? ` · ${plan.account.name}` : '';
  return `${groupName.trim()}${account} · ${plan.label}`.slice(0, MAX_WALLET_NAME_LENGTH);
}

/**
 * Addresses the planned wallets can hold, against the workspace limit. Each branch is checked
 * up to the session's addresses per branch, raised to the wallet's scan floor; `floor` is the
 * part every refresh checks regardless of the gap limit.
 */
export function lndAddressBudget(
  plans: readonly Extract<LndAccountPlan, { kind: 'wallet' }>[],
  existing: readonly Pick<Wallet, 'addresses'>[],
  addressesPerBranch: number,
): { planned: number; floor: number; existing: number; limit: number; fits: boolean } {
  const perBranch = Math.max(0, Math.floor(addressesPerBranch));
  const branch = (floor = 0) => Math.max(perBranch, Math.min(MAX_SCAN_FLOOR, floor));
  const planned = plans.reduce(
    (sum, plan) => sum + branch(plan.scanFloor?.receive) + branch(plan.scanFloor?.change),
    0,
  );
  const floor = plans.reduce(
    (sum, plan) => sum + (plan.scanFloor ? plan.scanFloor.receive + plan.scanFloor.change : 0),
    0,
  );
  const used = existing.reduce((sum, wallet) => sum + wallet.addresses.length, 0);
  return {
    planned,
    floor,
    existing: used,
    limit: MAX_WORKSPACE_WALLET_ADDRESSES,
    fits: planned + used <= MAX_WORKSPACE_WALLET_ADDRESSES,
  };
}

/** New wallet definitions sharing one name prefix and color. */
export function createLndWallets(
  plans: readonly Extract<LndAccountPlan, { kind: 'wallet' }>[],
  groupName: string,
  color: string,
): Wallet[] {
  return plans.map((plan) => ({
    id: crypto.randomUUID(),
    name: lndWalletName(groupName, plan),
    key: plan.account.key,
    scriptType: plan.policy.scriptType,
    ...(plan.policy.changeScriptType ? { changeScriptType: plan.policy.changeScriptType } : {}),
    ...(plan.scanFloor ? { scanFloor: { ...plan.scanFloor } } : {}),
    color,
    addresses: [],
  }));
}
