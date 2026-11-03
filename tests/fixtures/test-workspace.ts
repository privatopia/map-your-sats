import { HDKey } from '@scure/bip32';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { addressToScript, scriptToAddress, type ScriptType } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import { PROVENANCE_CLASS_COLORS } from '../../src/App/Controls/Display/provenanceStatus';
import { ensureGraphMembership } from '../../src/App/Workspace/GraphState/graphMembership';
import {
  applyBatchLabel,
  applyEntityNote,
} from '../../src/Core/Workspace/Annotations/batchMetadata';
import { linkInflowToOutflows, setBridgeVia } from '../../src/Core/Workspace/Annotations/bridges';
import { recordBalanceCheck } from '../../src/Core/Workspace/Counterparties/ownAccounts';
import type { FiatChange } from '../../src/Core/Workspace/Annotations/fiat';
import {
  setTransactionFiat,
  transactionTrade,
} from '../../src/Core/Workspace/Trades/transactionTrade';
import {
  createVenueAccount,
  linkTradeToTransaction,
  savePaymentAccount,
  saveTrade,
} from '../../src/Core/Workspace/Trades/tradeEdits';
import type { Trade } from '../../src/Core/Workspace/Trades/tradeRecords';
import { decideOwnWallet } from '../../src/Core/Workspace/Annotations/ownWallets';
import {
  saveCounterparty,
  setCounterpartySelection,
} from '../../src/Core/Workspace/Counterparties/counterparties';
import {
  createCounterpartyFromTemplate,
  RAMP_TEMPLATES,
  setCounterpartyRamp,
} from '../../src/Core/Workspace/Counterparties/rampProfiles';
import type { RampKind } from '../../src/Core/Workspace/Counterparties/counterpartyRecords';
import { walletTransactionCounterpartySubject } from '../../src/Core/Workspace/Counterparties/walletCounterpartySubjects';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import { findPossibleOwnWallets } from '../../src/Core/Workspace/Provenance/possibleOwnWallets';
import { setProvenanceClass } from '../../src/Core/Workspace/Provenance/provenanceTags';
import { createLndWallets, readLndAccounts } from '../../src/Core/Workspace/Wallets/lndAccounts';
import { walletScanFloor } from '../../src/Core/Workspace/Wallets/scanning';
import { deriveWalletAddresses } from '../../src/Core/Workspace/Wallets/walletDerivation';
import type { Wallet, WalletAddress } from '../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../src/Core/Workspace/workspace';

/**
 * A made-up testnet4 workspace that tells one provenance story: KYC exchange buys, noKYC
 * cash purchases, a gift, internal moves, one contamination event, a CoinJoin-like
 * transaction and labelled payments, followed by scenarios for ramp kinds, own accounts,
 * swap links, possible own wallets, a Whirlpool mix and an Umbrel LND node (see
 * `docs/test-workspace.md`). Every key comes from TEST_WORKSPACE_SEED_PHRASE below;
 * transaction IDs are hashes of fixed names and the transactions never existed on any chain.
 */

/** Public test fixture seed. It is published in this repository: never send funds to it. */
export const TEST_WORKSPACE_SEED_PHRASE =
  'chaingraph public test workspace fixture seed, never fund';
/** Documented password of the generated encrypted workspace file. */
export const TEST_WORKSPACE_PASSWORD = 'test-workspace';
export const TEST_WORKSPACE_NAME = 'Test workspace (made-up testnet4 data)';
export const TEST_WORKSPACE_ID = '7e570000-0000-4000-8000-000000000001';
const CREATED_AT = '2026-10-30T09:00:00.000Z';
const NETWORK = 'testnet4' as const;
/** Discovery gap recorded on each wallet; the same number of unused addresses is derived. */
const SCAN_GAP = 20;

