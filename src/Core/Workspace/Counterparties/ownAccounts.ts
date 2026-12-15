import { counterpartyReference } from '../annotationReferences';
import type { Workspace } from '../workspace';
import {
  assignCounterparty,
  counterpartySelectionLinks,
  setCounterpartySelection,
} from './counterparties';
import {
  BLACK_BOX_KINDS,
  MAX_BALANCE_CHECKS,
  balanceCheckSchema,
  type BalanceCheck,
  type BlackBoxKind,
  type Counterparty,
  type WalletTransactionSubject,
} from './counterpartyRecords';
import { RAMP_TEMPLATES } from './rampProfiles';
import { walletTransactionCounterpartySubject } from './walletCounterpartySubjects';
import { bitcoinWalletViews } from '../Wallets/walletViews';

/**
 * Own accounts outside the user's on-chain wallets (exchange accounts, Lightning, Liquid,
 * ecash and other custodial wallets) are counterparties of kind `own-account`. Their kind
 * and the balances the user read in them live on that counterparty, the single record such
 * an account has; a venue account in Trades only adds trades booked there.
 */
export { BLACK_BOX_KINDS, type BalanceCheck, type BlackBoxKind } from './counterpartyRecords';

export const BLACK_BOX_KIND_NAMES: Record<BlackBoxKind, string> = {
  exchange: 'Exchange account',
  lightning: 'Lightning wallet',
  liquid: 'Liquid wallet',
  ecash: 'Ecash wallet',
  custodial: 'Custodial wallet',
  'other-asset': 'Other coin or asset',
};

/** Templates that name a kind of own account, longest name first so "Kraken account" wins over
 * "Kraken". An exchange template (Kraken, Bitpanda) names an exchange account. */
const KIND_TEMPLATES = RAMP_TEMPLATES.flatMap((template) => {
  const kind = template.boxKind ?? (template.rampKind === 'exchange' ? 'exchange' : undefined);
  return kind ? [{ name: template.name.toLowerCase(), kind }] : [];
}).sort((a, b) => b.name.length - a.name.length);

/**
 * The kind an own account has when the user has not chosen one: the kind of the template its
 * name starts with (Phoenix and Wallet of Satoshi: Lightning, Aqua and Green: Liquid, Kraken
 * and Bitpanda: exchange), otherwise an exchange when trades are booked on it, otherwise a
 * custodial wallet. Older documents carry no kind and load with this one.
 */
export function defaultBlackBoxKind(name: string, hasVenueAccount = false): BlackBoxKind {
  const text = name.trim().toLowerCase();
  const template = KIND_TEMPLATES.find(
    (entry) => text === entry.name || text.startsWith(`${entry.name} `),
  );
  return template?.kind ?? (hasVenueAccount ? 'exchange' : 'custodial');
}

type OwnAccountWorkspace = Pick<Workspace, 'annotations' | 'counterparties' | 'trades'>;

/** The kind the user chose for an own account, or its default. */
export function blackBoxKind(
  workspace: OwnAccountWorkspace,
  counterpartyId: string,
): { kind: BlackBoxKind; chosen: boolean } {
  const party = workspace.counterparties?.definitions.find((entry) => entry.id === counterpartyId);
  if (party?.boxKind) return { kind: party.boxKind, chosen: true };
  const name = workspace.annotations.entities[counterpartyReference(counterpartyId)]?.label ?? '';
  const venue = !!workspace.trades?.venueAccounts?.some(
    (account) => account.counterpartyId === counterpartyId,
  );
  return { kind: defaultBlackBoxKind(name, venue), chosen: false };
}

function updateDefinition(
  workspace: Workspace,
  counterpartyId: string,
  update: (party: Counterparty) => Counterparty,
): Workspace {
  const id = counterpartyReference(counterpartyId).slice(6);
  const records = workspace.counterparties;
  const existing = records?.definitions.find((party) => party.id === id);
  if (!records || !existing)
    throw new Error('That counterparty is no longer part of this workspace.');
  const next = update(existing);
  return {
    ...workspace,
    counterparties: {
      ...records,
      definitions: records.definitions.map((party) => (party.id === id ? next : party)),
    },
  };
}

/** Choose the kind of an own account. */
export function setBlackBoxKind(
  workspace: Workspace,
  counterpartyId: string,
  kind: BlackBoxKind,
): Workspace {
  if (!BLACK_BOX_KINDS.includes(kind)) throw new Error('Choose a kind of account.');
  const id = counterpartyReference(counterpartyId).slice(6);
  if (workspace.counterparties?.definitions.find((party) => party.id === id)?.boxKind === kind)
    return workspace;
  return updateDefinition(workspace, id, (party) => ({ ...party, boxKind: kind }));
}

/** Record the balance an own account showed at the end of a day, replacing one recorded for the
 * same day. */
