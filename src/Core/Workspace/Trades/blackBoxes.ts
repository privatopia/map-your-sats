import { isFiatMovement, isBtcCredit } from './tradeKinds';
import { sats } from '../../Bitcoin';
import { formatBitcoinAmount } from '../../Formatting';
import type { BridgeProvider } from '../Annotations/bridges';
import type { BalanceCheck } from '../Counterparties/counterpartyRecords';
import {
  BLACK_BOX_KIND_NAMES,
  blackBoxKind,
  type BlackBoxKind,
} from '../Counterparties/ownAccounts';
import { counterpartyClass } from '../Counterparties/rampProfiles';
import { outpointReference } from '../entityReferences';
import { lightningLedger, lightningSteps } from '../Lightning/ledger';
import type { LightningEntry, LightningEntryKind } from '../Lightning/lightningRecords';
import type { SmallPaymentSummary } from '../Lightning/smallPayments';
import {
  provenanceStatus,
  transactionProvenanceStatus,
  type ProvenanceResult,
  type ProvenanceStatus,
} from '../Provenance/provenance';
import type { Workspace } from '../workspace';
import { counterpartyLabel, fifoInputRows, receivedSats, type LedgerRow } from './ledger';
import { liquidTransactionTime } from './liquidSwapTrades';
import { creditFeeBookings } from './pooledFifo';
import type { VenueAccount } from './tradeRecords';

/**
 * Black boxes: the user's own accounts outside their on-chain wallets (exchange accounts,
 * Lightning, Liquid, ecash and other custodial wallets). Each is an `own-account` counterparty,
 * optionally with a venue account in Trades. Only what crosses the chain is seen: deposits
 * from the wallets, withdrawals into them, swaps and pegs linked through the account, and
 * trades booked on its venue account. An imported Lightning ledger places what happened
 * inside; without one, balances the user read in the account explain the rest as spent or
 * received inside. Pure: derived from the workspace, the trade ledger and provenance.
 */

export type AccountMovementKind =
  | 'affiliate-credit'
  | 'rebate-credit'
  | 'buy'
  | 'sell'
  | 'fee'
  | 'deposit'
  | 'withdrawal'
  | 'spent-inside'
  | 'received-inside';

export interface AccountMovement {
  /** Trade ID, `tx:<txid>` for an on-chain movement no trade describes, `check:<date>`
   * for what a recorded balance says happened inside, `lightning:<entry ID>` for a Lightning
   * ledger entry, or `lightning-tx:<txid>` for what the ledger adds to an on-chain movement
   * (such as a swap fee). */
  id: string;
  kind: AccountMovementKind;
  /** Milliseconds since the epoch; absent for an unconfirmed or unplaced transaction. */
  time?: number;
  /** Signed change of the account balance in sats. */
  sats: number;
  /** BTC fee charged on top, in sats (already included in `sats`). */
  feeSats?: number;
  txid?: string;
  tradeId?: string;
  /** Moved through a confirmed link (a swap or peg) that names this account. */
  bridgeId?: string;
  provider?: BridgeProvider;
  /** The recorded balance an inside movement comes from. */
  checkDate?: string;
  /** The Lightning ledger entries an inside movement comes from. */
  lightningEntryIds?: string[];
  lightningKind?: LightningEntryKind;
}

export interface BalanceCheckResult {
  check: BalanceCheck;
  /** End of the recorded day, in milliseconds. */
  time: number;
  /** Balance the movements give at that time, from the previous recorded balance on. */
  derivedSats: number;
  /** Recorded less derived when negative: paid from the account without crossing the chain. */
  spentInsideSats: number;
  /** Recorded less derived when positive: received inside, such as Lightning payments. */
  receivedInsideSats: number;
  /** After this balance, more left the account than it and later deposits explain. */
  overdrawnAfter: boolean;
  /** A Lightning ledger covers the day, so the ledger places the movements inside and this
   * balance only checks them. */
  ledgerCovered?: boolean;
  /** Recorded less derived, when a ledger covers the day and they differ by more than
   * rounding. Nothing is invented to close the gap. */
  mismatchSats?: number;
}

