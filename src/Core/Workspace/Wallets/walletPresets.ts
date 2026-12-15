import { HARDENED_OFFSET } from '@scure/bip32';
import { parseExtendedPublicKey, type Network, type ScriptType } from '../../Bitcoin/index';

/**
 * Where a wallet comes from, for the "Add wallet" source picker. A preset names where the wallet
 * shows its watch-only key, fixes the script type of each account and may set a scan floor.
 *
 * Sources (read 15 Dec 2026):
 * - Bisq 1: `BisqKeyChainGroupStructure` (BTC segwit 44'/0'/1', legacy 44'/0'/0', coin type 0 on
 *   every network) and `WalletInfoView` (Account > Wallet info shows each key chain's watching
 *   key, serialized for its script type, and its path). Branches 0 and 1 are bitcoinj's
 *   `DeterministicKeyChain` external and internal paths; its lookahead is 100.
 * - Samourai / Ashigaru: ExtLibJ `SamouraiAccountIndex` and `BIP_WALLET` (deposit 44'/49'/84'
 *   account 0', bad bank 2147483644', premix 2147483645', postmix 2147483646', ricochet
 *   2147483647', all BIP84 except deposit; postmix also uses nested and legacy change).
 *   Sparrow's `StandardAccount` and Ashigaru's architecture notes give the same indexes.
 * - Wasabi: `KeyManager.GetAccountKeyPath` (segwit 84'/0'/0', taproot 86'/0'/0'; testnet coin
 *   type 1'); recovery uses a minimum gap of 114.
 * - Electrum: `keystore.from_seed` (standard seeds: the master key "m/", legacy addresses;
 *   segwit seeds: "m/0h/", native SegWit); receive and change are branches 0 and 1.
 */
export type WalletSource = 'other' | 'bisq' | 'samourai' | 'wasabi' | 'electrum';

export interface WalletPresetAccount {
  id: string;
  label: string;
  /** Suggested wallet name. */
  name: string;
  /** Path of the exported key on mainnet and on testnet4, with ' for hardened steps. */
  path: { mainnet: string; testnet4: string };
  scriptType: ScriptType;
  /** Addresses per branch always checked; for wallets that skip many indexes. */
  scanFloor?: { receive: number; change: number };
  /** The exported key is the master key: receive and change sit directly under it. */
  directBranches?: boolean;
  /** Further script types the same key uses, added as separate wallets on request. */
  alsoScriptTypes?: readonly ScriptType[];
  /** One line on where to find the key, shown under the source's help. */
  hint: string;
}

export interface WalletPreset {
  id: WalletSource;
  label: string;
  /** Three short lines of help. */
  help: readonly [string, string, string];
  accounts: readonly WalletPresetAccount[];
}

const h = (index: number) => `${index}'`;
const path = (purpose: number, account: number, testnetCoin = 1) => ({
  mainnet: `m/${h(purpose)}/0'/${h(account)}`,
  testnet4: `m/${h(purpose)}/${h(testnetCoin)}/${h(account)}`,
});

export const SAMOURAI_ACCOUNT = {
  badbank: 2147483644,
  premix: 2147483645,
  postmix: 2147483646,
  ricochet: 2147483647,
} as const;

/** Bisq reserves addresses for offers and trades, so used addresses can sit far apart. The
 * floor is an assumption until checked against a real Bisq wallet. */
const BISQ_SCAN_FLOOR = { receive: 200, change: 200 };

