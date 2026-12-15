// Links the names a mapped CSV carries (counterparty, payment account, wallet or venue account)
// to what the workspace already knows, or to entities the import creates.

import { saveCounterparty } from '../../Counterparties/counterparties';
import { RAMP_TEMPLATES, setCounterpartyRamp } from '../../Counterparties/rampProfiles';
import type { RampKind } from '../../Counterparties/counterpartyRecords';
import type { ProvenanceClass } from '../../Provenance/provenanceTags';
import type { Workspace } from '../../workspace';
import type { TradeDraft } from '../tradeDraft';
import { createVenueAccount, savePaymentAccount } from '../tradeEdits';
import { tradeNames } from '../tradeExports';
import type { PaymentAccountType } from '../tradeRecords';
import { valueKey } from './mapped';
import { tradeScope } from './registry';
import type {
  AccountLink,
  CounterpartyLink,
  ImportLinks,
  PaymentAccountLink,
} from './templateRecords';
import { bitcoinWalletViews } from '../../Wallets/walletKinds';

export type { AccountLink, CounterpartyLink, ImportLinks, PaymentAccountLink };

export type LinkField = keyof ImportLinks;

/** Where drafts belong; every field is optional. `addTradeDrafts` applies it to every draft. */
export interface TradeDraftTarget {
  /** Venue account the export comes from (Kraken, Bitpanda, ...). */
  accountId?: string;
  /** Own wallet, for drafts that describe on-chain trades without an account. */
  walletId?: string;
  counterpartyId?: string;
  paymentAccountId?: string;
}

const DRAFT_NAME: Record<LinkField, 'counterpartyName' | 'paymentAccountName' | 'accountName'> = {
  counterparty: 'counterpartyName',
  paymentAccount: 'paymentAccountName',
  account: 'accountName',
};

/** What the workspace knows that a value can link to. */
export interface KnownEntities {
  counterparties: { id: string; name: string; rampKind?: RampKind }[];
  paymentAccounts: { id: string; name: string; type: PaymentAccountType }[];
  wallets: { id: string; name: string }[];
  venueAccounts: { id: string; name: string; counterpartyId: string }[];
}

export function knownEntities(workspace: Workspace): KnownEntities {
  const names = tradeNames(workspace);
  return {
    counterparties: (workspace.counterparties?.definitions ?? []).map((party) => ({
      id: party.id,
      name: names.counterparty(party.id) || 'Unnamed counterparty',
      ...(party.rampKind && { rampKind: party.rampKind }),
    })),
    paymentAccounts: (workspace.trades?.paymentAccounts ?? []).map(({ id, name, type }) => ({
      id,
      name,
      type,
    })),
    wallets: bitcoinWalletViews(workspace.wallets).map(({ id, name }) => ({ id, name })),
    venueAccounts: (workspace.trades?.venueAccounts ?? []).map((account) => ({
      id: account.id,
      name: names.account(account.id),
      counterpartyId: account.counterpartyId,
    })),
  };
}

/** The distinct names of `field` among `drafts` by first appearance, with their row counts.
 * Drafts without a name count under the empty value. */
export function linkValues(
  drafts: readonly TradeDraft[],
  field: LinkField,
): { value: string; rows: number }[] {
  const found = new Map<string, { value: string; rows: number }>();
  for (const draft of drafts) {
    const value = draft[DRAFT_NAME[field]]?.trim() ?? '';
    const key = valueKey(value);
    const entry = found.get(key);
    if (entry) entry.rows++;
    else found.set(key, { value, rows: 1 });
  }
  return [...found.values()];
}