export type BlackBoxIssue =
  /** A withdrawal came before enough was deposited or recorded. */
  | 'withdrawal-before-deposit'
  /** Trades without a BTC amount: the balance is incomplete. */
  | 'unknown-amounts'
  /** A link through the account names a payment that is not loaded. */
  | 'unloaded-link'
  /** A recorded balance is followed by more withdrawals than it covers, or disagrees with
   * the Lightning ledger covering its day. */
  | 'inconsistent-balance';

export interface BlackBox {
  /** The account's own-account counterparty. */
  counterpartyId: string;
  /** Venue account in Trades, when trades are booked on the account. */
  account?: VenueAccount;
  name: string;
  kind: BlackBoxKind;
  /** The user chose the kind; otherwise it is derived from the name. */
  kindChosen: boolean;
  /** Every movement in time order, with inside movements from the Lightning ledger and
   * recorded balances. */
  movements: AccountMovement[];
  /** Balance after each placed movement, for a chart. */
  series: { time: number; balanceSats: number }[];
  boughtSats: number;
  creditedSats: number;
  soldSats: number;
  depositedSats: number;
  /** Including BTC withdrawal fees. */
  withdrawnSats: number;
  /** BTC fees the records name. */
  feeSats: number;
  /** Deposits and buys. */
  inSats: number;
  /** Withdrawals (with their fees), sells and fee charges. */
  outSats: number;
  /** In less out, from on-chain movements and trades alone. */
  netSats: number;
  spentInsideSats: number;
  receivedInsideSats: number;
  /** Current balance: the latest recorded balance plus what moved after it. A balance on a
   * day the Lightning ledger covers only checks, so there the ledger's balance carries on. */
  balanceSats: number;
  checks: BalanceCheckResult[];
  /** Class of what comes out: the venue's own class combined with every deposit's. */
  status: ProvenanceStatus;
  /** More left than the records explain at some point. */
  overdrawn: boolean;
  unknownAmounts: number;
  issues: BlackBoxIssue[];
  /** Some movement is missing or unknown, so the balance may be wrong. */
  incomplete: boolean;
  /** Change of channel opens from coins in the account, kept in it because the node's
   * on-chain wallet is not a wallet of the workspace. The balance is right; adding that wallet
   * tracks the change on its own. */
  nodeWalletChangeSats?: number;
  /** Lightning entries under the small-payment threshold (version 11): "37 small payments,
   * 41,200 sats in, 12,900 out, not classified". They count in the balance in full; `guard`
   * says the small receipts passed 5 % of what entered, so withdrawals carry "small
   * unclassified receipts". Present only when the threshold ignores an entry. */
  smallPayments?: SmallPaymentSummary;
}

type BoxWorkspace = Pick<Workspace, 'annotations' | 'counterparties' | 'trades' | 'chainData'> &
  Partial<Pick<Workspace, 'lightning'>>;

/** A recorded balance read in the app may differ from the msat ledger by rounding. */
const LEDGER_ROUNDING_SATS = 1;

