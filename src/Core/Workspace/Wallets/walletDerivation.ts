import { HDKey, HARDENED_OFFSET } from '@scure/bip32';
import {
  parseExtendedPublicKey,
  derivePublicChild,
  outputScript,
  scriptHash,
  scriptToAddress,
  type Network,
  type ScriptType,
} from '../../Bitcoin/index';
import type { DerivedAddress, Wallet } from './wallets';
import { parseWalletDescriptor } from './descriptorImport';

const SCRIPT_TYPES: readonly ScriptType[] = ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr'];

/** The script types a wallet derives: receive branch 0 and, when it differs, change branch 1. */
export type WalletScriptPolicy = Pick<Wallet, 'scriptType' | 'changeScriptType'>;

/** The fields that fix a wallet's addresses. `descriptor` is the canonical single-signature
 * descriptor a wallet was added from (schema v11); a wallet whose key is not an account-level
 * key (a master key or an unhardened key) must carry one that resolves to its key and script
 * type. */
export type WalletDerivationSource = Pick<Wallet, 'key' | 'scriptType' | 'changeScriptType'> & {
  descriptor?: string;
};

/** LND's BIP0049Plus account (HYBRID_NESTED_WITNESS_PUBKEY_HASH): nested SegWit receive
 * addresses and native SegWit change addresses under one m/49' account key. */
export const LND_HYBRID_NESTED: Required<WalletScriptPolicy> = {
  scriptType: 'p2sh-p2wpkh',
  changeScriptType: 'p2wpkh',
};

export function branchScriptType(policy: WalletScriptPolicy, branch: 0 | 1): ScriptType {
  return branch === 1 ? (policy.changeScriptType ?? policy.scriptType) : policy.scriptType;
}

/** A stable identity for a wallet's script policy, e.g. `p2sh-p2wpkh/p2wpkh` for hybrid. */
export function walletScriptPolicyKey(policy: WalletScriptPolicy): string {
  const change = branchScriptType(policy, 1);
  return change === policy.scriptType ? policy.scriptType : `${policy.scriptType}/${change}`;
}

/** Same key and the same script type on both branches. */
export function sameWalletDerivation(
  a: Pick<Wallet, 'key' | 'scriptType' | 'changeScriptType'>,
  b: Pick<Wallet, 'key' | 'scriptType' | 'changeScriptType'>,
): boolean {
  return (
    a.key === b.key &&
    a.scriptType === b.scriptType &&
    branchScriptType(a, 1) === branchScriptType(b, 1)
  );
}

/** A key encoding such as ypub fixes the receive script type. A change override is a
 * separate, explicit policy and must differ from the receive type. */
function assertScriptPolicy(
  encoding: { prefix: string; script?: ScriptType },
  policy: WalletScriptPolicy,
): void {
  if (!SCRIPT_TYPES.includes(policy.scriptType))
    throw new Error('Choose an explicit wallet script type.');
  if (encoding.script && encoding.script !== policy.scriptType)
    throw new Error(`${encoding.prefix} requires ${encoding.script}.`);
  if (
    policy.changeScriptType !== undefined &&
    (!SCRIPT_TYPES.includes(policy.changeScriptType) ||
      policy.changeScriptType === policy.scriptType)
  )
    throw new Error('A change script type override must differ from the receive type.');
}

/** Validate a wallet's key and script policy for this network. */
export function assertWalletScriptPolicy(
  key: string,
  network: Network,
  policy: WalletScriptPolicy,
): void {
  assertScriptPolicy(parseAccountKey(key, network).encoding, policy);
}

/** Account keys sit at depth 3 (BIP44/49/84/86, e.g. m/84'/0'/0') or, for Electrum
 * SegWit wallets, at depth 1 (m/0'). Either way, receive branch 0 and change branch 1
 * are derived directly under the supplied key. Any other key needs a descriptor. */