const simplify = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(gmbh|ag|ltd|inc|llc|bank|account|konto|exchange)\b/g, '')
    .replace(/[^a-z0-9]/g, '');

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let col = 1; col <= right.length; col++)
      current[col] = Math.min(
        previous[col] + 1,
        current[col - 1] + 1,
        previous[col - 1] + (left[row - 1] === right[col - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[right.length];
}

/**
 * The candidate whose name best matches `name`: the same letters and digits, one containing the
 * other, or a small spelling difference. Undefined when nothing is close.
 */
export function closestName<T extends { name: string }>(
  name: string,
  candidates: readonly T[],
): T | undefined {
  const wanted = simplify(name);
  if (!wanted) return undefined;
  let best: { candidate: T; score: number } | undefined;
  for (const candidate of candidates) {
    const other = simplify(candidate.name);
    if (!other) continue;
    let score = 0;
    if (other === wanted) score = 3;
    else if (
      Math.min(other.length, wanted.length) >= 4 &&
      (other.includes(wanted) || wanted.includes(other))
    )
      score = 2;
    else {
      const distance = editDistance(other, wanted);
      if (distance <= Math.max(1, Math.floor(Math.max(other.length, wanted.length) / 5))) score = 1;
    }
    if (score && (!best || score > best.score)) best = { candidate, score };
  }
  return best?.candidate;
}

/** The ramp kind a new counterparty most likely has, from the built-in counterparty names. */
export function suggestRampKind(name: string): RampKind | undefined {
  return closestName(name, RAMP_TEMPLATES)?.rampKind;
}

/** The payment account type a name suggests: cash, card, bank or other. */
export function suggestPaymentType(name: string): PaymentAccountType {
  const lower = name.toLowerCase();
  if (/cash|bar(geld)?\b|espèces|efectivo/.test(lower)) return 'cash';
  if (/card|karte|visa|master|amex|kreditkarte/.test(lower)) return 'card';
  if (/bank|iban|sepa|giro|konto|account|sparkasse|n26|revolut|volksbank|transfer/.test(lower))
    return 'bank';
  return 'other';
}

/** A link for each value: the closest existing entity, else a new one (ignored when empty). */
export function suggestLinks<F extends LinkField>(
  known: KnownEntities,
  field: F,
  values: readonly string[],
): NonNullable<ImportLinks[F]> {
  const links: Record<string, CounterpartyLink | PaymentAccountLink | AccountLink> = {};
  for (const raw of values) {
    const value = raw.trim();
    const key = valueKey(value);
    if (!value) {
      links[key] = { to: 'ignore' };
      continue;
    }
    if (field === 'counterparty') {
      const match = closestName(value, known.counterparties);
      links[key] = match
        ? { to: 'existing', id: match.id }
        : { to: 'new', name: value, ...optionalRamp(suggestRampKind(value)) };
    } else if (field === 'paymentAccount') {
      const match = closestName(value, known.paymentAccounts);
      links[key] = match
        ? { to: 'existing', id: match.id }
        : { to: 'new', name: value, type: suggestPaymentType(value) };
    } else {
      const venue = closestName(value, known.venueAccounts);
      const wallet = closestName(value, known.wallets);
      links[key] = venue
        ? { to: 'venue', id: venue.id }
        : wallet
          ? { to: 'wallet', id: wallet.id }
          : { to: 'new', name: value };
    }
  }
  return links as NonNullable<ImportLinks[F]>;
}

const optionalRamp = (rampKind: RampKind | undefined) => (rampKind ? { rampKind } : {});

/**
 * A stored link that still resolves in the workspace. A link to an entity removed since the
 * template was saved falls back to `fallback`.
 */
export function liveLink<L extends CounterpartyLink | PaymentAccountLink | AccountLink>(
  known: KnownEntities,
  field: LinkField,
  link: L | undefined,
  fallback: L,
): L {
  if (!link) return fallback;
  if (link.to === 'existing') {
    const list = field === 'counterparty' ? known.counterparties : known.paymentAccounts;
    return list.some((entry) => entry.id === link.id) ? link : fallback;
  }
  if (link.to === 'wallet') return known.wallets.some((w) => w.id === link.id) ? link : fallback;
  if (link.to === 'venue')
    return known.venueAccounts.some((a) => a.id === link.id) ? link : fallback;
  return link;
}

export interface LinkedImport {
  workspace: Workspace;
  /** Target of each draft, parallel to the drafts. */
  targets: TradeDraftTarget[];
  /** The links with every created entity as an existing one, for a template. */
  links: ImportLinks;
}

/**
 * Creates the counterparties, payment accounts and venue accounts the links ask for, through the
 * ledger's own edit functions, and returns each draft's target. Only entities a draft uses are
 * created. `base` applies where a draft's value is ignored or absent.
 */
export function applyImportLinks(
  workspace: Workspace,
  drafts: readonly TradeDraft[],
  links: ImportLinks,
  base: TradeDraftTarget,
  options: { createId: () => string; colors: Record<ProvenanceClass, string> },
): LinkedImport {
  let next = workspace;
  const resolved: Required<ImportLinks> = {
    counterparty: { ...links.counterparty },
    paymentAccount: { ...links.paymentAccount },
    account: { ...links.account },
  };
  const counterpartyIds = new Map<string, string>();
  const paymentIds = new Map<string, string>();
  const accounts = new Map<string, Pick<TradeDraftTarget, 'accountId' | 'walletId'>>();

  const counterpartyId = (key: string): string | undefined => {
    const link = resolved.counterparty[key];
    if (!link || link.to === 'ignore') return undefined;
    if (link.to === 'existing') return link.id;
    const known = counterpartyIds.get(key);
    if (known) return known;
    const id = options.createId();
    next = saveCounterparty(next, { id, name: link.name });
    if (link.rampKind) {
      // A built-in P2P platform of exactly that name (Bisq, RoboSats, ...) also names its platform.
      const template = RAMP_TEMPLATES.find(
        (item) => item.name.toLowerCase() === link.name.trim().toLowerCase(),
      );
      const platform = template?.rampKind === link.rampKind ? template.platform : undefined;
      next = setCounterpartyRamp(
        next,
        id,
        { rampKind: link.rampKind, ...(platform && { platform }) },
        options.colors,
      );
    }
    counterpartyIds.set(key, id);
    resolved.counterparty[key] = { to: 'existing', id };
    return id;
  };
  const paymentAccountId = (key: string): string | undefined => {
    const link = resolved.paymentAccount[key];
    if (!link || link.to === 'ignore') return undefined;
    if (link.to === 'existing') return link.id;
    const known = paymentIds.get(key);
    if (known) return known;
    const id = options.createId();
    next = savePaymentAccount(next, { id, name: link.name, type: link.type });
    paymentIds.set(key, id);
    resolved.paymentAccount[key] = { to: 'existing', id };
    return id;
  };
  const account = (key: string): Pick<TradeDraftTarget, 'accountId' | 'walletId'> | undefined => {
    const link = resolved.account[key];
    if (!link || link.to === 'ignore') return undefined;
    if (link.to === 'wallet') return { walletId: link.id };
    if (link.to === 'venue') return { accountId: link.id };
    const known = accounts.get(key);
    if (known) return known;
    const id = options.createId();
    next = createVenueAccount(next, {
      id,
      counterpartyId: options.createId(),
      name: link.name,
      colors: options.colors,
    });
    accounts.set(key, { accountId: id });
    resolved.account[key] = { to: 'venue', id };
    return { accountId: id };
  };

  const targets = drafts.map((draft) => {
    const holder = account(valueKey(draft.accountName ?? ''));
    const party = counterpartyId(valueKey(draft.counterpartyName ?? ''));
    const payment = paymentAccountId(valueKey(draft.paymentAccountName ?? ''));
    const target: TradeDraftTarget = holder
      ? { ...holder }
      : {
          ...(base.accountId && { accountId: base.accountId }),
          ...(base.walletId && { walletId: base.walletId }),
        };
    const counterparty = party ?? base.counterpartyId;
    const paymentAccount = payment ?? base.paymentAccountId;
    if (counterparty) target.counterpartyId = counterparty;
    if (paymentAccount) target.paymentAccountId = paymentAccount;
    return target;
  });
  return { workspace: next, targets, links: resolved };
}

/**
 * The place each draft will be booked on (`tradeScope`), as `applyImportLinks` resolves it, for
 * duplicate checks before anything is created: a linked wallet or venue account, else `base`.
 * Undefined, so compared with trades on any place, for a venue account the import creates and
 * while no `base` is chosen: a file imported again into a new account is most likely the same
 * file.
 */
export function draftScopes(
  drafts: readonly TradeDraft[],
  links: ImportLinks,
  base: Pick<TradeDraftTarget, 'accountId' | 'walletId'> | undefined,
): (string | undefined)[] {
  return drafts.map((draft) => {
    const key = valueKey(draft.accountName ?? '');
    const link = links.account?.[key];
    if (link?.to === 'wallet') return tradeScope({ walletId: link.id });
    if (link?.to === 'venue') return tradeScope({ accountId: link.id });
    if (link?.to === 'new') return undefined;
    return base && tradeScope(base);
  });
}