/** The block time of a transaction on its own chain, in ms; absent while unconfirmed. */
const blockTime = (workspace: BoxWorkspace, txid: string, chain?: 'liquid') => {
  if (chain === 'liquid') {
    const time = liquidTransactionTime(workspace, txid);
    return time === undefined ? undefined : Date.parse(time);
  }
  const time = workspace.chainData.transactions[txid]?.status?.blocktime;
  return time === undefined ? undefined : time * 1000;
};
const endOfDay = (date: string) => Date.parse(`${date}T23:59:59.999Z`);
const startOfDay = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
const byTime = (a: AccountMovement, b: AccountMovement) =>
  (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
  a.id.localeCompare(b.id);

/** Movements of one account from trades, pooled payments and receipts, and links through it. */
function chainAndTradeMovements(
  workspace: BoxWorkspace,
  counterpartyId: string,
  account: VenueAccount | undefined,
  rows: readonly LedgerRow[],
  provenance: ProvenanceResult | undefined,
  withheld: ReadonlySet<string>,
): {
  movements: AccountMovement[];
  unknownAmounts: number;
  unloadedLink: boolean;
  /** Outputs deposited into the account, by outpoint, with their value in sats. */
  depositedOutputs: Map<string, number>;
} {
  const movements: AccountMovement[] = [];
  const depositedOutputs = new Map<string, number>();
  const tradeTxids = new Set<string>();
  let unknownAmounts = 0;
  for (const row of account ? rows : []) {
    if (row.accountId !== account!.id || !row.kind || isFiatMovement(row.kind)) continue;
    // A BTC fee booking tied to a credit was withheld from the credit's booked net amount, as
    // German FIFO reads it, so it debits nothing more.
    if (withheld.has(row.id)) continue;
    if (row.trade.txid) tradeTxids.add(row.trade.txid);
    const fee = row.feeSats ?? 0;
    if (row.kind !== 'fee' && row.sats === undefined) {
      unknownAmounts++;
      continue;
    }
    const sats = row.sats ?? 0;
    // Buys and deposits credit the BTC amount; sells and withdrawals debit it plus a BTC fee.
    // Bitvavo buys carry the executed (gross) BTC quantity and a separate withheld fee.
    const credited = row.kind === 'buy' && row.trade.source === 'bitvavo' ? sats - fee : sats;
    const change =
      isBtcCredit(row.kind) || row.kind === 'buy' || row.kind === 'deposit'
        ? credited
        : row.kind === 'fee'
          ? -fee
          : -(sats + fee);
    movements.push({
      id: row.id,
      kind: row.kind,
      time: row.time,
      sats: change,
      ...(fee ? { feeSats: fee } : {}),
      ...(row.trade.txid ? { txid: row.trade.txid } : {}),
      tradeId: row.id,
    });
  }
  if (!provenance) return { movements, unknownAmounts, unloadedLink: false, depositedOutputs };
  // Links through this account: their payments are deposits, their inflows withdrawals.
  const linkedOutputs = new Map<string, { bridgeId: string; provider: BridgeProvider }>();
  const linkedInflows = new Map<string, { bridgeId: string; provider: BridgeProvider }>();
  for (const bridge of workspace.annotations.bridges ?? []) {
    if (bridge.viaCounterpartyId !== counterpartyId) continue;
    const via = { bridgeId: bridge.id, provider: bridge.provider };
    for (const id of bridge.outflowOutputIds) linkedOutputs.set(id, via);
    for (const id of bridge.inflowTransactionIds) linkedInflows.set(id, via);
  }
  const seenOutputs = new Set<string>();
  for (const transaction of provenance.transactions.values()) {
    const txid = transaction.transactionId;
    if (tradeTxids.has(txid)) continue;
    const time = blockTime(workspace, txid, transaction.chain);
    let deposited = 0;
    let hidden = false;
    let via: { bridgeId: string; provider: BridgeProvider } | undefined;
    for (const output of transaction.externalOutputs) {
      const link = linkedOutputs.get(output.outputId);
      if (link) {
        seenOutputs.add(output.outputId);
        via ??= link;
      }
      if (link || (output.payable && output.recipientIds.includes(counterpartyId))) {
        // A confidential Liquid output whose amount the wallet cannot see is no zero deposit.
        if (output.valueUnknown) {
          hidden = true;
          continue;
        }
        deposited += output.valueSats;
        depositedOutputs.set(output.outputId, output.valueSats);
      }
    }
    if (hidden) unknownAmounts++;
    if (deposited)
      movements.push({
        id: `tx:${txid}`,
        kind: 'deposit',
        time,
        sats: deposited,
        txid,
        ...via,
      });
    const linkIn = linkedInflows.get(txid);
    if (
      transaction.kind === 'inflow' &&
      (linkIn || transaction.assignedSenderIds.includes(counterpartyId))
    ) {
      // Own confidential Liquid outputs whose amount the wallet cannot see: the visible sum is
      // no total, so the amount is unknown, never left out.
      if (transaction.unknownOwnOutputCount) unknownAmounts++;
      const received = receivedSats(provenance, transaction);
      if (received || !transaction.unknownOwnOutputCount)
        movements.push({
          id: `tx:${txid}`,
          kind: 'withdrawal',
          time,
          sats: -received,
          txid,
          ...linkIn,
        });
    }
  }
  return {
    movements,
    unknownAmounts,
    unloadedLink: [...linkedOutputs.keys()].some((id) => !seenOutputs.has(id)),
    depositedOutputs,
  };
}

interface LedgerCoverage {
  from: number;
  until: number;
}

/**
 * Inside movements from a Lightning ledger. An entry naming an on-chain transaction that
 * already moves the account is that movement: only what the ledger shows beyond it (a swap or
 * closing fee, for instance) is added inside. Every other entry is inside, including a channel
 * open or swap whose transaction is not assigned yet; assigning it turns that entry into the
 * on-chain movement without changing the balance.
 *
 * A Lightning account holds only its channels; a node's on-chain wallet is a Bitcoin wallet of
 * its own. Coins deposited straight into the account are already in it, though: a channel open
 * whose funding transaction spends them moves coins within the account and adds nothing but its
 * mining fee.
 */
function ledgerMovements(
  workspace: BoxWorkspace,
  entries: readonly LightningEntry[],
  chain: readonly AccountMovement[],
  depositedOutputs: ReadonlyMap<string, number>,
  walletOutputs?: ReadonlyMap<string, unknown>,
): { movements: AccountMovement[]; coverage?: LedgerCoverage; nodeWalletChangeSats?: number } {
  const steps = lightningSteps(entries);
  if (!steps.length) return { movements: [] };
  const crossed = new Map<string, number>();
  for (const entry of chain)
    if (entry.txid) crossed.set(entry.txid, (crossed.get(entry.txid) ?? 0) + entry.sats);
  const { internal, changeSats } = internalChannelOpens(
    workspace,
    steps,
    depositedOutputs,
    crossed,
    walletOutputs,
  );
  const inside = (
    id: string,
    time: number,
    sats: number,
    feeSats: number,
    entryIds: string[],
    kind: LightningEntryKind,
  ): AccountMovement => ({
    id,
    kind: sats < 0 ? 'spent-inside' : 'received-inside',
    time,
    sats,
    ...(feeSats > 0 && sats < 0 ? { feeSats: Math.min(feeSats, -sats) } : {}),
    lightningEntryIds: entryIds,
    lightningKind: kind,
  });
  const movements: AccountMovement[] = [];
  const matched = new Map<
    string,
    {
      time: number;
      sats: number;
      feeSats: number;
      entryIds: string[];
      kind: LightningEntryKind;
      principal: boolean;
    }
  >();
  for (const { entry, time, sats, feeSats } of steps) {
    if (entry.kind === 'channel-open' && entry.txid && internal.has(entry.txid)) {
      const fee = internal.get(entry.txid)!;
      // Several entries for one funding transaction book its fee once.
      internal.set(entry.txid, 0);
      if (fee)
        movements.push(
          inside(`lightning:${entry.id}`, time, -fee, fee, [entry.id], 'channel-open'),
        );
      continue;
    }
    if (entry.txid && crossed.has(entry.txid)) {
      // A fee-only entry (a Core Lightning `onchain_fee` row, a Phoenix fee bump) names the
      // transaction but carries none of its amount.
      const principal = entry.kind !== 'fee' || entry.msat !== 0;
      const group = matched.get(entry.txid);
      if (group) {
        group.time = time;
        group.sats += sats;
        group.feeSats += feeSats;
        group.entryIds.push(entry.id);
        group.principal ||= principal;
      } else
        matched.set(entry.txid, {
          time,
          sats,
          feeSats,
          entryIds: [entry.id],
          kind: entry.kind,
          principal,
        });
      continue;
    }
    if (sats)
      movements.push(inside(`lightning:${entry.id}`, time, sats, feeSats, [entry.id], entry.kind));
  }
  for (const [txid, group] of matched) {
    // Only entries that carry the transaction's amount stand in for the on-chain movement;
    // without one the ledger shows just the fee, which is all that is added inside.
    const rest = group.principal ? group.sats - crossed.get(txid)! : group.sats;
    if (rest)
      movements.push(
        inside(`lightning-tx:${txid}`, group.time, rest, group.feeSats, group.entryIds, group.kind),
      );
  }
  return {
    movements,
    coverage: { from: steps[0].time, until: steps.at(-1)!.time },
    ...(changeSats > 0 ? { nodeWalletChangeSats: changeSats } : {}),
  };
}

/**
 * Channel opens, by funding txid, whose funding transaction is not an on-chain movement of the
 * account but spends coins already in it: deposited outputs, or outputs of another such funding
 * transaction (its change stays in the account too). The value is the mining fee in sats when
 * every input is such a coin, otherwise 0.
 */
function internalChannelOpens(
  workspace: BoxWorkspace,
  steps: readonly { entry: LightningEntry }[],
  depositedOutputs: ReadonlyMap<string, number>,
  crossed: ReadonlyMap<string, number>,
  walletOutputs?: ReadonlyMap<string, unknown>,
): { internal: Map<string, number>; changeSats: number } {
  const coins = new Map(depositedOutputs);
  const internal = new Map<string, number>();
  const spent = new Set<string>();
  const candidates = new Set(
    steps
      .filter(
        ({ entry }) => entry.kind === 'channel-open' && entry.txid && !crossed.has(entry.txid),
      )
      .map(({ entry }) => entry.txid!),
  );
  let found = true;
  while (found) {
    found = false;
    for (const txid of candidates) {
      const transaction = workspace.chainData.transactions[txid];
      if (!transaction) continue;
      const inputs = transaction.vin.map((input) =>
        input.txid === undefined || input.vout === undefined
          ? undefined
          : coins.get(outpointReference(input.txid, input.vout)),
      );
      if (!inputs.some((value) => value !== undefined)) continue;
      for (const input of transaction.vin)
        if (input.txid !== undefined && input.vout !== undefined)
          spent.add(outpointReference(input.txid, input.vout));
      candidates.delete(txid);
      found = true;
      let outputs = 0;
      for (const output of transaction.vout) {
        const value = Number.isFinite(output.value) ? sats(output.value) : 0;
        outputs += value;
        coins.set(outpointReference(txid, output.n), value);
      }
      const fee = inputs.every((value) => value !== undefined)
        ? inputs.reduce((sum, value) => sum + value!, 0) - outputs
        : 0;
      internal.set(txid, Math.max(0, fee));
    }
  }
  return { internal, changeSats: keptChange(workspace, steps, internal, spent, walletOutputs) };
}

/**
 * Change of the channel opens above that no later open spends: outputs beyond the channels,
 * by capacity, at addresses no wallet of the workspace holds. It stays in the account, as the
 * node's on-chain wallet is not tracked on its own.
 */
function keptChange(
  workspace: BoxWorkspace,
  steps: readonly { entry: LightningEntry }[],
  internal: ReadonlyMap<string, number>,
  spent: ReadonlySet<string>,
  walletOutputs?: ReadonlyMap<string, unknown>,
): number {
  let change = 0;
  for (const txid of internal.keys()) {
    const capacities = steps
      .filter(({ entry }) => entry.kind === 'channel-open' && entry.txid === txid)
      .map(({ entry }) => Math.round(entry.msat / 1000));
    for (const output of workspace.chainData.transactions[txid]?.vout ?? []) {
      const value = Number.isFinite(output.value) ? sats(output.value) : 0;
      const channel = capacities.indexOf(value);
      if (channel >= 0) capacities.splice(channel, 1);
      else {
        const id = outpointReference(txid, output.n);
        if (!spent.has(id) && !walletOutputs?.has(id)) change += value;
      }
    }
  }
  return change;
}

/**
 * Apply recorded balances. Between two recorded balances the movements run from the first;
 * the difference to the second happened inside. A receipt inside is placed at the start of its
 * stretch and a payment inside at its end, the order that keeps the balance from going below
 * zero; when it still does, more left than the records explain and the stretch is flagged.
 * Where a Lightning ledger covers a recorded day, the ledger has placed the inside movements:
 * the balance only checks them and a difference is reported, not filled in.
 */
function reconcile(
  movements: AccountMovement[],
  checks: readonly BalanceCheck[],
  coverage?: LedgerCoverage,
) {
  const placed = movements.filter((entry) => entry.time !== undefined).sort(byTime);
  const unplaced = movements.filter((entry) => entry.time === undefined).sort(byTime);
  const sorted = [...checks].sort((a, b) => a.date.localeCompare(b.date));
  const results: BalanceCheckResult[] = [];
  const out: AccountMovement[] = [];
  const series: { time: number; balanceSats: number }[] = [];
  let beforeDeposit = false;
  let overdrawn = false;
  let start = 0;
  let index = 0;
  for (let stretch = 0; stretch <= sorted.length; stretch++) {
    const check = sorted[stretch];
    const until = check ? endOfDay(check.date) : Number.POSITIVE_INFINITY;
    const members: AccountMovement[] = [];
    while (index < placed.length && placed[index].time! <= until) members.push(placed[index++]);
    if (!check) members.push(...unplaced);
    const derived = members.reduce((sum, entry) => sum + entry.sats, start);
    const covered =
      !!check && !!coverage && until >= coverage.from && startOfDay(check.date) <= coverage.until;
    const difference = check && !covered ? check.sats - derived : 0;
    const mismatch = check && covered ? check.sats - derived : 0;
    let balance = start;
    if (difference > 0) {
      // Received inside: at the start of the stretch.
      const time = stretch ? endOfDay(sorted[stretch - 1].date) : (members[0]?.time ?? until);
      balance += difference;
      out.push({
        id: `check:${check.date}`,
        kind: 'received-inside',
        time,
        sats: difference,
        checkDate: check.date,
      });
      series.push({ time, balanceSats: balance });
    }
    let dipped = false;
    for (const entry of members) {
      balance += entry.sats;
      dipped ||= balance < 0;
      out.push(entry);
      if (entry.time !== undefined) series.push({ time: entry.time, balanceSats: balance });
    }
    if (difference < 0) {
      out.push({
        id: `check:${check.date}`,
        kind: 'spent-inside',
        time: until,
        sats: difference,
        checkDate: check.date,
      });
      balance += difference;
      series.push({ time: until, balanceSats: balance });
    }
    overdrawn ||= dipped;
    if (dipped) {
      if (stretch === 0) beforeDeposit = true;
      else results[stretch - 1].overdrawnAfter = true;
    }
    if (check)
      results.push({
        check,
        time: until,
        derivedSats: derived,
        spentInsideSats: Math.max(0, -difference),
        receivedInsideSats: Math.max(0, difference),
        overdrawnAfter: false,
        ...(covered ? { ledgerCovered: true } : {}),
        ...(Math.abs(mismatch) > LEDGER_ROUNDING_SATS ? { mismatchSats: mismatch } : {}),
      });
    start = check && !covered ? check.sats : balance;
  }
  return { movements: out, series, checks: results, balanceSats: start, beforeDeposit, overdrawn };
}

/** Every own account (an `own-account` counterparty, or one with a venue account), in name
 * order. `rows` are the trade ledger's rows; without provenance only trades count. */
export function blackBoxes(
  workspace: BoxWorkspace,
  rows: readonly LedgerRow[],
  provenance: ProvenanceResult | undefined,
): BlackBox[] {
  const accounts = new Map(
    (workspace.trades?.venueAccounts ?? []).map((account) => [account.counterpartyId, account]),
  );
  const ids = [
    ...new Set([
      ...(workspace.counterparties?.definitions ?? [])
        .filter((party) => party.rampKind === 'own-account')
        .map((party) => party.id),
      ...accounts.keys(),
    ]),
  ];
  const withheld = accounts.size
    ? creditFeeBookings(fifoInputRows(workspace, rows))
    : new Set<string>();
  return ids
    .map((counterpartyId) =>
      blackBox(workspace, counterpartyId, accounts.get(counterpartyId), rows, provenance, withheld),
    )
    .sort(
      (a, b) => a.name.localeCompare(b.name) || a.counterpartyId.localeCompare(b.counterpartyId),
    );
}

function blackBox(
  workspace: BoxWorkspace,
  counterpartyId: string,
  account: VenueAccount | undefined,
  rows: readonly LedgerRow[],
  provenance: ProvenanceResult | undefined,
  withheld: ReadonlySet<string>,
): BlackBox {
  const party = workspace.counterparties?.definitions.find((entry) => entry.id === counterpartyId);
  const raw = chainAndTradeMovements(
    workspace,
    counterpartyId,
    account,
    rows,
    provenance,
    withheld,
  );
  const ledger = lightningLedger(workspace, counterpartyId);
  const lightning = ledger
    ? ledgerMovements(
        workspace,
        ledger.entries,
        raw.movements,
        raw.depositedOutputs,
        provenance?.outputs,
      )
    : { movements: [], coverage: undefined, nodeWalletChangeSats: undefined };
  const reconciled = reconcile(
    [...raw.movements, ...lightning.movements],
    party?.balanceChecks ?? [],
    lightning.coverage,
  );
  const total = (...kinds: AccountMovementKind[]) =>
    reconciled.movements.reduce(
      (sum, entry) => sum + (kinds.includes(entry.kind) ? Math.abs(entry.sats) : 0),
      0,
    );
  const boughtSats = total('buy');
  const soldSats = total('sell');
  const depositedSats = total('deposit');
  const withdrawnSats = total('withdrawal');
  const creditedSats = total('affiliate-credit', 'rebate-credit');
  const inSats = boughtSats + creditedSats + depositedSats;
  const outSats = soldSats + withdrawnSats + total('fee');
  // The venue's class (KYC venue: every withdrawal is KYC) plus what was deposited.
  const venue = counterpartyClass(workspace, counterpartyId);
  // An untagged account passes deposits through; what was bought there has no class.
  const combined = {
    kyc: venue === 'kyc',
    noKyc: venue === 'noKyc',
    unclassified: !venue && boughtSats + creditedSats > 0,
  };
  for (const entry of reconciled.movements) {
    if (entry.kind !== 'deposit' || !entry.txid || !provenance) continue;
    const status = transactionProvenanceStatus(provenance, entry.txid, 'sent');
    combined.kyc ||= status === 'kyc' || status === 'kyc+unknown' || status === 'mixed';
    combined.noKyc ||= status === 'nokyc' || status === 'nokyc+unknown' || status === 'mixed';
    combined.unclassified ||= !status || status === 'unknown' || status.endsWith('+unknown');
  }
  if (venue) combined.unclassified = false;
  // Lightning (version 11): transfers from other own accounts, explained and linked receipts,
  // and small receipts past the guard add their class. A classified venue covers unclassified
  // members, as it covers deposits, but not the guard.
  const lightningAccount = provenance?.lightning?.accounts.get(counterpartyId);
  if (lightningAccount && lightningAccount.sourceIds.length) {
    combined.kyc ||= lightningAccount.kyc;
    combined.noKyc ||= lightningAccount.noKyc;
    combined.unclassified ||= venue
      ? !!lightningAccount.smallPayments?.guard
      : lightningAccount.unclassified;
  }
  const issues: BlackBoxIssue[] = [];
  if (reconciled.beforeDeposit) issues.push('withdrawal-before-deposit');
  if (raw.unknownAmounts) issues.push('unknown-amounts');
  if (raw.unloadedLink) issues.push('unloaded-link');
  if (reconciled.checks.some((check) => check.overdrawnAfter || check.mismatchSats !== undefined))
    issues.push('inconsistent-balance');
  const { kind, chosen } = blackBoxKind(workspace, counterpartyId);
  return {
    counterpartyId,
    ...(account ? { account } : {}),
    name: counterpartyLabel(workspace, counterpartyId) ?? 'Unnamed account',
    kind,
    kindChosen: chosen,
    movements: reconciled.movements,
    series: reconciled.series,
    boughtSats,
    creditedSats,
    soldSats,
    depositedSats,
    withdrawnSats,
    feeSats: reconciled.movements.reduce((sum, entry) => sum + (entry.feeSats ?? 0), 0),
    inSats,
    outSats,
    netSats: inSats - outSats,
    spentInsideSats: total('spent-inside'),
    receivedInsideSats: total('received-inside'),
    balanceSats: reconciled.balanceSats,
    checks: reconciled.checks,
    status: provenanceStatus(combined),
    overdrawn: reconciled.overdrawn,
    unknownAmounts: raw.unknownAmounts,
    issues,
    incomplete: issues.length > 0,
    ...(lightning.nodeWalletChangeSats
      ? { nodeWalletChangeSats: lightning.nodeWalletChangeSats }
      : {}),
    ...(lightningAccount?.smallPayments ? { smallPayments: lightningAccount.smallPayments } : {}),
  };
}

// ---- Interface for the Flow graph ----------------------------------------------------------

/** One lane per black box, for a graph that draws each account beside the wallets. */
export interface BlackBoxLane {
  /** Stable lane ID: `box:<counterpartyId>`. */
  id: string;
  counterpartyId: string;
  label: string;
  kind: BlackBoxKind;
  colour: string;
  status: ProvenanceStatus;
  incomplete: boolean;
  /** Placed movements in time order; unplaced ones come last without a time. */
  events: BlackBoxLaneEvent[];
  /** One line: kind, in, out, inside and balance. */
  summary: string;
}

export interface BlackBoxLaneEvent {
  id: string;
  time?: number;
  /** `in` crosses into the account, `out` leaves it, `inside` stays inside it. */
  direction: 'in' | 'out' | 'inside';
  kind: AccountMovementKind;
  /** Signed change of the balance in sats. */
  sats: number;
  /** Balance right after the event. */
  balanceSats: number;
  /** The on-chain transaction, for edges to the wallet lanes. */
  txid?: string;
  bridgeId?: string;
}

const btc = (sats: number) => formatBitcoinAmount(sats);

/** A one-line description of a box. */
export function blackBoxSummary(box: BlackBox): string {
  const parts = [`${btc(box.inSats)} in`, `${btc(box.outSats)} out`];
  if (box.spentInsideSats) parts.push(`${btc(box.spentInsideSats)} spent inside`);
  if (box.receivedInsideSats) parts.push(`${btc(box.receivedInsideSats)} received inside`);
  parts.push(`balance ${btc(box.balanceSats)}${box.incomplete ? ' (incomplete)' : ''}`);
  return `${box.name}, ${BLACK_BOX_KIND_NAMES[box.kind].toLowerCase()}: ${parts.join(', ')}`;
}

/** Lanes for the Flow graph. `colors` maps each kind to the colour the renderer uses. */
export function blackBoxLanes(
  boxes: readonly BlackBox[],
  colors: Readonly<Record<BlackBoxKind, string>>,
): BlackBoxLane[] {
  return boxes.map((box) => {
    let balance = 0;
    const events = box.movements.map((entry): BlackBoxLaneEvent => {
      balance += entry.sats;
      return {
        id: entry.id,
        ...(entry.time !== undefined ? { time: entry.time } : {}),
        direction:
          entry.kind === 'spent-inside' || entry.kind === 'received-inside'
            ? 'inside'
            : entry.sats >= 0
              ? 'in'
              : 'out',
        kind: entry.kind,
        sats: entry.sats,
        balanceSats: balance,
        ...(entry.txid ? { txid: entry.txid } : {}),
        ...(entry.bridgeId ? { bridgeId: entry.bridgeId } : {}),
      };
    });
    return {
      id: `box:${box.counterpartyId}`,
      counterpartyId: box.counterpartyId,
      label: box.name,
      kind: box.kind,
      colour: colors[box.kind],
      status: box.status,
      incomplete: box.incomplete,
      events,
      summary: blackBoxSummary(box),
    };
  });
}