function parseAccountKey(key: string, network: Network) {
  const parsed = parseExtendedPublicKey(key, network);
  if (parsed.node.depth === 0)
    throw new Error(
      "This is a master public key. Export the account public key instead (for example m/84'/0'/0'), or add it with a descriptor or the choice that it derives receive and change directly.",
    );
  if (![1, 3].includes(parsed.node.depth) || parsed.node.index < HARDENED_OFFSET)
    throw new Error(
      "Import an account-level public key: depth 3 (for example m/84'/0'/0') or Electrum's depth 1 (m/0'). Other keys need a descriptor or the choice that they derive receive and change directly.",
    );
  return parsed;
}

/** True when the key has an account-level shape: depth 3 or 1 with a hardened child index. */
export function isAccountLevelKey(key: string, network: Network): boolean {
  const { node } = parseExtendedPublicKey(key, network);
  return [1, 3].includes(node.depth) && node.index >= HARDENED_OFFSET;
}

/** Check a wallet's descriptor against its key and script policy. */
export function assertWalletDescriptor(wallet: WalletDerivationSource, network: Network): void {
  if (wallet.descriptor === undefined) return;
  let parsed;
  try {
    parsed = parseWalletDescriptor(wallet.descriptor, network);
  } catch {
    throw new Error('Wallet descriptor is invalid.');
  }
  if (
    parsed.text !== wallet.descriptor ||
    parsed.scriptType !== wallet.scriptType ||
    wallet.changeScriptType !== undefined ||
    parseExtendedPublicKey(parsed.walletKey, network).bip32Key !==
      parseExtendedPublicKey(wallet.key, network).bip32Key
  )
    throw new Error('Wallet descriptor does not match its key and script type.');
}

/** The wallet's key, account-level unless the wallet carries a matching descriptor. */
function parseWalletKey(wallet: WalletDerivationSource, network: Network) {
  if (wallet.descriptor === undefined) return parseAccountKey(wallet.key, network);
  assertWalletDescriptor(wallet, network);
  return parseExtendedPublicKey(wallet.key, network);
}

/** What a stored wallet's key is: the account-level checks of `inspectExtendedPublicKey`, or
 * for a wallet with a descriptor any depth. `account` is the hardened account number when the
 * key's own index is hardened. For workspace validation. */
export function inspectWalletKey(
  wallet: WalletDerivationSource,
  network: Network,
): {
  prefix: string;
  account: number | undefined;
  depth: number;
  suggestedScriptType: ScriptType | undefined;
} {
  const { node, encoding } = parseWalletKey(wallet, network);
  return {
    prefix: encoding.prefix,
    account:
      node.depth > 0 && node.index >= HARDENED_OFFSET ? node.index - HARDENED_OFFSET : undefined,
    depth: node.depth,
    suggestedScriptType: encoding.script,
  };
}

export function inspectExtendedPublicKey(
  key: string,
  network: Network,
): {
  prefix: string;
  account: number;
  depth: number;
  suggestedScriptType: ScriptType | undefined;
} {
  const { node, encoding } = parseAccountKey(key, network);
  return {
    prefix: encoding.prefix,
    account: node.index - HARDENED_OFFSET,
    depth: node.depth,
    suggestedScriptType: encoding.script,
  };
}

export function deriveAddresses(
  key: string,
  network: Network,
  scriptType: ScriptType,
  branch: 0 | 1,
  start: number,
  count: number,
): DerivedAddress[] {
  return deriveWalletAddresses({ key, scriptType }, network, branch, start, count);
}

/** Derive one branch of a wallet using that branch's script type. */
export function deriveWalletAddresses(
  wallet: WalletDerivationSource,
  network: Network,
  branch: 0 | 1,
  start: number,
  count: number,
): DerivedAddress[] {
  const { node, encoding } = parseWalletKey(wallet, network);
  assertScriptPolicy(encoding, wallet);
  if (
    (branch !== 0 && branch !== 1) ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 1000 ||
    start + count > HARDENED_OFFSET
  ) {
    throw new Error(
      'Derive 1–1000 non-hardened addresses from receive branch 0 or change branch 1.',
    );
  }
  return deriveRange(
    derivePublicChild(node, branch),
    network,
    branchScriptType(wallet, branch),
    branch,
    start,
    count,
  );
}