export const WALLET_PRESETS: readonly WalletPreset[] = [
  {
    id: 'other',
    label: 'Other wallet or descriptor',
    help: [
      'Paste an account public key (xpub, ypub, zpub) or a single-signature output descriptor.',
      'A descriptor fixes the address type and may describe a master or custom-path key.',
      'Compare the preview with the first receive addresses your wallet shows.',
    ],
    accounts: [],
  },
  {
    id: 'bisq',
    label: 'Bisq 1',
    help: [
      'In Bisq, open Account > Wallet info and copy the BTC segwit key (zpub).',
      "Bisq's segwit account is m/44'/0'/1'; older funds may be on the legacy key at m/44'/0'/0'.",
      'Bisq reserves addresses per offer and trade, so the first 200 of each branch are always checked.',
    ],
    accounts: [
      {
        id: 'segwit',
        label: "BTC segwit (m/44'/0'/1')",
        name: 'Bisq',
        // Bisq keeps coin type 0 on test networks.
        path: { mainnet: "m/44'/0'/1'", testnet4: "m/44'/0'/1'" },
        scriptType: 'p2wpkh',
        scanFloor: BISQ_SCAN_FLOOR,
        hint: 'The key labelled BTC segwit, starting with zpub (vpub on testnet).',
      },
      {
        id: 'legacy',
        label: "BTC legacy (m/44'/0'/0')",
        name: 'Bisq legacy',
        path: { mainnet: "m/44'/0'/0'", testnet4: "m/44'/0'/0'" },
        scriptType: 'p2pkh',
        scanFloor: BISQ_SCAN_FLOOR,
        hint: 'The key labelled BTC legacy, starting with xpub (tpub on testnet).',
      },
    ],
  },
  {
    id: 'samourai',
    label: 'Samourai / Ashigaru',
    help: [
      "Copy each account's public key from the wallet's settings: deposit, premix, postmix and bad bank.",
      'Add each account as its own wallet; the Whirlpool accounts use native SegWit.',
      'PayNym payments are derived from a different key and are not found from these keys.',
    ],
    accounts: [
      {
        id: 'deposit-84',
        label: "Deposit, native SegWit (m/84'/0'/0')",
        name: 'Deposit',
        path: path(84, 0),
        scriptType: 'p2wpkh',
        hint: 'The deposit zpub.',
      },
      {
        id: 'deposit-49',
        label: "Deposit, nested SegWit (m/49'/0'/0')",
        name: 'Deposit (nested)',
        path: path(49, 0),
        scriptType: 'p2sh-p2wpkh',
        hint: 'The deposit ypub.',
      },
      {
        id: 'deposit-44',
        label: "Deposit, legacy (m/44'/0'/0')",
        name: 'Deposit (legacy)',
        path: path(44, 0),
        scriptType: 'p2pkh',
        hint: 'The deposit xpub.',
      },
      {
        id: 'premix',
        label: "Whirlpool premix (m/84'/0'/2147483645')",
        name: 'Premix',
        path: path(84, SAMOURAI_ACCOUNT.premix),
        scriptType: 'p2wpkh',
        hint: 'The premix zpub.',
      },
      {
        id: 'postmix',
        label: "Whirlpool postmix (m/84'/0'/2147483646')",
        name: 'Postmix',
        path: path(84, SAMOURAI_ACCOUNT.postmix),
        scriptType: 'p2wpkh',
        // Sparrow scans postmix with twice its default lookahead of 20.
        scanFloor: { receive: 40, change: 40 },
        alsoScriptTypes: ['p2sh-p2wpkh', 'p2pkh'],
        hint: 'The postmix zpub. Postmix spends can send change to nested or legacy addresses of the same key.',
      },
      {
        id: 'badbank',
        label: "Whirlpool bad bank (m/84'/0'/2147483644')",
        name: 'Bad bank',
        path: path(84, SAMOURAI_ACCOUNT.badbank),
        scriptType: 'p2wpkh',
        hint: 'The bad bank zpub: Whirlpool doxxic change.',
      },
      {
        id: 'ricochet',
        label: "Ricochet (m/84'/0'/2147483647')",
        name: 'Ricochet',
        path: path(84, SAMOURAI_ACCOUNT.ricochet),
        scriptType: 'p2wpkh',
        hint: 'The ricochet zpub, if the wallet shows it.',
      },
    ],
  },
  {
    id: 'wasabi',
    label: 'Wasabi',
    help: [
      "In Wasabi, open the wallet's Wallet info and copy the extended account public keys.",
      "Add the SegWit key (m/84'/0'/0') and, if shown, the Taproot key (m/86'/0'/0') as two wallets.",
      'Coinjoin skips many change addresses, so the first 114 change addresses are always checked.',
    ],
    accounts: [
      {
        id: 'segwit',
        label: "SegWit (m/84'/0'/0')",
        name: 'Wasabi',
        path: path(84, 0),
        scriptType: 'p2wpkh',
        scanFloor: { receive: 0, change: 114 },
        hint: 'The SegWit extended account public key.',
      },
      {
        id: 'taproot',
        label: "Taproot (m/86'/0'/0')",
        name: 'Wasabi taproot',
        path: path(86, 0),
        scriptType: 'p2tr',
        scanFloor: { receive: 0, change: 114 },
        hint: 'The Taproot extended account public key.',
      },
    ],
  },
  {
    id: 'electrum',
    label: 'Electrum',
    help: [
      'In Electrum, open Wallet > Information and copy the master public key.',
      "A SegWit seed shows a zpub at m/0'; an older standard seed shows an xpub at m with legacy addresses.",
      "A wallet restored from a BIP39 seed shows its own path: use 'Other wallet or descriptor'.",
    ],
    accounts: [
      {
        id: 'segwit',
        label: "SegWit seed (zpub, m/0')",
        name: 'Electrum',
        path: { mainnet: "m/0'", testnet4: "m/0'" },
        scriptType: 'p2wpkh',
        hint: 'The master public key starting with zpub (vpub on testnet).',
      },
      {
        id: 'standard',
        label: 'Standard seed (xpub, m)',
        name: 'Electrum standard',
        path: { mainnet: 'm', testnet4: 'm' },
        scriptType: 'p2pkh',
        directBranches: true,
        hint: 'The master public key starting with xpub (tpub on testnet). It derives receive and change directly.',
      },
    ],
  },
];

export function walletPreset(source: WalletSource): WalletPreset {
  return WALLET_PRESETS.find((preset) => preset.id === source) ?? WALLET_PRESETS[0];
}

function pathSteps(text: string): number[] {
  return text === 'm'
    ? []
    : text
        .slice(2)
        .split('/')
        .map((step) =>
          step.endsWith("'") ? Number(step.slice(0, -1)) + HARDENED_OFFSET : Number(step),
        );
}

/** Depth and own child index of the account's key on this network. */
export function presetKeyShape(
  account: WalletPresetAccount,
  network: Network,
): { depth: number; index: number } {
  const steps = pathSteps(account.path[network]);
  return { depth: steps.length, index: steps.at(-1) ?? 0 };
}

/**
 * A warning when a pasted key cannot be the preset account's key: its depth or own child index
 * differs from the account path. Purpose and coin type are not part of an extended key, so a
 * matching key can still be another account at the same depth and index.
 */
export function presetKeyWarning(
  account: WalletPresetAccount,
  key: string,
  network: Network,
): string | undefined {
  let node;
  try {
    node = parseExtendedPublicKey(key, network).node;
  } catch {
    return undefined;
  }
  const expected = presetKeyShape(account, network);
  if (node.depth === expected.depth && (expected.depth === 0 || node.index === expected.index))
    return undefined;
  return `This key is not at ${account.path[network]}. Check that you copied the ${account.label} key.`;
}
