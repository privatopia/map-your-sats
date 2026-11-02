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
import { setTransactionFiat } from '../../src/Core/Workspace/Annotations/fiat';
import {
  saveCounterparty,
  setCounterpartySelection,
} from '../../src/Core/Workspace/Counterparties/counterparties';
import { walletTransactionCounterpartySubject } from '../../src/Core/Workspace/Counterparties/walletCounterpartySubjects';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import { setProvenanceClass } from '../../src/Core/Workspace/Provenance/provenanceTags';
import { deriveAddresses } from '../../src/Core/Workspace/Wallets/walletDerivation';
import type { Wallet, WalletAddress } from '../../src/Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../src/Core/Workspace/workspace';

/**
 * A made-up testnet4 workspace that tells one provenance story: KYC exchange buys, noKYC
 * cash purchases, a gift, internal moves, one contamination event, a CoinJoin-like
 * transaction and labelled payments. Every key comes from TEST_WORKSPACE_SEED_PHRASE below;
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

export type TestWalletKey = (typeof WALLET_PLANS)[number]['key'];

/** Account public keys derived from the public test seed. Private keys never leave this call. */
function accountKey(plan: Omit<WalletPlan, 'id'>): string {
  const seed = sha256(encoder.encode(TEST_WORKSPACE_SEED_PHRASE));
  return HDKey.fromMasterSeed(seed, plan.versions).derive(plan.path).publicExtendedKey;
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
  wallet?: TestWalletKey;
}
interface Destination extends Script {
  sats: number;
  wallet?: TestWalletKey;
}

class StoryBuilder {
  readonly transactions: Transaction[] = [];
  private readonly used = new Map<string, { branch: 0 | 1; index: number }[]>();
  private readonly next = new Map<string, number>();
  private readonly derived = new Map<string, WalletAddress[]>();
  private readonly spent = new Set<string>();
  private lastHeight = 0;

  constructor(private readonly wallets: Record<TestWalletKey, Wallet>) {}

  /** Next unused receive (0) or change (1) address of a wallet. */
  address(wallet: TestWalletKey, branch: 0 | 1 = 0): Script & { wallet: TestWalletKey } {
    const slot = `${wallet}/${branch}`;
    const index = this.next.get(slot) ?? 0;
    this.next.set(slot, index + 1);
    const { address, scriptHex } = this.walletAddress(wallet, branch, index);
    return { address, hex: scriptHex, wallet };
  }

  private walletAddress(wallet: TestWalletKey, branch: 0 | 1, index: number) {
    const slot = `${wallet}/${branch}`;
    let list = this.derived.get(slot);
    if (!list || list.length <= index) {
      const plan = this.wallets[wallet];
      list = deriveAddresses(plan.key, NETWORK, plan.scriptType, branch, 0, index + SCAN_GAP + 1);
      this.derived.set(slot, list);
    }
    const entry = list[index];
    const used = this.used.get(wallet) ?? [];
    if (!used.some((item) => item.branch === branch && item.index === index))
      used.push({ branch, index });
    this.used.set(wallet, used);
    return { address: entry.address, scriptHex: scriptHexOf(entry.address) };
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
    if (height < this.lastHeight) throw new Error(`${name} is out of story order.`);
    this.lastHeight = height;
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
    this.transactions.push({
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
    });
    return {
      txid,
      coins: outputs.map((output, n) => ({
        txid,
        vout: n,
        sats: output.sats,
        address: output.address,
        hex: output.hex,
        wallet: output.wallet,
      })),
    };
  }

  /** Wallet records as a completed scan leaves them: used addresses plus the gap, with history. */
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
    return Object.values(this.wallets).map((wallet) => {
      const plan = WALLET_PLANS.find((item) => item.name === wallet.name)!;
      const addresses: WalletAddress[] = [];
      for (const branch of [0, 1] as const) {
        const count = (this.next.get(`${plan.key}/${branch}`) ?? 0) + SCAN_GAP;
        for (const entry of deriveAddresses(
          wallet.key,
          NETWORK,
          wallet.scriptType,
          branch,
          0,
          count,
        )) {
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
  bisq: { id: fixedUuid(105), name: 'Bisq trade', category: 'P2P cash' },
  parents: { id: fixedUuid(106), name: 'Parents', category: 'Family' },
  hardwareShop: { id: fixedUuid(201), name: 'Hardware shop', category: 'Merchant' },
  friendLoan: { id: fixedUuid(202), name: 'Friend loan', category: 'Friend' },
  anna: { id: fixedUuid(203), name: 'P2P sale to Anna', category: 'P2P buyer' },
} as const;
export type TestPartyKey = keyof typeof PARTIES;
export const TEST_PARTIES: Readonly<Record<TestPartyKey, { id: string; name: string }>> = PARTIES;

// ---- The story --------------------------------------------------------------------------------

interface Inflow {
  name: string;
  txid: string;
  wallet: TestWalletKey;
  sender?: TestPartyKey;
  kind?: 'kyc' | 'noKyc';
  eur?: number;
  premiumPercent?: number;
}
interface Outflow {
  name: string;
  txid: string;
  wallet: TestWalletKey;
  recipient?: TestPartyKey;
  eur?: number;
  premiumPercent?: number;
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
}

const out = (coin: Coin) => `out:${coin.txid}:${coin.vout}`;

/** Build the test workspace. Deterministic: every call returns an identical document. */
export function buildTestWorkspace(): TestWorkspaceStory {
  const wallets = Object.fromEntries(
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
  ) as Record<TestWalletKey, Wallet>;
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
  // A late Coinbase purchase that is still unspent in Spending.
  exchangeBuy('coinbase', 'spending', 21, 10, 700);
  move(
    'parents hop',
    at(23, 2),
    [friendLoan.change],
    story.address('parents'),
    'Move the rest of the gift',
  );

  // ---- Workspace document ----
  let workspace = createWorkspace(TEST_WORKSPACE_NAME, NETWORK);
  workspace = {
    ...workspace,
    id: TEST_WORKSPACE_ID,
    createdAt: CREATED_AT,
    description:
      'Made-up testnet4 data for trying Chaingraph without a node. Keys come from a published test seed; never send funds to these addresses.',
    view: { ...workspace.view, dimensions: 2 },
    wallets: { definitions: story.finishWallets() },
    chainData: {
      ...workspace.chainData,
      transactions: Object.fromEntries(story.transactions.map((tx) => [tx.txid, tx])),
    },
  };
  const walletOf = (key: TestWalletKey) =>
    workspace.wallets.definitions.find((wallet) => wallet.id === wallets[key].id)!;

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
      });
  }
  for (const [id, label, note] of labels) {
    workspace = applyBatchLabel(workspace, [id], label);
    if (note) workspace = applyEntityNote(workspace, id, note);
  }
  workspace = applyEntityNote(
    workspace,
    `tx:${contamination.txid}`,
    'Contamination event: a KYC coin from Coinbase and a noKYC coin from Joe are spent together.',
  );
  for (const txid of [contamination.txid, coinJoin.txid])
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
  };
}
