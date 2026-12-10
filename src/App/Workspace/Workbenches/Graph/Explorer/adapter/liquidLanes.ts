import type { LiquidTransaction } from '../../../../../../Core/ChainData/liquidTransaction';
import { classifyLiquidAsset, isLbtc } from '../../../../../../Core/Liquid/assets';
import {
  inflowChainOf,
  outflowChainOf,
  type BridgeLink,
} from '../../../../../../Core/Workspace/Annotations/bridges';
import type { LiquidChainData } from '../../../../../../Core/Workspace/chainData';
import {
  liquidWalletBalance,
  liquidWalletTransactions,
  type LiquidWalletBalance,
} from '../../../../../../Core/Workspace/Wallets/liquidBalances';
import type { LiquidWallet } from '../../../../../../Core/Workspace/Wallets/wallets';
import type { GraphBoxEvent, GraphLane } from '../explorerContract';

/** Lane IDs of Liquid wallets; apart from wallet IDs and black box lanes. */
export const LIQUID_LANE_PREFIX = 'liquid:';
export const liquidLaneId = (walletId: string) => LIQUID_LANE_PREFIX + walletId;

/** One movement of a Liquid wallet: its own L-BTC change in one transaction. */
export interface LiquidLaneMovement {
  txid: string;
  /** Milliseconds since the epoch; absent while unconfirmed. */
  time?: number;
  /** Signed change of the wallet's L-BTC, in sats; absent when an own amount is unknown. */
  lbtcSats?: number;
  /** Stablecoins and other assets the transaction moved for the wallet, signed base units. */
  assets: { asset: string; amount: bigint }[];
  /** The Bitcoin transaction a confirmed peg or swap link joins it to. */
  bitcoinTxid?: string;
}

export interface LiquidLane {
  walletId: string;
  name: string;
  color: string;
  balance: LiquidWalletBalance;
  movements: LiquidLaneMovement[];
}

const outputTxid = (outputId: string) => outputId.split(':')[1] ?? '';

/** Bitcoin transactions confirmed links join to Liquid transactions, both directions. */
function linkedBitcoinTxids(bridges: readonly BridgeLink[] | undefined): Map<string, string> {
  const linked = new Map<string, string>();
  for (const bridge of bridges ?? []) {
    const outflow = outflowChainOf(bridge),
      inflow = inflowChainOf(bridge);
    if (outflow === inflow) continue;
    if (inflow === 'liquid' && bridge.outflowOutputIds[0])
      for (const txid of bridge.inflowTransactionIds)
        linked.set(txid, outputTxid(bridge.outflowOutputIds[0]));
    if (outflow === 'liquid' && bridge.inflowTransactionIds[0])
      for (const id of bridge.outflowOutputIds)
        linked.set(outputTxid(id), bridge.inflowTransactionIds[0]);
  }
  return linked;
}

/**
 * The wallet's change in one transaction. With the wallet's history read in full, every
 * transaction paying one of its scripts is loaded, so an input whose previous transaction is
 * missing spent someone else's coin. Otherwise that input might have been the wallet's, and the
 * movement's amount is unknown, as in Core provenance.
 */
function movementOf(
  transaction: LiquidTransaction,
  own: ReadonlySet<string>,
  chain: LiquidChainData,
  complete: boolean,
): Omit<LiquidLaneMovement, 'bitcoinTxid'> {
  const change = new Map<string, bigint>();
  let unknown = false;
  const add = (asset: string | undefined, amount: number | undefined, sign: 1n | -1n) => {
    if (asset === undefined || amount === undefined) {
      unknown = true;
      return;
    }
    change.set(asset, (change.get(asset) ?? 0n) + sign * BigInt(amount));
  };
  for (const input of transaction.vin) {
    // A peg-in input claims a Bitcoin output, never one of the wallet's Liquid coins.
    if (input.pegin) continue;
    const parent = chain.transactions[input.txid];
    if (!parent) {
      if (!complete) unknown = true;
      continue;
    }
    const previous = parent.vout.find((out) => out.n === input.vout);
    if (!previous) unknown = true;
    else if (previous.scriptPubKey && own.has(previous.scriptPubKey))
      add(previous.asset, previous.amount, -1n);
  }
  for (const output of transaction.vout)
    if (output.kind !== 'fee' && output.scriptPubKey && own.has(output.scriptPubKey))
      add(output.asset, output.amount, 1n);
  const lbtc = [...change].find(([asset]) => isLbtc(chain.network, asset))?.[1] ?? 0n;
  const status = transaction.status;
  return {
    txid: transaction.txid,
    ...(status?.kind === 'confirmed' && status.blocktime !== undefined
      ? { time: status.blocktime * 1000 }
      : {}),
    ...(unknown ? {} : { lbtcSats: Number(lbtc) }),
    assets: [...change]
      .filter(([asset, amount]) => amount !== 0n && !isLbtc(chain.network, asset))
      .map(([asset, amount]) => ({ asset, amount })),
  };
}