function deriveRange(
  parent: HDKey,
  network: Network,
  scriptType: ScriptType,
  branch: 0 | 1,
  start: number,
  count: number,
): DerivedAddress[] {
  const result: DerivedAddress[] = [];
  for (let index = start; index < start + count; index++) {
    const child = derivePublicChild(parent, index);
    const script = outputScript(child.publicKey!, scriptType);
    const address = scriptToAddress(script, network);
    if (!address) throw new Error('Derived public-key script has no address encoding.');
    result.push({
      address,
      scripthash: scriptHash(script),
      path: `account/${branch}/${index}`,
      index,
      branch,
    });
  }
  return result;
}

/** Verify imported ownership claims with work proportional to the supplied addresses,
 * never to the largest child index. Account and branch keys are parsed once. */
export function verifyDerivedAddresses(
  key: string,
  network: Network,
  scripts: WalletScriptPolicy & { descriptor?: string },
  addresses: readonly DerivedAddress[],
): void {
  if (!Array.isArray(addresses) || addresses.length > 10000)
    throw new Error('Wallet address verification exceeds the import limit.');
  const { node, encoding } = parseWalletKey(
    {
      key,
      scriptType: scripts.scriptType,
      changeScriptType: scripts.changeScriptType,
      descriptor: scripts.descriptor,
    },
    network,
  );
  assertScriptPolicy(encoding, scripts);
  const ordered = [...addresses].sort((a, b) => a.branch - b.branch || a.index - b.index);
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    if (
      (item.branch !== 0 && item.branch !== 1) ||
      !Number.isSafeInteger(item.index) ||
      item.index < 0 ||
      item.index >= HARDENED_OFFSET ||
      (i > 0 && item.branch === ordered[i - 1].branch && item.index === ordered[i - 1].index)
    )
      throw new Error('Invalid or duplicate wallet address derivation path.');
  }
  const parents = new Map<0 | 1, HDKey>();
  for (let start = 0; start < ordered.length;) {
    const first = ordered[start];
    let end = start + 1;
    while (
      end < ordered.length &&
      end - start < 1000 &&
      ordered[end].branch === first.branch &&
      ordered[end].index === first.index + end - start
    )
      end++;
    let parent = parents.get(first.branch);
    if (!parent) {
      parent = derivePublicChild(node, first.branch);
      parents.set(first.branch, parent);
    }
    const expected = deriveRange(
      parent,
      network,
      branchScriptType(scripts, first.branch),
      first.branch,
      first.index,
      end - start,
    );
    for (let offset = 0; offset < expected.length; offset++) {
      const actual = ordered[start + offset],
        derived = expected[offset];
      if (
        actual.address !== derived.address ||
        actual.scripthash !== derived.scripthash ||
        actual.path !== derived.path
      )
        throw new Error(
          'Wallet address does not match its recorded public key and derivation path.',
        );
    }
    start = end;
  }
}

/**
 * Receive and change addresses derived up front for a wallet whose history cannot be loaded,
 * as in the browser-only build: the first `gapLimit` addresses of each branch, raised to the
 * wallet's scan floor (at most 1,000 per branch). They carry no history, so they stay
 * unchecked rather than unused.
 */
export function deriveUncheckedWalletAddresses(
  wallet: WalletDerivationSource & Pick<Wallet, 'scanFloor'>,
  network: Network,
  gapLimit: number,
): DerivedAddress[] {
  return ([0, 1] as const).flatMap((branch) => {
    const floor = branch === 0 ? wallet.scanFloor?.receive : wallet.scanFloor?.change;
    const count = Math.min(1000, Math.max(1, Math.floor(gapLimit), Math.floor(floor ?? 0)));
    return deriveWalletAddresses(wallet, network, branch, 0, count);
  });
}