const encoder = new TextEncoder();
const hash = (text: string) => sha256(encoder.encode(`chaingraph-test-workspace:${text}`));
const hashHex = (text: string) => bytesToHex(hash(text));
const fixedUuid = (n: number) => `7e570000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const btc = (sats: number) => Number((sats / 1e8).toFixed(8));

// Story clock: height 45,000 is 4 November 2024 and blocks follow every ten minutes,
// so the story spans roughly two years up to autumn 2026.
const FIRST_HEIGHT = 45_000;
const FIRST_TIME = Date.UTC(2024, 10, 4, 9, 0, 0) / 1000;
const BLOCKS_PER_MONTH = 4_380;
/** Height of a day within a story month (month 0 is November 2024). */
const heightAt = (month: number, day = 0) => FIRST_HEIGHT + month * BLOCKS_PER_MONTH + day * 144;
const timeAt = (height: number) => FIRST_TIME + (height - FIRST_HEIGHT) * 600;

/** Rough made-up BTC/EUR market price per story month, used only to size amounts. */
const PRICE_EUR = [
  66_000, 88_000, 92_000, 90_000, 80_000, 78_000, 92_000, 98_000, 100_000, 96_000, 104_000, 95_000,
  88_000, 84_000, 90_000, 96_000, 99_000, 94_000, 91_000, 97_000, 102_000, 98_000, 101_000, 99_000,
];
const satsForEur = (eur: number, month: number) =>
  Math.round(((eur / PRICE_EUR[month]) * 1e8) / 100) * 100;

// ---- Wallets -------------------------------------------------------------------------------

interface WalletPlan {
  key: string;
  id: string;
  name: string;
  scriptType: ScriptType;
  path: string;
  versions: { private: number; public: number };
  color: string;
}

const TPUB = { private: 0x04358394, public: 0x043587cf };
const UPUB = { private: 0x044a4e28, public: 0x044a5262 };
const VPUB = { private: 0x045f18bc, public: 0x045f1cf6 };

const WALLET_PLANS = [
  {
    key: 'savings',
    name: 'Savings (Sparrow)',
    scriptType: 'p2wpkh',
    path: "m/84'/1'/0'",
    versions: VPUB,
    color: '#5d83d4',
  },
  {
    key: 'spending',
    name: 'Spending',
    scriptType: 'p2tr',
    path: "m/86'/1'/0'",
    versions: TPUB,
    color: '#e9944c',
  },
  {
    key: 'p2p',
    name: 'P2P stack',
    scriptType: 'p2sh-p2wpkh',
    path: "m/49'/1'/0'",
    versions: UPUB,
    color: '#a4c977',
  },
  {
    key: 'parents',
    name: 'Parents',
    scriptType: 'p2wpkh',
    path: "m/84'/1'/1'",
    versions: VPUB,
    color: '#e888a5',
  },
  {
    key: 'cold',
    name: 'Cold storage',
    scriptType: 'p2pkh',
    path: "m/44'/1'/0'",
    versions: TPUB,
    color: '#65cbbb',
  },
  {
    key: 'postmix',
    name: 'Post-mix',
    scriptType: 'p2wpkh',
    path: "m/84'/1'/2'",
    versions: VPUB,
    color: '#9c9aed',
  },
] as const satisfies readonly Omit<WalletPlan, 'id'>[];

/** Wallets of the Umbrel LND group, by the label the LND import gives each account. */
const UMBREL_WALLET_KEYS = {
  nested: 'umbrelNested',
  segwit: 'umbrelSegwit',
  taproot: 'umbrelTaproot',
} as const;

export type TestWalletKey =
  | (typeof WALLET_PLANS)[number]['key']
  | (typeof UMBREL_WALLET_KEYS)[keyof typeof UMBREL_WALLET_KEYS];

/** Account public keys derived from the public test seed. Private keys never leave this call. */
function accountKey(plan: Omit<WalletPlan, 'id'>): string {
  const seed = sha256(encoder.encode(TEST_WORKSPACE_SEED_PHRASE));
  return HDKey.fromMasterSeed(seed, plan.versions).derive(plan.path).publicExtendedKey;
}

// ---- Umbrel LND node ------------------------------------------------------------------------

/** Group name the LND import uses for the Umbrel wallets. */
export const UMBREL_LND_GROUP = 'Umbrel LND';
const UMBREL_COLOR = '#d6b34a';
/**
 * Keys LND has handed out per account, as `lncli wallet accounts list` reports them. The
 * story uses receive indexes 0 and 23 of the nested account, its first change index and the
 * first change index of the taproot account.
 */
const UMBREL_KEY_COUNTS = {
  nested: { external: 26, internal: 1 },
  segwit: { external: 0, internal: 0 },
  taproot: { external: 0, internal: 1 },
};

/**
 * A fake `lncli wallet accounts list` export of the Umbrel node, shaped like lncli's own JSON.
 * The node's seed is derived from the public test seed phrase with its own suffix, so its m/49'
 * account does not repeat the P2P stack wallet. Only public keys are included.
 */
export function buildUmbrelLndAccounts(): string {
  const seed = sha256(encoder.encode(`${TEST_WORKSPACE_SEED_PHRASE} / umbrel lnd node`));
  const key = (path: string, versions: { private: number; public: number }) =>
    HDKey.fromMasterSeed(seed, versions).derive(path).publicExtendedKey;
  const account = (
    name: string,
    addressType: string,
    path: string,
    versions: { private: number; public: number },
    counts = { external: 0, internal: 0 },
  ) => ({
    name,
    address_type: addressType,
    extended_public_key: key(path, versions),
    master_key_fingerprint: null,
    derivation_path: path,
    external_key_count: counts.external,
    internal_key_count: counts.internal,
    watch_only: false,
  });
  return `${JSON.stringify(
    {
      accounts: [
        account(
          'default',
          'HYBRID_NESTED_WITNESS_PUBKEY_HASH',
          "m/49'/1'/0'",
          UPUB,
          UMBREL_KEY_COUNTS.nested,
        ),
        account('default', 'WITNESS_PUBKEY_HASH', "m/84'/1'/0'", VPUB, UMBREL_KEY_COUNTS.segwit),
        account('default', 'TAPROOT_PUBKEY', "m/86'/1'/0'", TPUB, UMBREL_KEY_COUNTS.taproot),
        account('act:0', 'WITNESS_PUBKEY_HASH', "m/1017'/1'/0'", TPUB),
      ],
    },
    null,
    4,
  )}\n`;
}

/** The Umbrel wallets exactly as the LND import creates them, with fixed IDs. */
function umbrelWallets(): Record<
  (typeof UMBREL_WALLET_KEYS)[keyof typeof UMBREL_WALLET_KEYS],
  Wallet
> {
  const plans = readLndAccounts(buildUmbrelLndAccounts(), NETWORK).flatMap((plan) =>
    plan.kind === 'wallet' ? [plan] : [],
  );
  const created = createLndWallets(plans, UMBREL_LND_GROUP, UMBREL_COLOR);
  return Object.fromEntries(
    plans.map((plan, index) => [
      UMBREL_WALLET_KEYS[plan.label],
      { ...created[index], id: fixedUuid(11 + index) },
    ]),
  ) as Record<(typeof UMBREL_WALLET_KEYS)[keyof typeof UMBREL_WALLET_KEYS], Wallet>;
}

// ---- Outside world ----------------------------------------------------------------------------

/** A valid testnet address for a named outside party, never derived from any key. */
function outsideAddress(name: string, kind: 'p2wpkh' | 'p2wsh' | 'p2tr' = 'p2wpkh') {
  const digest = hash(`outside:${name}`);
  const script =
    kind === 'p2wpkh'
      ? concatBytes(new Uint8Array([0x00, 0x14]), digest.slice(0, 20))
      : concatBytes(new Uint8Array([kind === 'p2wsh' ? 0x00 : 0x51, 0x20]), digest);
  return { address: scriptToAddress(script, NETWORK)!, hex: bytesToHex(script) };
}

// ---- Story builder ---------------------------------------------------------------------------

interface Script {
  address: string;
  hex: string;
}
/** A spendable output created earlier in the story. */
export interface Coin extends Script {
  txid: string;
  vout: number;
  sats: number;
  height: number;
  wallet?: TestWalletKey;
}
interface Destination extends Script {
  sats: number;
  wallet?: TestWalletKey;
}

class StoryBuilder {
  private readonly added: { transaction: Transaction; order: number }[] = [];
  private readonly next = new Map<string, number>();
  private readonly derived = new Map<string, WalletAddress[]>();
  private readonly spent = new Set<string>();

  constructor(private readonly wallets: Record<TestWalletKey, Wallet>) {}

  /** Every transaction in block order; same-height transactions keep the order they were added. */
  get transactions(): Transaction[] {
    return [...this.added]
      .sort(
        (a, b) =>
          a.transaction.status!.blockHeight! - b.transaction.status!.blockHeight! ||
          a.order - b.order,
      )
      .map((entry) => entry.transaction);
  }

  /** Next unused receive (0) or change (1) address of a wallet. */
  address(wallet: TestWalletKey, branch: 0 | 1 = 0): Script & { wallet: TestWalletKey } {
    return this.addressAt(wallet, branch, this.next.get(`${wallet}/${branch}`) ?? 0);
  }

  /** A wallet address at an explicit index, as a node that skips indexes hands them out. */
  addressAt(
    wallet: TestWalletKey,
    branch: 0 | 1,
    index: number,
  ): Script & { wallet: TestWalletKey } {
    const slot = `${wallet}/${branch}`;
    this.next.set(slot, Math.max(this.next.get(slot) ?? 0, index + 1));
    let list = this.derived.get(slot);
    if (!list || list.length <= index) {
      list = deriveWalletAddresses(this.wallets[wallet], NETWORK, branch, 0, index + SCAN_GAP + 1);
      this.derived.set(slot, list);
    }
    const { address } = list[index];
    return { address, hex: scriptHexOf(address), wallet };
  }

  /**
   * Add one confirmed transaction. Inputs are earlier coins or outside funding; the fee is
   * whatever the inputs leave over and must be positive, so every transaction balances.
   */
  add(
    name: string,
    height: number,
    inputs: readonly (Coin | { outside: Script; sats: number })[],
    outputs: readonly Destination[],
  ): { txid: string; coins: Coin[] } {
    const txid = hashHex(`tx:${name}`);
    const vin = inputs.map((input, index) => {
      if ('outside' in input)
        return {
          txid: hashHex(`funding:${name}:${index}`),
          vout: index,
          sequence: 0xfffffffd,
          prevout: {
            value: btc(input.sats),
            scriptPubKey: { hex: input.outside.hex, address: input.outside.address },
          },
        };
      const key = `${input.txid}:${input.vout}`;
      if (this.spent.has(key)) throw new Error(`${name} spends ${key} twice.`);
      if (input.height > height) throw new Error(`${name} spends ${key} before it confirmed.`);
      this.spent.add(key);
      return {
        txid: input.txid,
        vout: input.vout,
        sequence: 0xfffffffd,
        prevout: {
          value: btc(input.sats),
          scriptPubKey: { hex: input.hex, address: input.address },
        },
      };
    });
    const inTotal = inputs.reduce((sum, input) => sum + input.sats, 0);
    const outTotal = outputs.reduce((sum, output) => sum + output.sats, 0);
    const fee = inTotal - outTotal;
    if (fee <= 0 || fee > 50_000) throw new Error(`${name} has an implausible fee of ${fee} sats.`);
    const vout = outputs.map((output, n) => ({
      n,
      value: btc(output.sats),
      scriptPubKey: { hex: output.hex, address: output.address },
    }));
    this.added.push({
      order: this.added.length,
      transaction: {
        txid,
        vin,
        vout,
        vsize: 11 + inputs.length * 68 + outputs.length * 34,
        status: {
          kind: 'confirmed',
          blockHeight: height,
          blocktime: timeAt(height),
          time: timeAt(height),
        },
      },
    });
    return {
      txid,
      coins: outputs.map((output, n) => ({
        txid,
        vout: n,
        sats: output.sats,
        height,
        address: output.address,
        hex: output.hex,
        wallet: output.wallet,
      })),
    };
  }

  /**
   * Wallet records as a completed scan leaves them: used addresses plus the gap, or the
   * wallet's scan floor when it is larger, with history.
   */
  finishWallets(): Wallet[] {
    const history = new Map<string, { tx_hash: string; height: number }[]>();
    for (const transaction of this.transactions) {
      const scripts = [
        ...transaction.vout.map((output) => output.scriptPubKey.address),
        ...transaction.vin.map((input) => input.prevout?.scriptPubKey.address),
      ];
      for (const address of new Set(scripts)) {
        if (!address) continue;
        const entries = history.get(address) ?? [];
        entries.push({ tx_hash: transaction.txid, height: transaction.status!.blockHeight! });
        history.set(address, entries);
      }
    }
    return (Object.entries(this.wallets) as [TestWalletKey, Wallet][]).map(([key, wallet]) => {
      const addresses: WalletAddress[] = [];
      for (const branch of [0, 1] as const) {
        const count = Math.max(
          (this.next.get(`${key}/${branch}`) ?? 0) + SCAN_GAP,
          walletScanFloor(wallet, branch),
        );
        for (const entry of deriveWalletAddresses(wallet, NETWORK, branch, 0, count)) {
          const entries = history.get(entry.address);
          addresses.push(entries ? { ...entry, history: entries } : entry);
        }
      }
      return {
        ...wallet,
        addresses,
        scannedAt: CREATED_AT,
        refreshedAt: CREATED_AT,
        scanComplete: true,
        scanGap: SCAN_GAP,
        scanLimit: 1000,
      };
    });
  }
}

/** Wallet addresses come from the app's own derivation; decode them back to their scripts. */
const scriptHexOf = (address: string) => bytesToHex(addressToScript(address, NETWORK));

// ---- Counterparties ---------------------------------------------------------------------------

const PARTIES = {
  kraken: { id: fixedUuid(101), name: 'Kraken', category: 'Exchange' },
  bitpanda: { id: fixedUuid(102), name: 'Bitpanda', category: 'Exchange' },
  coinbase: { id: fixedUuid(103), name: 'Coinbase', category: 'Exchange' },
  joe: { id: fixedUuid(104), name: 'Joe (P2P)', category: 'P2P cash' },
  bisq: { id: fixedUuid(105), name: 'Bisq trade', category: 'P2P online' },
  parents: { id: fixedUuid(106), name: 'Parents', category: 'Family' },
  krakenAccount: { id: fixedUuid(107), name: 'Kraken account', category: 'Own account' },
  phoenix: { id: fixedUuid(108), name: 'Phoenix' },
  aqua: { id: fixedUuid(109), name: 'Aqua' },
  walletOfSatoshi: { id: fixedUuid(110), name: 'Wallet of Satoshi' },
  hardwareShop: { id: fixedUuid(201), name: 'Hardware shop', category: 'Merchant' },
  friendLoan: { id: fixedUuid(202), name: 'Friend loan', category: 'Friend' },
  anna: { id: fixedUuid(203), name: 'P2P sale to Anna', category: 'P2P buyer' },
  bisqBuyer: { id: fixedUuid(204), name: 'P2P sale on Bisq', category: 'P2P buyer' },
  channels: { id: fixedUuid(205), name: 'Lightning channels', category: 'Lightning' },
} as const;
export type TestPartyKey = keyof typeof PARTIES;
export const TEST_PARTIES: Readonly<Record<TestPartyKey, { id: string; name: string }>> = PARTIES;

/** Ramp kinds as the counterparty editor records them; each applies its usual class. */
const RAMPS: Partial<Record<TestPartyKey, { rampKind: RampKind; platform?: string }>> = {
  kraken: { rampKind: 'exchange' },
  bitpanda: { rampKind: 'exchange' },
  coinbase: { rampKind: 'exchange' },
  joe: { rampKind: 'p2p-cash' },
  bisq: { rampKind: 'p2p-online', platform: 'Bisq' },
  parents: { rampKind: 'gift' },
  krakenAccount: { rampKind: 'own-account' },
  hardwareShop: { rampKind: 'merchant' },
  bisqBuyer: { rampKind: 'p2p-online', platform: 'Bisq' },
};

/** Made-up evidence: the SHA-256 of a fixed text. No such file exists. */
export const TEST_EVIDENCE = {
  name: 'TEST-DATA bitpanda-statement.pdf',
  sha256: bytesToHex(sha256(encoder.encode('made-up test data: Bitpanda statement, not a file'))),
  note: 'Test data: a made-up hash of a fixed text, not of a real file.',
};

// ---- The story --------------------------------------------------------------------------------

interface Inflow {
  name: string;
  txid: string;
  wallet: TestWalletKey;
  sender?: TestPartyKey;
  kind?: 'kyc' | 'noKyc';
  eur?: number;
  premiumPercent?: number;
  /** Further trade details: fee, method, date, reference, evidence. */
  details?: FiatChange;
}
interface Outflow {
  name: string;
  txid: string;
  wallet: TestWalletKey;
  recipient?: TestPartyKey;
  eur?: number;
  premiumPercent?: number;
  details?: FiatChange;
}

/** Story landmarks the tests and the guided tour refer to. */
export interface TestWorkspaceStory {
  workspace: Workspace;
  wallets: Record<TestWalletKey, Wallet>;
  inflows: Inflow[];
  outflows: Outflow[];
  /** Transactions that only move coins between the user's wallets. */
  internal: string[];
  /** The one transaction that combines a KYC coin with a noKYC coin. */
  contamination: string;
  coinJoin: string;
  unlabeledInflow: string;
  unlabeledOutflow: string;
  /** `out:` references of a chain that stays KYC-only, in spending order. */
  kycChain: string[];
  /** `out:` references of a chain that stays noKYC-only, in spending order. */
  noKycChain: string[];
  /** The Post-mix coin that inherits the CoinJoin's outside inputs. */
  postMixCoin: string;
  /** Scenarios for ramps, bridges, possible own wallets, CoinJoins and the Umbrel node. */
  scenarios: TestWorkspaceScenarios;
}

export interface TestWorkspaceScenarios {
  ramps: { exchangeBuy: string; cashMeetup: string; sale: string };
  /** Own account at a KYC venue: withdrawals before, between and after two deposits. */
  krakenAccount: {
    withdrawals: { before: string; between: string; after: string };
    kycDeposit: string;
    noKycDeposit: string;
    afterCoin: string;
  };
  /** Untagged Lightning wallet: an early withdrawal and a pool of KYC and noKYC deposits, with
   * two balances read in the app. */
  phoenix: {
    checks: { date: string; sats: number; note: string }[];
    earlyWithdrawal: string;
    kycDeposit: string;
    noKycDeposit: string;
    withdrawal: string;
  };
  /** Two separate 1:1 swaps, one KYC and one noKYC. */
  boltz: { outputId: string; inflow: string }[];
  /** One N:M link combining a KYC and a noKYC payment, through the Aqua Liquid wallet. */
  sideSwap: { outputIds: string[]; inflows: string[]; via: string };
  /** A Lightning wallet with a single deposit and nothing withdrawn. */
  walletOfSatoshi: { deposit: string };
  ownWallets: {
    /** A to X to C, swept in full: an unconfirmed, high-scoring suggestion. */
    sweep: { address: string; transactions: string[] };
    /** Three outside hops, confirmed as an own wallet. */
    confirmed: { name: string; addresses: string[]; transactions: string[]; arrival: string };
    /** An outside input joins on the way. */
    mixed: { address: string; transactions: string[] };
    /** A round 0.01 BTC payment that later forwards into a wallet. */
    round: { address: string; transactions: string[] };
  };
  whirlpool: { transaction: string; postMixCoin: string };
  /** Buys & sells: a Kraken venue account, payment accounts and an unlinked trade. */
  trades: {
    krakenAccountId: string;
    /** Buys booked on the Kraken account, oldest first (trade IDs). */
    krakenBuys: string[];
    /** Withdrawal trades linked to two of the account's on-chain withdrawals. */
    krakenWithdrawals: { tradeId: string; txid: string; feeSats: number }[];
    paymentAccounts: { cash: string; n26: string; sparkasse: string; revolut: string };
    /** Purchases and sales on chain that name a payment account (transaction IDs). */
    bitpandaBuy: string;
    cashBuy: string;
    bisqBuy: string;
    sale: string;
    /** A cash meetup recorded by hand, not linked to any transaction yet. */
    unlinked: string;
  };
  umbrel: {
    /** Receive index past the gap limit of 20. */
    farReceive: { index: number; address: string; transaction: string };
    nestedChange: { address: string; transaction: string };
    taprootChange: { address: string; transaction: string };
  };
}

const out = (coin: Coin) => `out:${coin.txid}:${coin.vout}`;

/** Build the test workspace. Deterministic: every call returns an identical document. */
export function buildTestWorkspace(): TestWorkspaceStory {
  const wallets = {
    ...Object.fromEntries(
      WALLET_PLANS.map((plan, index) => [
        plan.key,
        {
          id: fixedUuid(index + 1),
          name: plan.name,
          key: accountKey(plan),
          scriptType: plan.scriptType,
          color: plan.color,
          addresses: [],
        } as Wallet,
      ]),
    ),
    ...umbrelWallets(),
  } as Record<TestWalletKey, Wallet>;
  const story = new StoryBuilder(wallets);
  const inflows: Inflow[] = [];
  const outflows: Outflow[] = [];
  const internal: string[] = [];
  const labels: [string, string, string?][] = [];

  const exchanges = {
    kraken: outsideAddress('Kraken hot wallet'),
    bitpanda: outsideAddress('Bitpanda hot wallet'),
    coinbase: outsideAddress('Coinbase hot wallet', 'p2tr'),
  };
  /** An exchange withdrawal: the exchange's hot wallet pays the user and keeps change. */
  const exchangeBuy = (
    sender: 'kraken' | 'bitpanda' | 'coinbase',
    wallet: TestWalletKey,
    month: number,
    day: number,
    eur: number,
  ) => {
    const sats = satsForEur(eur, month);
    const name = `${sender} buy ${month}-${day}`;
    const reserve = 25_000_000 + sats * 3;
    const tx = story.add(
      name,
      at(month, day),
      [{ outside: exchanges[sender], sats: reserve }],
      [
        { ...story.address(wallet), sats },
        { ...exchanges[sender], sats: reserve - sats - 1_800 },
      ],
    );
    inflows.push({ name, txid: tx.txid, wallet, sender, kind: 'kyc', eur });
    return tx.coins[0];
  };
  const cashBuy = (
    sender: 'joe' | 'bisq',
    month: number,
    day: number,
    eur: number,
    premiumPercent: number,
  ) => {
    const sats = satsForEur(eur / (1 + premiumPercent / 100), month);
    const name = `${sender} cash buy ${month}-${day}`;
    const from =
      sender === 'joe'
        ? outsideAddress(`Joe wallet ${month}`)
        : outsideAddress(`Bisq escrow ${month}`, 'p2wsh');
    const tx = story.add(
      name,
      at(month, day),
      [{ outside: from, sats: sats + (sender === 'bisq' ? 150_000 : 0) + 1_200 }],
      [
        { ...story.address('p2p'), sats },
        ...(sender === 'bisq'
          ? [{ ...outsideAddress(`Bisq seller ${month}`), sats: 150_000 }]
          : []),
      ],
    );
    inflows.push({
      name,
      txid: tx.txid,
      wallet: 'p2p',
      sender,
      kind: 'noKyc',
      eur,
      premiumPercent,
    });
    return tx.coins[0];
  };
  /** Move coins between the user's wallets, all value to one destination less the fee. */
  const move = (
    name: string,
    height: number,
    coins: Coin[],
    to: Script & { wallet: TestWalletKey },
    label: string,
    fee = 1_400,
  ) => {
    const total = coins.reduce((sum, coin) => sum + coin.sats, 0);
    const tx = story.add(name, height, coins, [{ ...to, sats: total - fee }]);
    internal.push(tx.txid);
    labels.push([`tx:${tx.txid}`, label]);
    return tx.coins[0];
  };
  /** Pay an outside address and return change to the spending wallet's change branch. */
  const pay = (
    name: string,
    height: number,
    coins: Coin[],
    wallet: TestWalletKey,
    payee: Script,
    sats: number,
    flow: Omit<Outflow, 'name' | 'txid' | 'wallet'>,
    label?: string,
  ) => {
    const total = coins.reduce((sum, coin) => sum + coin.sats, 0);
    const fee = 1_600;
    const tx = story.add(name, height, coins, [
      { ...payee, sats },
      { ...story.address(wallet, 1), sats: total - sats - fee },
    ]);
    outflows.push({ name, txid: tx.txid, wallet, ...flow });
    if (label) labels.push([`tx:${tx.txid}`, label]);
    return { payment: tx.coins[0], change: tx.coins[1], txid: tx.txid };
  };

  // Kraken: a monthly euro savings plan into Savings (Sparrow), months 0 to 15. `at` books
  // each due purchase before any later event so the history stays in block order.
  const dca: Coin[] = [];
  let booking = false;
  function at(month: number, day: number) {
    const height = heightAt(month, day);
    if (!booking) {
      booking = true;
      while (dca.length < 16 && heightAt(dca.length, 3) <= height)
        dca.push(
          exchangeBuy('kraken', 'savings', dca.length, 3, [250, 300, 250, 400][dca.length % 4]),
        );
      booking = false;
    }
    return height;
  }
  // Joe (P2P) and Bisq trade: noKYC cash purchases into the P2P stack, with a premium.
  const joe1 = cashBuy('joe', 1, 12, 650, 8);
  const coinbase1 = exchangeBuy('coinbase', 'spending', 1, 20, 1_200);
  const bitpanda1 = exchangeBuy('bitpanda', 'savings', 2, 9, 2_500);

  const parentsGift = story.add(
    'parents gift',
    at(3, 24),
    [{ outside: outsideAddress('Parents wallet'), sats: 2_084_000 }],
    [
      { ...story.address('parents'), sats: 2_000_000 },
      { ...outsideAddress('Parents wallet change'), sats: 82_600 },
    ],
  );
  inflows.push({
    name: 'parents gift',
    txid: parentsGift.txid,
    wallet: 'parents',
    sender: 'parents',
    kind: 'noKyc',
  });
  labels.push([`tx:${parentsGift.txid}`, 'Gift from parents', 'A gift, so no KYC record exists.']);

  const hardware1 = pay(
    'hardware shop 1',
    at(3, 28),
    [coinbase1],
    'spending',
    outsideAddress('Hardware shop invoice 1'),
    420_000,
    { recipient: 'hardwareShop' },
    'Hardware wallet',
  );
  const bisq1 = cashBuy('bisq', 4, 6, 1_000, 4);

  // The one inflow nobody labelled: it waits in the Provenance worklist.
  const unlabeled = story.add(
    'unlabeled inflow',
    at(4, 17),
    [{ outside: outsideAddress('Unknown sender'), sats: 391_300 }],
    [
      { ...story.address('spending'), sats: 310_000 },
      { ...outsideAddress('Unknown sender change'), sats: 80_000 },
    ],
  );
  inflows.push({ name: 'unlabeled inflow', txid: unlabeled.txid, wallet: 'spending' });

  // KYC-only chain: DCA coins consolidate into cold storage and move on three more times.
  const cold1 = move(
    'consolidate dca 1',
    at(5, 1),
    [...dca.slice(0, 5), bitpanda1],
    story.address('cold'),
    'Consolidate savings into cold storage',
    2_600,
  );
  const joe2 = cashBuy('joe', 6, 2, 800, 7);
  const cold2 = move(
    'rotate cold 1',
    at(6, 15),
    [cold1],
    story.address('cold'),
    'Rotate cold storage address',
  );

  // noKYC-only chain: consolidate the first P2P buys, then hop and sell to Anna twice.
  const p2pConsolidated = move(
    'consolidate p2p',
    at(7, 4),
    [joe1, bisq1],
    story.address('p2p', 1),
    'Consolidate P2P stack',
  );
  const bitpanda2 = exchangeBuy('bitpanda', 'savings', 7, 21, 1_800);
  const coinbase2 = exchangeBuy('coinbase', 'spending', 8, 11, 900);
  const p2pFresh = move(
    'p2p fresh address',
    at(8, 26),
    [p2pConsolidated],
    story.address('p2p'),
    'Move to a fresh address',
  );
  const bisq2 = cashBuy('bisq', 9, 14, 1_100, 5);
  inflows.at(-1)!.details = { method: 'sepa' };

  const savingsConsolidated = move(
    'consolidate dca 2',
    at(10, 2),
    [...dca.slice(5, 10), bitpanda2],
    story.address('savings', 1),
    'Consolidate savings',
    2_600,
  );
  const anna1 = pay(
    'sale to anna 1',
    at(10, 19),
    [p2pFresh],
    'p2p',
    outsideAddress('Anna wallet 1'),
    600_000,
    { recipient: 'anna', eur: 655, premiumPercent: 5 },
    'Cash sale to Anna',
  );

  // A CoinJoin-like transaction: five equal 0.01 BTC outputs, four other participants.
  const participants = [1, 2, 3, 4].map((n) => ({
    input: outsideAddress(`CoinJoin participant ${n} input`),
    output: outsideAddress(`CoinJoin participant ${n} output`),
    change: outsideAddress(`CoinJoin participant ${n} change`),
    sats: 1_000_000 + n * 37_000,
  }));
  const coinJoinChange = story.address('p2p', 1);
  const coinJoin = story.add(
    'coinjoin',
    at(11, 8),
    [bisq2, ...participants.map((p) => ({ outside: p.input, sats: p.sats }))],
    [
      { ...story.address('postmix'), sats: 1_000_000 },
      ...participants.map((p) => ({ ...p.output, sats: 1_000_000 })),
      { ...coinJoinChange, sats: bisq2.sats - 1_000_000 - 2_000 },
      ...participants.map((p) => ({ ...p.change, sats: p.sats - 1_000_000 - 2_000 })),
    ],
  );
  labels.push([
    `tx:${coinJoin.txid}`,
    'CoinJoin round',
    'Five equal outputs; the other inputs belong to unknown participants.',
  ]);

  const cold3 = move(
    'savings to cold',
    at(11, 20),
    [savingsConsolidated],
    story.address('cold'),
    'Send savings to cold storage',
  );
  const friendLoan = pay(
    'friend loan',
    at(12, 5),
    [parentsGift.coins[0]],
    'parents',
    outsideAddress('Friend wallet'),
    800_000,
    { recipient: 'friendLoan' },
    'Loan to a friend',
  );
  const p2pHop = move(
    'p2p hop',
    at(12, 22),
    [anna1.change],
    story.address('p2p'),
    'Move sale change',
  );
  const cold4 = move(
    'consolidate cold',
    at(13, 9),
    [cold2, cold3],
    story.address('cold'),
    'Consolidate cold storage',
  );
  const postMix = move(
    'post-mix hop',
    at(14, 3),
    [coinJoin.coins[0]],
    story.address('postmix'),
    'Post-mix spend to self',
  );

  // The unlabeled outflow: the unknown inflow pays someone nobody recorded.
  const unknownPayment = pay(
    'unlabeled outflow',
    at(14, 18),
    [{ ...unlabeled.coins[0] }],
    'spending',
    outsideAddress('Unknown recipient', 'p2tr'),
    180_000,
    {},
  );
  const cold5 = move(
    'rotate cold 2',
    at(15, 12),
    [cold4],
    story.address('cold'),
    'Rotate cold storage address',
  );

  // The contamination event: KYC change from Coinbase combined with Joe's noKYC coin.
  const contamination = move(
    'combine kyc and nokyc',
    at(16, 7),
    [hardware1.change, joe2],
    story.address('spending'),
    'Combine coins for a larger purchase',
  );
  pay(
    'hardware shop 2',
    at(17, 3),
    [contamination, coinbase2],
    'spending',
    outsideAddress('Hardware shop invoice 2'),
    950_000,
    { recipient: 'hardwareShop' },
    'Laptop',
  );
  move(
    'consolidate dca 3',
    at(17, 20),
    dca.slice(10),
    story.address('cold'),
    'Consolidate savings into cold storage',
    2_600,
  );
  const anna2 = pay(
    'sale to anna 2',
    at(18, 9),
    [p2pHop],
    'p2p',
    outsideAddress('Anna wallet 2'),
    500_000,
    { recipient: 'anna', eur: 488.5, premiumPercent: 6 },
    'Cash sale to Anna',
  );
  outflows.at(-1)!.details = { method: 'cash' };
  // A late Coinbase purchase that is still unspent in Spending.
  exchangeBuy('coinbase', 'spending', 21, 10, 700);
  move(
    'parents hop',
    at(23, 2),
    [friendLoan.change],
    story.address('parents'),
    'Move the rest of the gift',
  );

  // ---- Scenarios: ramps, own accounts, swaps, possible own wallets, mixes, Umbrel ----
  // These follow the main story in mid and late 2026. Transactions are put in block order
  // when the document is assembled, so each scenario reads top to bottom.

  /** Calendar date some days before a block, as a trade date. */
  const tradeDate = (height: number, daysBefore: number) =>
    new Date((timeAt(height) - daysBefore * 86_400) * 1000).toISOString().slice(0, 10);
  /** A withdrawal from an outside service that keeps its own change. */
  const withdraw = (
    name: string,
    height: number,
    from: Script,
    to: Script & { wallet: TestWalletKey },
    sats: number,
    sender?: TestPartyKey,
    label?: string,
  ) => {
    const reserve = 30_000_000;
    const tx = story.add(
      name,
      height,
      [{ outside: from, sats: reserve }],
      [
        { ...to, sats },
        { ...from, sats: reserve - sats - 1_500 },
      ],
    );
    inflows.push({ name, txid: tx.txid, wallet: to.wallet, sender });
    if (label) labels.push([`tx:${tx.txid}`, label]);
    return tx.coins[0];
  };
  /** A swap service paying the user from its own funds, with no change. */
  const swapIn = (
    name: string,
    height: number,
    from: Script,
    to: Script & { wallet: TestWalletKey },
    sats: number,
    label: string,
  ) => {
    const tx = story.add(name, height, [{ outside: from, sats: sats + 1_000 }], [{ ...to, sats }]);
    inflows.push({ name, txid: tx.txid, wallet: to.wallet });
    labels.push([`tx:${tx.txid}`, label]);
    return tx.coins[0];
  };

  // Ramps: a Bitpanda buy with its fee, method, reference and a statement, a cash meetup with
  // a premium and a sale on Bisq with a premium and a trade fee.
  const bitpanda3 = exchangeBuy('bitpanda', 'savings', 18, 12, 3_000);
  inflows.at(-1)!.details = {
    feeAmount: 44.85,
    feeCurrency: 'EUR',
    method: 'sepa',
    tradeDate: tradeDate(at(18, 12), 2),
    externalRef: 'TEST-BP-2026-0001',
    evidence: [TEST_EVIDENCE],
  };
  const exchangeBuyTx = inflows.at(-1)!.txid;
  const joe3 = cashBuy('joe', 18, 15, 4_000, 6);
  inflows.at(-1)!.details = { method: 'cash', tradeDate: tradeDate(at(18, 15), 0) };
  const cashMeetupTx = inflows.at(-1)!.txid;
  const bisqSale = pay(
    'sale on bisq',
    at(18, 20),
    [anna2.change],
    'p2p',
    outsideAddress('Bisq buyer'),
    400_000,
    {
      recipient: 'bisqBuyer',
      eur: 387.3,
      premiumPercent: 3,
      details: {
        feeAmount: 0.00012,
        feeCurrency: 'BTC',
        method: 'sepa',
        externalRef: 'TEST-BISQ-0002',
      },
    },
    'Sale on Bisq',
  );

  // Kraken account: the user's own account at a KYC venue. A withdrawal before any deposit,
  // a KYC deposit, a withdrawal, a noKYC deposit (disclosed to Kraken) and a last withdrawal
  // (to the Umbrel node, further below) that carries both.
  const krakenAccount = outsideAddress('Kraken account withdrawals');
  const krakenBefore = withdraw(
    'kraken account withdrawal 1',
    at(19, 2),
    krakenAccount,
    story.address('spending'),
    300_000,
    'krakenAccount',
  );
  const krakenKycDeposit = pay(
    'kraken account kyc deposit',
    at(19, 8),
    [bitpanda3],
    'savings',
    outsideAddress('Kraken deposit address 1'),
    1_500_000,
    { recipient: 'krakenAccount' },
    'Deposit to Kraken',
  );
  const krakenBetween = withdraw(
    'kraken account withdrawal 2',
    at(19, 15),
    krakenAccount,
    story.address('spending'),
    400_000,
    'krakenAccount',
  );
  const krakenNoKycDeposit = pay(
    'kraken account nokyc deposit',
    at(19, 22),
    [joe3],
    'p2p',
    outsideAddress('Kraken deposit address 2'),
    800_000,
    { recipient: 'krakenAccount' },
    'Deposit cash coins to Kraken',
  );

  // Phoenix: an untagged Lightning wallet. Its first withdrawal comes before anything was
  // sent to it; then a KYC and a noKYC top-up pool together and a withdrawal carries both.
  const phoenixNode = outsideAddress('Phoenix service', 'p2tr');
  const phoenixEarly = withdraw(
    'phoenix withdrawal 1',
    at(19, 5),
    phoenixNode,
    story.address('spending'),
    150_000,
    'phoenix',
  );
  const phoenixKyc = pay(
    'phoenix kyc deposit',
    at(20, 4),
    [krakenBefore],
    'spending',
    outsideAddress('Phoenix swap-in 1', 'p2tr'),
    250_000,
    { recipient: 'phoenix' },
    'Top up Phoenix',
  );
  const phoenixNoKyc = pay(
    'phoenix nokyc deposit',
    at(20, 9),
    [krakenNoKycDeposit.change],
    'p2p',
    outsideAddress('Phoenix swap-in 2', 'p2tr'),
    200_000,
    { recipient: 'phoenix' },
    'Top up Phoenix',
  );
  const phoenixLater = withdraw(
    'phoenix withdrawal 2',
    at(20, 14),
    phoenixNode,
    story.address('spending'),
    300_000,
    'phoenix',
  );
  const phoenixWithdrawal = inflows.at(-1)!.txid;

  // Boltz: two separate 1:1 swaps out and back in, one KYC and one noKYC.
  const boltzOut1 = pay(
    'boltz swap out 1',
    at(20, 18),
    [krakenBetween],
    'spending',
    outsideAddress('Boltz lockup 1', 'p2tr'),
    200_000,
    {},
    'Boltz swap out',
  );
  const boltzIn1 = swapIn(
    'boltz swap in 1',
    at(20, 18) + 3,
    outsideAddress('Boltz claim 1', 'p2tr'),
    story.address('savings'),
    198_900,
    'Boltz swap back in',
  );
  const boltzOut2 = pay(
    'boltz swap out 2',
    at(21, 2),
    [phoenixNoKyc.change],
    'p2p',
    outsideAddress('Boltz lockup 2', 'p2tr'),
    150_000,
    {},
    'Boltz swap out',
  );
  const boltzIn2 = swapIn(
    'boltz swap in 2',
    at(21, 2) + 4,
    outsideAddress('Boltz claim 2', 'p2tr'),
    story.address('p2p'),
    149_100,
    'Boltz swap back in',
  );

  // Umbrel LND: nested receive at index 0, a channel open with native change, a receive at
  // index 23 (past a gap limit of 20) and a channel open whose change goes to the taproot
  // account, which receives nothing else.
  const umbrelFunding = move(
    'fund umbrel',
    at(21, 5),
    [boltzOut1.change],
    story.addressAt('umbrelNested', 0, 0),
    'Fund the Umbrel node',
  );
  const channel1 = pay(
    'umbrel channel open 1',
    at(21, 8),
    [umbrelFunding],
    'umbrelNested',
    outsideAddress('Lightning channel 1', 'p2wsh'),
    150_000,
    { recipient: 'channels' },
    'Open a Lightning channel',
  );
  const umbrelFar = story.addressAt('umbrelNested', 0, 23);
  const krakenAfter = withdraw(
    'kraken account withdrawal 3',
    at(21, 12),
    krakenAccount,
    umbrelFar,
    1_200_000,
    'krakenAccount',
  );
  const umbrelTaprootChange = story.address('umbrelTaproot', 1);
  const channel2 = story.add(
    'umbrel channel open 2',
    at(21, 20),
    [krakenAfter],
    [
      { ...outsideAddress('Lightning channel 2', 'p2wsh'), sats: 800_000 },
      { ...umbrelTaprootChange, sats: krakenAfter.sats - 800_000 - 1_600 },
    ],
  );
  outflows.push({
    name: 'umbrel channel open 2',
    txid: channel2.txid,
    wallet: 'umbrelNested',
    recipient: 'channels',
  });
  labels.push([`tx:${channel2.txid}`, 'Open a second Lightning channel']);

  // SideSwap: a KYC and a noKYC payment swapped to Liquid and back in two payouts (N:M).
  const sideSwapOut1 = pay(
    'sideswap peg-in 1',
    at(21, 15),
    [krakenKycDeposit.change],
    'savings',
    outsideAddress('SideSwap peg-in 1'),
    500_000,
    {},
    'SideSwap swap to Liquid',
  );
  const sideSwapOut2 = pay(
    'sideswap peg-in 2',
    at(21, 15) + 1,
    [boltzOut2.change],
    'p2p',
    outsideAddress('SideSwap peg-in 2'),
    300_000,
    {},
    'SideSwap swap to Liquid',
  );
  const sideSwapPegOut = outsideAddress('SideSwap peg-out wallet');
  const sideSwapIn = [
    withdraw(
      'sideswap return 1',
      at(21, 16),
      sideSwapPegOut,
      story.address('spending'),
      600_000,
      undefined,
      'SideSwap swap back',
    ),
    withdraw(
      'sideswap return 2',
      at(21, 17),
      sideSwapPegOut,
      story.address('spending'),
      195_500,
      undefined,
      'SideSwap swap back',
    ),
  ];

  // A Whirlpool-shaped mix: a P2P coin is split to the pool size, then mixed with four other
  // participants into five equal 0.01 BTC outputs; one goes to Post-mix.
  const premixSplit = story.add(
    'whirlpool premix',
    at(21, 25),
    [sideSwapOut2.change],
    [
      { ...story.address('p2p', 1), sats: 1_003_500 },
      { ...story.address('p2p', 1), sats: sideSwapOut2.change.sats - 1_003_500 - 1_600 },
    ],
  );
  internal.push(premixSplit.txid);
  labels.push([`tx:${premixSplit.txid}`, 'Prepare a coin for Whirlpool']);
  const whirlpoolPeers = [1, 2, 3, 4].map((n) => ({
    input: outsideAddress(`Whirlpool peer ${n} input`),
    output: outsideAddress(`Whirlpool peer ${n} output`),
  }));
  const whirlpool = story.add(
    'whirlpool mix',
    at(22, 1),
    [premixSplit.coins[0], ...whirlpoolPeers.map((p) => ({ outside: p.input, sats: 1_003_500 }))],
    [
      ...whirlpoolPeers.slice(0, 2).map((p) => ({ ...p.output, sats: 1_000_000 })),
      { ...story.address('postmix'), sats: 1_000_000 },
      ...whirlpoolPeers.slice(2).map((p) => ({ ...p.output, sats: 1_000_000 })),
    ],
  );
  labels.push([`tx:${whirlpool.txid}`, 'Whirlpool mix']);

  // Possible own wallets. A: Savings sweeps to an outside address that sweeps on to Cold
  // storage within three blocks. Left as a suggestion.
  const sweepAddress = outsideAddress('Possible own wallet A');
  const sweep = story.add(
    'sweep to outside address',
    at(22, 3),
    [sideSwapOut1.change],
    [{ ...sweepAddress, sats: sideSwapOut1.change.sats - 1_400 }],
  );
  outflows.push({ name: 'sweep to outside address', txid: sweep.txid, wallet: 'savings' });
  const sweepArrival = story.add(
    'outside address to cold',
    at(22, 3) + 3,
    [sweep.coins[0]],
    [{ ...story.address('cold'), sats: sweep.coins[0].sats - 1_200 }],
  );
  inflows.push({ name: 'outside address to cold', txid: sweepArrival.txid, wallet: 'cold' });

  // B: a Coinbase coin passes three outside addresses (an old phone wallet) into Parents.
  // Confirmed as an own wallet below, so the Coinbase label reaches Parents.
  const coinbase3 = exchangeBuy('coinbase', 'spending', 19, 20, 1_500);
  const phone = [1, 2, 3].map((n) => outsideAddress(`Old phone wallet ${n}`, 'p2tr'));
  const toPhone = pay(
    'to old phone wallet',
    at(22, 10),
    [coinbase3],
    'spending',
    phone[0],
    912_300,
    {},
    'Send to the old phone wallet',
  );
  const phoneHops: string[] = [toPhone.txid];
  let phoneCoin = toPhone.payment;
  for (const [index, next] of [phone[1], phone[2], story.address('parents')].entries()) {
    const tx = story.add(
      `old phone hop ${index + 1}`,
      at(22, 12 + index * 2),
      [phoneCoin],
      [{ ...next, sats: phoneCoin.sats - 1_000 }],
    );
    phoneHops.push(tx.txid);
    phoneCoin = tx.coins[0];
  }
  labels.push([`tx:${phoneHops.at(-1)!}`, 'From the old phone wallet']);

  // C: an outside input joins the coin on its way into P2P stack.
  const mixedAddress = outsideAddress('Possible own wallet C');
  const toMixed = pay(
    'pay outside address c',
    at(22, 20),
    [toPhone.change],
    'spending',
    mixedAddress,
    270_000,
    {},
  );
  const mixedArrival = story.add(
    'outside input joins',
    at(22, 20) + 2,
    [toMixed.payment, { outside: outsideAddress('Stranger input'), sats: 130_000 }],
    [{ ...story.address('p2p'), sats: 270_000 + 130_000 - 1_200 }],
  );
  inflows.push({ name: 'outside input joins', txid: mixedArrival.txid, wallet: 'p2p' });

  // D: a round 0.01 BTC payment that moves on to Spending a month later.
  const roundAddress = outsideAddress('Possible own wallet D');
  const roundPayment = pay(
    'round payment',
    at(22, 15),
    [premixSplit.coins[1]],
    'p2p',
    roundAddress,
    1_000_000,
    {},
    'Round payment',
  );
  const roundArrival = story.add(
    'round payment forwarded',
    at(23, 15),
    [roundPayment.payment],
    [{ ...story.address('spending'), sats: 1_000_000 - 1_200 }],
  );
  inflows.push({ name: 'round payment forwarded', txid: roundArrival.txid, wallet: 'spending' });

  // Wallet of Satoshi: a Lightning wallet that only ever received a top-up on chain.
  const satoshiDeposit = pay(
    'wallet of satoshi deposit',
    at(23, 22),
    [phoenixLater],
    'spending',
    outsideAddress('Wallet of Satoshi swap-in'),
    100_000,
    { recipient: 'walletOfSatoshi' },
    'Top up Wallet of Satoshi',
  );

  // ---- Workspace document ----
  let workspace = createWorkspace(TEST_WORKSPACE_NAME, NETWORK);
  workspace = {
    ...workspace,
    id: TEST_WORKSPACE_ID,
    createdAt: CREATED_AT,
    description:
      'Made-up testnet4 data for trying Map Your Sats without a node. Keys come from a published test seed; never send funds to these addresses.',
    wallets: { definitions: story.finishWallets() },
    chainData: {
      ...workspace.chainData,
      transactions: Object.fromEntries(story.transactions.map((tx) => [tx.txid, tx])),
    },
  };
  const walletOf = (key: TestWalletKey) =>
    workspace.wallets.definitions.find((wallet) => wallet.id === wallets[key].id)!;
  // Phoenix, Aqua and Wallet of Satoshi are created from their templates, as the counterparty
  // picker and Add account in Accounts and swaps offer them: two Lightning wallets and a
  // Liquid wallet.
  for (const key of ['phoenix', 'aqua', 'walletOfSatoshi'] as const)
    workspace = createCounterpartyFromTemplate(
      workspace,
      RAMP_TEMPLATES.find((template) => template.name === PARTIES[key].name)!,
      PARTIES[key].id,
      PROVENANCE_CLASS_COLORS,
    );

  // Labels the way the Provenance worklists record them: senders, classes, recipients, EUR.
  for (const inflow of inflows) {
    if (inflow.sender) {
      const party = PARTIES[inflow.sender];
      const subject = walletTransactionCounterpartySubject(
        workspace,
        walletOf(inflow.wallet),
        inflow.txid,
        'received',
      );
      workspace = saveCounterparty(workspace, party, subject);
    }
    if (inflow.kind)
      workspace = setProvenanceClass(
        workspace,
        [`tx:${inflow.txid}`],
        inflow.kind,
        PROVENANCE_CLASS_COLORS,
      );
    if (inflow.eur !== undefined)
      workspace = setTransactionFiat(workspace, inflow.txid, {
        amount: inflow.eur,
        premiumPercent: inflow.premiumPercent,
        ...inflow.details,
      });
  }
  for (const outflow of outflows) {
    if (outflow.recipient) {
      const party = PARTIES[outflow.recipient];
      const subject = walletTransactionCounterpartySubject(
        workspace,
        walletOf(outflow.wallet),
        outflow.txid,
        'sent',
      )!;
      workspace = setCounterpartySelection(
        saveCounterparty(workspace, party),
        party.id,
        subject,
        'all',
      );
    }
    if (outflow.eur !== undefined)
      workspace = setTransactionFiat(workspace, outflow.txid, {
        amount: outflow.eur,
        premiumPercent: outflow.premiumPercent,
        ...outflow.details,
      });
  }
  // Ramp kinds as the counterparty editor sets them. Kraken account is an own account at a
  // KYC venue, so it also carries the KYC class; Phoenix stays untagged.
  for (const [key, ramp] of Object.entries(RAMPS))
    workspace = setCounterpartyRamp(
      workspace,
      PARTIES[key as TestPartyKey].id,
      ramp,
      PROVENANCE_CLASS_COLORS,
    );
  workspace = setProvenanceClass(
    workspace,
    [`party:${PARTIES.krakenAccount.id}`],
    'kyc',
    PROVENANCE_CLASS_COLORS,
  );

  // Links confirmed in the Provenance inflow worklist: two separate Boltz swaps and one
  // SideSwap link joining two payments and two payouts.
  workspace = linkInflowToOutflows(workspace, {
    id: fixedUuid(301),
    inflowTransactionId: boltzIn1.txid,
    outflowOutputIds: [out(boltzOut1.payment)],
    provider: 'boltz',
  });
  workspace = linkInflowToOutflows(workspace, {
    id: fixedUuid(302),
    inflowTransactionId: boltzIn2.txid,
    outflowOutputIds: [out(boltzOut2.payment)],
    provider: 'boltz',
  });
  workspace = linkInflowToOutflows(workspace, {
    id: fixedUuid(303),
    inflowTransactionId: sideSwapIn[0].txid,
    outflowOutputIds: [out(sideSwapOut1.payment), out(sideSwapOut2.payment)],
    provider: 'sideswap',
    note: 'Swapped to Liquid and back in two payouts.',
  });
  workspace = linkInflowToOutflows(workspace, {
    id: fixedUuid(304),
    inflowTransactionId: sideSwapIn[1].txid,
    outflowOutputIds: [out(sideSwapOut2.payment)],
    provider: 'sideswap',
  });
  // The swapped coins sat in Aqua as L-BTC between the swaps, so the link names Aqua.
  workspace = setBridgeVia(workspace, fixedUuid(303), PARTIES.aqua.id);

  // Balances read in the Phoenix app: 0.002 BTC the day before the first withdrawal (topped
  // up over Lightning before), 0.0002 BTC three days after the last one (paid out over
  // Lightning in between).
  const dayOf = (height: number) => new Date(timeAt(height) * 1000).toISOString().slice(0, 10);
  const phoenixChecks = [
    {
      date: dayOf(at(19, 5) - 144),
      sats: 200_000,
      note: 'Phoenix app, before the first withdrawal',
    },
    { date: dayOf(at(20, 14) + 3 * 144), sats: 20_000, note: 'Phoenix app' },
  ];
  for (const check of phoenixChecks)
    workspace = recordBalanceCheck(workspace, PARTIES.phoenix.id, check);

  // Buys & sells. Payment accounts as the user keeps them (made-up IBAN endings), a Kraken
  // venue account on the Kraken account counterparty with three buys and two of its
  // withdrawals linked, payment accounts on chain trades, and a hand-recorded cash meetup.
  const paymentAccounts = {
    cash: fixedUuid(411),
    n26: fixedUuid(412),
    sparkasse: fixedUuid(413),
    revolut: fixedUuid(414),
  };
  workspace = savePaymentAccount(workspace, {
    id: paymentAccounts.cash,
    name: 'Cash',
    type: 'cash',
  });
  workspace = savePaymentAccount(workspace, {
    id: paymentAccounts.n26,
    name: 'N26 current account',
    type: 'bank',
    ibanLast4: '0042',
  });
  workspace = savePaymentAccount(workspace, {
    id: paymentAccounts.sparkasse,
    name: 'Sparkasse',
    type: 'bank',
    ibanLast4: '1337',
  });
  workspace = savePaymentAccount(workspace, {
    id: paymentAccounts.revolut,
    name: 'Revolut',
    type: 'card',
  });
  const krakenAccountId = fixedUuid(401);
  workspace = createVenueAccount(workspace, {
    id: krakenAccountId,
    counterpartyId: PARTIES.krakenAccount.id,
    colors: PROVENANCE_CLASS_COLORS,
  });
  const isoAt = (height: number) => new Date(timeAt(height) * 1000).toISOString();
  const krakenBuys = [
    { day: 1, eur: 1_000, fee: 2.6 },
    { day: 16, eur: 1_500, fee: 3.9 },
    { day: 27, eur: 2_000, fee: 5.2 },
  ].map(({ day, eur, fee }, index) => {
    const trade: Trade = {
      id: fixedUuid(421 + index),
      kind: 'buy',
      occurredAt: isoAt(heightAt(18, day)),
      sats: satsForEur(eur, 18),
      fiatAmount: eur,
      fiatCurrency: 'EUR',
      feeAmount: fee,
      feeCurrency: 'EUR',
      method: 'sepa',
      externalRef: `TEST-KRAKEN-B${index + 1}`,
      source: 'kraken-ledger',
      accountId: krakenAccountId,
      paymentAccountId: paymentAccounts.n26,
    };
    workspace = saveTrade(workspace, trade);
    return trade.id;
  });
  const krakenWithdrawals = [
    { txid: krakenBetween.txid, height: at(19, 15), sats: 400_000, feeSats: 1_000 },
    { txid: krakenAfter.txid, height: at(21, 12), sats: 1_200_000, feeSats: 1_000 },
  ].map(({ txid, height, sats, feeSats }, index) => {
    const tradeId = fixedUuid(431 + index);
    workspace = saveTrade(workspace, {
      id: tradeId,
      kind: 'withdrawal',
      occurredAt: isoAt(height - 2),
      sats,
      feeAmount: feeSats,
      feeCurrency: 'BTC',
      externalRef: `TEST-KRAKEN-W${index + 1}`,
      source: 'kraken-ledger',
      accountId: krakenAccountId,
    });
    // Confirmed from the withdrawal's match suggestions.
    workspace = linkTradeToTransaction(workspace, tradeId, txid);
    return { tradeId, txid, feeSats };
  });
  const detail = (txid: string, fields: Partial<Trade>) => {
    workspace = saveTrade(workspace, { ...transactionTrade(workspace, txid)!, ...fields });
  };
  detail(exchangeBuyTx, { paymentAccountId: paymentAccounts.sparkasse });
  detail(cashMeetupTx, { paymentAccountId: paymentAccounts.cash });
  detail(bisq2.txid, { paymentAccountId: paymentAccounts.n26 });
  detail(bisqSale.txid, { paymentAccountId: paymentAccounts.n26 });
  detail(anna2.txid, { paymentAccountId: paymentAccounts.cash });
  const unlinkedTrade = fixedUuid(441);
  workspace = saveTrade(workspace, {
    id: unlinkedTrade,
    kind: 'buy',
    occurredAt: '2026-09-20',
    fiatAmount: 500,
    fiatCurrency: 'EUR',
    premiumPercent: 7,
    method: 'cash',
    counterpartyId: PARTIES.joe.id,
    walletId: wallets.p2p.id,
    paymentAccountId: paymentAccounts.cash,
    note: 'Test data: cash meetup, payout not matched yet.',
  });

  // The old phone wallet is confirmed from its suggestion, exactly as Provenance offers it.
  const phoneCluster = findPossibleOwnWallets(workspace).clusters.find((cluster) =>
    cluster.addresses.includes(phone[0].address),
  )!;
  const phoneWalletName = 'Old phone wallet';
  workspace = decideOwnWallet(workspace, {
    addresses: phoneCluster.addresses,
    status: 'confirmed',
    name: phoneWalletName,
  });
  for (const [id, label, note] of labels) {
    workspace = applyBatchLabel(workspace, [id], label);
    if (note) workspace = applyEntityNote(workspace, id, note);
  }
  workspace = applyEntityNote(
    workspace,
    `tx:${contamination.txid}`,
    'Contamination event: a KYC coin from Coinbase and a noKYC coin from Joe are spent together.',
  );
  workspace = applyEntityNote(
    workspace,
    `tx:${krakenNoKycDeposit.txid}`,
    'Disclosure: noKYC cash coins from Joe go to the KYC Kraken account.',
  );
  for (const txid of [contamination.txid, coinJoin.txid, krakenNoKycDeposit.txid, whirlpool.txid])
    workspace.annotations.entities[`tx:${txid}`].bookmarked = true;
  // Tag IDs are random when tags are created; fix them so the document is reproducible.
  workspace.annotations.tags = workspace.annotations.tags?.map((tag, index) => ({
    ...tag,
    id: fixedUuid(900 + index),
  }));
  workspace = ensureGraphMembership({
    ...workspace,
    view: { ...workspace.view, graphNodeIds: undefined },
  });

  return {
    workspace,
    wallets: Object.fromEntries(
      Object.keys(wallets).map((key) => [key, walletOf(key as TestWalletKey)]),
    ) as Record<TestWalletKey, Wallet>,
    inflows,
    outflows,
    internal,
    contamination: contamination.txid,
    coinJoin: coinJoin.txid,
    unlabeledInflow: unlabeled.txid,
    unlabeledOutflow: unknownPayment.txid,
    kycChain: [dca[0], cold1, cold2, cold4, cold5].map(out),
    noKycChain: [joe1, p2pConsolidated, p2pFresh, anna1.change, p2pHop, anna2.change].map(out),
    postMixCoin: out(postMix),
    scenarios: {
      ramps: { exchangeBuy: exchangeBuyTx, cashMeetup: cashMeetupTx, sale: bisqSale.txid },
      krakenAccount: {
        withdrawals: {
          before: krakenBefore.txid,
          between: krakenBetween.txid,
          after: krakenAfter.txid,
        },
        kycDeposit: krakenKycDeposit.txid,
        noKycDeposit: krakenNoKycDeposit.txid,
        afterCoin: out(krakenAfter),
      },
      phoenix: {
        checks: phoenixChecks,
        earlyWithdrawal: phoenixEarly.txid,
        kycDeposit: phoenixKyc.txid,
        noKycDeposit: phoenixNoKyc.txid,
        withdrawal: phoenixWithdrawal,
      },
      boltz: [
        { outputId: out(boltzOut1.payment), inflow: boltzIn1.txid },
        { outputId: out(boltzOut2.payment), inflow: boltzIn2.txid },
      ],
      sideSwap: {
        outputIds: [out(sideSwapOut1.payment), out(sideSwapOut2.payment)],
        inflows: sideSwapIn.map((coin) => coin.txid),
        via: PARTIES.aqua.id,
      },
      walletOfSatoshi: { deposit: satoshiDeposit.txid },
      ownWallets: {
        sweep: { address: sweepAddress.address, transactions: [sweep.txid, sweepArrival.txid] },
        confirmed: {
          name: phoneWalletName,
          addresses: phone.map((entry) => entry.address),
          transactions: phoneHops,
          arrival: out(phoneCoin),
        },
        mixed: { address: mixedAddress.address, transactions: [toMixed.txid, mixedArrival.txid] },
        round: {
          address: roundAddress.address,
          transactions: [roundPayment.txid, roundArrival.txid],
        },
      },
      whirlpool: { transaction: whirlpool.txid, postMixCoin: out(whirlpool.coins[2]) },
      trades: {
        krakenAccountId,
        krakenBuys,
        krakenWithdrawals,
        paymentAccounts,
        bitpandaBuy: exchangeBuyTx,
        cashBuy: cashMeetupTx,
        bisqBuy: bisq2.txid,
        sale: bisqSale.txid,
        unlinked: unlinkedTrade,
      },
      umbrel: {
        farReceive: { index: 23, address: umbrelFar.address, transaction: krakenAfter.txid },
        nestedChange: { address: channel1.change.address, transaction: channel1.txid },
        taprootChange: { address: umbrelTaprootChange.address, transaction: channel2.txid },
      },
    },
  };
}