/**
 * The workspace's Liquid wallets for Flow: balance per asset, and the wallet's movements in
 * time order (unplaced last), each joined to the Bitcoin transaction of a confirmed peg or
 * swap link when there is one.
 */
export function liquidLanes(workspace: {
  wallets: { liquid?: readonly LiquidWallet[] };
  chainData: { liquid?: LiquidChainData };
  annotations: { bridges?: readonly BridgeLink[] };
}): LiquidLane[] {
  const chain = workspace.chainData.liquid;
  const wallets = workspace.wallets.liquid ?? [];
  if (!wallets.length) return [];
  const linked = linkedBitcoinTxids(workspace.annotations.bridges);
  return wallets.map((wallet) => {
    const own = new Set(wallet.addresses.map((address) => address.scriptPubKey));
    const balance = liquidWalletBalance(wallet, chain);
    const complete =
      wallet.scanComplete === true &&
      !wallet.historyLimitScripts?.length &&
      balance.missingTransactions === 0;
    const movements = chain
      ? liquidWalletTransactions(wallet, chain)
          .transactions.map((transaction) => {
            const bitcoinTxid = linked.get(transaction.txid);
            return {
              ...movementOf(transaction, own, chain, complete),
              ...(bitcoinTxid ? { bitcoinTxid } : {}),
            };
          })
          .filter((movement) => movement.lbtcSats !== 0 || movement.assets.length)
          .sort(
            (a, b) =>
              (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
              a.txid.localeCompare(b.txid),
          )
      : [];
    return {
      walletId: wallet.id,
      name: wallet.name,
      color: wallet.color,
      balance,
      movements,
    };
  });
}

/** The wallet's L-BTC balance in sats, from its unspent own outputs. */
export function liquidLbtcSats(lane: LiquidLane, network: LiquidChainData['network']): number {
  const lbtc = lane.balance.assets.find((asset) => isLbtc(network, asset.asset));
  return lbtc ? Number(lbtc.confirmed + lbtc.unconfirmed) : 0;
}

/** Non-bitcoin balances of a lane, known assets first, for the lane's name. */
export function liquidStableBalances(
  lane: LiquidLane,
  network: LiquidChainData['network'],
): { ticker: string; precision: number; amount: bigint }[] {
  return lane.balance.assets.flatMap((asset) => {
    const known = classifyLiquidAsset(network, asset.asset);
    const amount = asset.confirmed + asset.unconfirmed;
    return known.kind === 'known' && known.asset.role === 'fiat-stable' && amount > 0n
      ? [{ ticker: known.asset.ticker, precision: known.asset.precision, amount }]
      : [];
  });
}

/**
 * A Liquid wallet as a Flow lane: drawn like an own account, with its L-BTC moving in and out
 * over time, and its stablecoin balances named beside it. Movements joined to a Bitcoin
 * transaction by a confirmed link connect the lane to that transaction.
 */
export function liquidGraphLane(
  lane: LiquidLane,
  network: LiquidChainData['network'],
  names: { kind: string; stable: (amount: bigint, ticker: string, precision: number) => string },
): GraphLane {
  let balance = 0;
  let inSats = 0;
  let outSats = 0;
  let unknown = false;
  const events: GraphBoxEvent[] = [];
  for (const movement of lane.movements) {
    if (movement.lbtcSats === undefined) {
      unknown = true;
      continue;
    }
    if (!movement.lbtcSats) continue;
    balance += movement.lbtcSats;
    if (movement.lbtcSats > 0) inSats += movement.lbtcSats;
    else outSats -= movement.lbtcSats;
    events.push({
      ...(movement.time !== undefined ? { time: movement.time } : {}),
      direction: movement.lbtcSats > 0 ? 'in' : 'out',
      sats: movement.lbtcSats,
      balanceSats: balance,
      ...(movement.bitcoinTxid ? { txid: movement.bitcoinTxid } : {}),
    });
  }
  const stable = liquidStableBalances(lane, network).map((entry) =>
    names.stable(entry.amount, entry.ticker, entry.precision),
  );
  const balanceSats = liquidLbtcSats(lane, network);
  return {
    id: liquidLaneId(lane.walletId),
    label: [lane.name, ...stable].join(' · '),
    color: lane.color,
    group: 'account',
    box: {
      kind: 'liquid',
      kindName: names.kind,
      inSats,
      outSats,
      netSats: inSats - outSats,
      spentInsideSats: 0,
      receivedInsideSats: 0,
      balanceSats,
      incomplete: unknown || !lane.balance.complete,
      events,
    },
  };
}
