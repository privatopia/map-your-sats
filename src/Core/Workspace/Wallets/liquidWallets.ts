import type { Network } from '../../Bitcoin/network';
import type { CtDescriptor } from '../../Liquid/descriptor';
import { liquidNetworkFor } from '../../Liquid/network';
import {
  LIQUID_MAX_DERIVATION_INDEX,
  type LiquidBranch,
  type LiquidDerivedScript,
  type LiquidPrimitives,
} from '../../Liquid/primitives';
import { assertLiquidImportHasOnlyBlindingKey } from './privateMaterial';
import {
  MAX_LIQUID_WALLETS,
  MAX_WALLET_NAME_LENGTH,
  type LiquidWallet,
  type LiquidWalletAddress,
  type Wallet,
} from './wallets';

/**
 * Liquid wallet definitions: import of a CT descriptor, derivation of its scripts and checks of
 * saved scripts against the descriptor. The Liquid counterpart of `walletDerivation.ts`.
 *
 * The descriptor holds the SLIP-77 master blinding key. It stays in memory and in
 * `wallets.liquid` of the encrypted workspace. No function here sends, logs or repeats it in an
 * error message.
 */

/**
 * Parse Liquid import text for a workspace on `network`. Exactly one secret is accepted: the
 * SLIP-77 master blinding key inside a CT descriptor. Seeds, extended private keys, WIF keys,
 * bare hex keys and descriptors with private spending keys reject the whole text before it is
 * parsed.
 */
export function parseLiquidWalletImport(
  text: string,
  network: Network,
  primitives: LiquidPrimitives,
): CtDescriptor {
  assertLiquidImportHasOnlyBlindingKey(text);
  return primitives.parseCtDescriptor(text.trim(), liquidNetworkFor(network));
}

/** The saved descriptor of a Liquid wallet, parsed for the workspace's Liquid network. */
export function liquidWalletDescriptor(
  wallet: Pick<LiquidWallet, 'descriptor'>,
  network: Network,
  primitives: LiquidPrimitives,
): CtDescriptor {
  return primitives.parseCtDescriptor(wallet.descriptor, liquidNetworkFor(network));
}

/** Two descriptors watch the same scripts when key and script type match. The blinding key
 * does not change the scripts. */
export function sameLiquidScripts(
  a: Pick<CtDescriptor, 'key' | 'scriptType'>,
  b: Pick<CtDescriptor, 'key' | 'scriptType'>,
): boolean {
  return a.key === b.key && a.scriptType === b.scriptType;
}

export interface NewLiquidWallet {
  id: string;
  name: string;
  color: string;
  /** CT descriptor text as the user supplied it. */
  descriptor: string;
}

/**
 * A new Liquid wallet for this workspace, not yet scanned. Rejects a wallet whose scripts are
 * already watched, an ID used by any Bitcoin or Liquid wallet, and the wallet limit.
 */
export function createLiquidWallet(
  input: NewLiquidWallet,
  workspace: {
    network: Network;
    wallets: { definitions: readonly Pick<Wallet, 'id'>[]; liquid?: readonly LiquidWallet[] };
  },
  primitives: LiquidPrimitives,
): LiquidWallet {
  const descriptor = parseLiquidWalletImport(input.descriptor, workspace.network, primitives);
  const name = input.name.trim();
  if (!name || name.length > MAX_WALLET_NAME_LENGTH)
    throw new Error(`Name the Liquid wallet with 1 to ${MAX_WALLET_NAME_LENGTH} characters.`);
  const existing = workspace.wallets.liquid ?? [];
  if (existing.length >= MAX_LIQUID_WALLETS)
    throw new Error(`A workspace holds at most ${MAX_LIQUID_WALLETS} Liquid wallets.`);
  if (
    workspace.wallets.definitions.some((wallet) => wallet.id === input.id) ||
    existing.some((wallet) => wallet.id === input.id)
  )
    throw new Error('A wallet with this ID already exists.');
  if (
    existing.some((wallet) =>
      sameLiquidScripts(liquidWalletDescriptor(wallet, workspace.network, primitives), descriptor),
    )
  )
    throw new Error('This Liquid wallet is already in the workspace.');
  return {
    id: input.id,
    name,
    color: input.color,
    descriptor: descriptor.text,
    scriptType: descriptor.scriptType,
    addresses: [],
  };
}

/** A derived script as it is saved on the wallet. */
export function toLiquidWalletAddress(script: LiquidDerivedScript): LiquidWalletAddress {
  return {
    branch: script.branch,
    index: script.index,
    scriptPubKey: script.scriptPubKey,
    scripthash: script.scripthash,
    address: script.address,
  };
}

/** Derive 1 to 1,000 scripts of one branch, starting at `start`. */
export function deriveLiquidScripts(
  descriptor: CtDescriptor,
  primitives: LiquidPrimitives,
  branch: LiquidBranch,
  start: number,
  count: number,
): LiquidDerivedScript[] {
  if (
    (branch !== 0 && branch !== 1) ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 1000 ||
    start + count > LIQUID_MAX_DERIVATION_INDEX
  )
    throw new Error('Derive 1–1000 Liquid scripts from receive branch 0 or change branch 1.');
  const scripts: LiquidDerivedScript[] = [];
  for (let index = start; index < start + count; index++)
    scripts.push(primitives.deriveScript(descriptor, branch, index));
  return scripts;
}

/**
 * Receive and change scripts derived up front for a wallet whose history cannot be loaded, as
 * in the browser-only build: the first `gapLimit` of each branch (at most 1,000). They carry no
 * history, so they stay unchecked rather than unused.
 */
export function deriveUncheckedLiquidWalletAddresses(
  wallet: Pick<LiquidWallet, 'descriptor'>,
  network: Network,
  primitives: LiquidPrimitives,
  gapLimit: number,
): LiquidWalletAddress[] {
  const descriptor = liquidWalletDescriptor(wallet, network, primitives);
  const count = Math.min(1000, Math.max(1, Math.floor(gapLimit)));
  return ([0, 1] as const).flatMap((branch) =>
    deriveLiquidScripts(descriptor, primitives, branch, 0, count).map(toLiquidWalletAddress),
  );
}

/**
 * Check every saved script of a Liquid wallet against its descriptor. Loading a workspace checks
 * only their shape, because the primitives load on demand; this completes the check once they
 * are loaded.
 */
export function verifyLiquidWalletAddresses(
  wallet: Pick<LiquidWallet, 'descriptor' | 'addresses'>,
  network: Network,
  primitives: LiquidPrimitives,
): void {
  const descriptor = liquidWalletDescriptor(wallet, network, primitives);
  for (const address of wallet.addresses) {
    const derived = primitives.deriveScript(descriptor, address.branch, address.index);
    if (
      derived.scriptPubKey !== address.scriptPubKey ||
      derived.scripthash !== address.scripthash ||
      derived.address !== address.address
    )
      throw new Error('A saved Liquid wallet script does not match its descriptor.');
  }
}