export function recordBalanceCheck(
  workspace: Workspace,
  counterpartyId: string,
  check: BalanceCheck,
): Workspace {
  const parsed = balanceCheckSchema.safeParse({
    date: check.date,
    sats: check.sats,
    ...(check.note?.trim() ? { note: check.note.trim() } : {}),
  });
  if (!parsed.success)
    throw new Error(
      !Number.isInteger(check.sats) || check.sats < 0
        ? 'Enter the balance as zero or more bitcoin, at most eight decimals.'
        : 'Enter a date such as 2026-08-01 and a note of at most 200 characters.',
    );
  return updateDefinition(workspace, counterpartyId, (party) => {
    const others = (party.balanceChecks ?? []).filter((entry) => entry.date !== parsed.data.date);
    if (others.length >= MAX_BALANCE_CHECKS)
      throw new Error(`An account keeps at most ${MAX_BALANCE_CHECKS} balances.`);
    return {
      ...party,
      balanceChecks: [...others, parsed.data].sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
}

/** Remove the balance recorded for a day. */
export function removeBalanceCheck(
  workspace: Workspace,
  counterpartyId: string,
  date: string,
): Workspace {
  const id = counterpartyReference(counterpartyId).slice(6);
  const party = workspace.counterparties?.definitions.find((entry) => entry.id === id);
  if (!party?.balanceChecks?.some((entry) => entry.date === date)) return workspace;
  return updateDefinition(workspace, id, ({ balanceChecks, ...rest }) => {
    const left = balanceChecks!.filter((entry) => entry.date !== date);
    return left.length ? { ...rest, balanceChecks: left } : rest;
  });
}

/**
 * Count a wallet transaction as a deposit into an own account (`sent`: it becomes the payment's
 * recipient, as a channel open into a Lightning wallet) or a withdrawal from it (`received`:
 * it becomes the sender, as a cooperative channel close). One subject per involved wallet, as
 * the worklists record them, so provenance pools the movement through the account. A
 * transaction none of the wallets took part in changes nothing. `outputIds` narrows a deposit
 * to those payment outputs (a channel's funding output); the other outputs keep their
 * recipients. A deposit already narrowed to other outputs keeps them and gains these; one
 * already assigned whole stays whole.
 */
export function assignOwnAccountTransaction(
  workspace: Workspace,
  counterpartyId: string,
  txid: string,
  direction: WalletTransactionSubject['direction'],
  outputIds?: readonly string[],
): Workspace {
  if (!workspace.counterparties?.definitions.some((party) => party.id === counterpartyId))
    throw new Error('That counterparty is no longer part of this workspace.');
  if (outputIds && (direction !== 'sent' || !outputIds.length))
    throw new Error('Only a deposit can be narrowed to some of its outputs.');
  let next = workspace;
  for (const wallet of bitcoinWalletViews(workspace.wallets)) {
    const subject = walletTransactionCounterpartySubject(next, wallet, txid, direction);
    if (!subject) continue;
    if (!outputIds) {
      next = assignCounterparty(next, counterpartyId, subject);
      continue;
    }
    const existing = counterpartySelectionLinks(next, subject).filter(
      (link) => link.counterpartyId === counterpartyId,
    );
    if (existing.some((link) => link.kind !== 'wallet-transaction' || !link.outputIds)) continue;
    next = setCounterpartySelection(next, counterpartyId, subject, [
      ...existing.flatMap((link) =>
        link.kind === 'wallet-transaction' ? (link.outputIds ?? []) : [],
      ),
      ...outputIds,
    ]);
  }
  return next;
}

/**
 * The outputs of a wallet transaction assigned to an own account in that direction: `all` when
 * the whole transaction is, the narrowed outputs otherwise, nothing when it is not assigned.
 */
export function ownAccountTransactionOutputs(
  workspace: Pick<Workspace, 'counterparties'>,
  counterpartyId: string,
  txid: string,
  direction: WalletTransactionSubject['direction'],
): 'all' | ReadonlySet<string> | undefined {
  let outputs: Set<string> | undefined;
  for (const link of workspace.counterparties?.links ?? []) {
    if (
      link.counterpartyId !== counterpartyId ||
      link.kind !== 'wallet-transaction' ||
      link.transactionId !== txid ||
      link.direction !== direction
    )
      continue;
    if (!link.outputIds) return 'all';
    outputs ??= new Set();
    for (const id of link.outputIds) outputs.add(id);
  }
  return outputs;
}

/** Whether a wallet transaction is assigned to an own account in that direction. */
export function hasOwnAccountTransaction(
  workspace: Pick<Workspace, 'counterparties'>,
  counterpartyId: string,
  txid: string,
  direction: WalletTransactionSubject['direction'],
): boolean {
  return !!workspace.counterparties?.links.some(
    (link) =>
      link.counterpartyId === counterpartyId &&
      link.kind === 'wallet-transaction' &&
      link.transactionId === txid &&
      link.direction === direction,
  );
}

/** Undo `assignOwnAccountTransaction`: drop the account from that payment or receipt. */
export function unassignOwnAccountTransaction(
  workspace: Workspace,
  counterpartyId: string,
  txid: string,
  direction: WalletTransactionSubject['direction'],
): Workspace {
  const records = workspace.counterparties;
  if (!records || !hasOwnAccountTransaction(workspace, counterpartyId, txid, direction))
    return workspace;
  return {
    ...workspace,
    counterparties: {
      ...records,
      links: records.links.filter(
        (link) =>
          !(
            link.counterpartyId === counterpartyId &&
            link.kind === 'wallet-transaction' &&
            link.transactionId === txid &&
            link.direction === direction
          ),
      ),
    },
  };
}
