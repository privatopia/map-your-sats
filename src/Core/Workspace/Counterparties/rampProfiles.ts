import { counterpartyReference } from '../annotationReferences';
import {
  provenanceClassesOf,
  setProvenanceClass,
  type ProvenanceClass,
} from '../Provenance/provenanceTags';
import type { Workspace } from '../workspace';
import { assignCounterparty, saveCounterparty } from './counterparties';
import type { BlackBoxKind, CounterpartySubject, RampKind } from './counterpartyRecords';

export { RAMP_KINDS, type RampKind } from './counterpartyRecords';

export const RAMP_KIND_NAMES: Record<RampKind, string> = {
  exchange: 'Exchange',
  broker: 'Broker',
  'p2p-cash': 'P2P cash',
  'p2p-online': 'P2P online',
  atm: 'Bitcoin ATM',
  mining: 'Mining',
  employer: 'Employer',
  gift: 'Gift',
  merchant: 'Merchant',
  person: 'Person',
  'own-account': 'Own account',
  'swap-service': 'Swap service',
};

/**
 * Class a counterparty of this kind usually has. It is applied as the counterparty's own
 * KYC/noKYC tag (`party:<uuid>`), so provenance inherits it like any other sender tag. `null`
 * means usually neither: a swap service carries back what was swapped in, so switching to it
 * removes the previous kind's usual class. Kinds left out keep whatever class there is.
 */
export const RAMP_DEFAULT_CLASS: Partial<Record<RampKind, ProvenanceClass | null>> = {
  exchange: 'kyc',
  broker: 'kyc',
  atm: 'kyc',
  'p2p-cash': 'noKyc',
  'p2p-online': 'noKyc',
  'swap-service': null,
};

/** Suggestions for the platform of online P2P trades; any other name is accepted. */
export const P2P_PLATFORMS = ['Bisq', 'RoboSats', 'Peach', 'HodlHodl', 'Mostro', 'LNp2pBot'];

export interface RampTemplate {
  name: string;
  /** Short description shown beside the name. */
  summary: string;
  rampKind?: RampKind;
  platform?: string;
  category?: string;
  /** Set as the counterparty's own class tag. */
  class?: ProvenanceClass;
  /** Offered before anything is typed. */
  featured?: boolean;
  /** Kind of own account, for `own-account` templates. */
  boxKind?: BlackBoxKind;
}

export const RAMP_TEMPLATES: readonly RampTemplate[] = [
  { name: 'Kraken', summary: 'Exchange, KYC', rampKind: 'exchange', class: 'kyc', featured: true },
  {
    name: 'Cash meetup',
    summary: 'P2P cash, noKYC',
    rampKind: 'p2p-cash',
    class: 'noKyc',
    featured: true,
  },
  {
    name: 'Bisq',
    summary: 'P2P online, noKYC',
    rampKind: 'p2p-online',
    platform: 'Bisq',
    class: 'noKyc',
    featured: true,
  },
  {
    name: 'Phoenix',
    summary: 'Own Lightning wallet',
    rampKind: 'own-account',
    boxKind: 'lightning',
    featured: true,
  },
  { name: 'Boltz', summary: 'Swap service', rampKind: 'swap-service', featured: true },
  { name: 'Coinbase', summary: 'Exchange, KYC', rampKind: 'exchange', class: 'kyc' },
  { name: 'Bitstamp', summary: 'Exchange, KYC', rampKind: 'exchange', class: 'kyc' },
  { name: 'Bitcoin ATM', summary: 'ATM, KYC', rampKind: 'atm', class: 'kyc' },
  {
    name: 'RoboSats',
    summary: 'P2P online, noKYC',
    rampKind: 'p2p-online',
    platform: 'RoboSats',
    class: 'noKyc',
  },
  {
    name: 'Peach',
    summary: 'P2P online, noKYC',
    rampKind: 'p2p-online',
    platform: 'Peach',
    class: 'noKyc',
  },
  {
    name: 'HodlHodl',
    summary: 'P2P online, noKYC',
    rampKind: 'p2p-online',
    platform: 'HodlHodl',
    class: 'noKyc',
  },
  { name: 'SideSwap', summary: 'Swap service', rampKind: 'swap-service' },
  { name: 'Bitpanda', summary: 'Exchange, KYC', rampKind: 'exchange', class: 'kyc' },
  {
    name: 'Kraken account',
    summary: 'Own exchange account, KYC',
    rampKind: 'own-account',
    boxKind: 'exchange',
    class: 'kyc',
  },
  {
    name: 'Wallet of Satoshi',
    summary: 'Own Lightning wallet',
    rampKind: 'own-account',
    boxKind: 'lightning',
  },
  { name: 'Breez', summary: 'Own Lightning wallet', rampKind: 'own-account', boxKind: 'lightning' },
  { name: 'Zeus', summary: 'Own Lightning wallet', rampKind: 'own-account', boxKind: 'lightning' },
  {
    name: 'Strike',
    summary: 'Own Lightning account, KYC',
    rampKind: 'own-account',
    boxKind: 'lightning',
    class: 'kyc',
  },
  { name: 'Aqua', summary: 'Own Liquid wallet', rampKind: 'own-account', boxKind: 'liquid' },
  {
    name: 'Blockstream Green',
    summary: 'Own Liquid wallet',
    rampKind: 'own-account',
    boxKind: 'liquid',
  },
  {
    name: 'SideSwap wallet',
    summary: 'Own Liquid wallet',
    rampKind: 'own-account',
    boxKind: 'liquid',
  },
  { name: 'Cashu mint', summary: 'Own ecash wallet', rampKind: 'own-account', boxKind: 'ecash' },
  { name: 'Fedimint', summary: 'Own ecash wallet', rampKind: 'own-account', boxKind: 'ecash' },
  { name: 'Mining', summary: 'Mining', rampKind: 'mining' },
  // Merchants have no usual class: paying one says nothing about where the coins came from.
  { name: 'Proton', summary: 'Merchant', rampKind: 'merchant' },
  { name: 'Bitrefill', summary: 'Merchant', rampKind: 'merchant' },
];

export function counterpartyClass(
  workspace: Pick<Workspace, 'annotations'>,
  counterpartyId: string,
): ProvenanceClass | undefined {
  const classes = provenanceClassesOf(workspace, [counterpartyReference(counterpartyId)]);
  return classes.kyc ? 'kyc' : classes.noKyc ? 'noKyc' : undefined;
}

/**
 * Set a counterparty's ramp kind and platform in one update. A kind with a usual class (or
 * usually none) sets it when the counterparty has none yet, or still has the previous kind's
 * usual class; a class the user chose is kept. A platform only belongs to online P2P trades.
 */
export function setCounterpartyRamp(
  workspace: Workspace,
  counterpartyId: string,
  change: { rampKind?: RampKind; platform?: string },
  colors: Record<ProvenanceClass, string>,
): Workspace {
  const id = counterpartyReference(counterpartyId).slice(6);
  const records = workspace.counterparties;
  const existing = records?.definitions.find((party) => party.id === id);
  if (!records || !existing)
    throw new Error('That counterparty is no longer part of this workspace.');
  const rampKind = change.rampKind;
  const platform =
    rampKind === 'p2p-online' ? change.platform?.trim().slice(0, 100) || undefined : undefined;
  let next = workspace;
  if (existing.rampKind !== rampKind || existing.platform !== platform) {
    // The own-account kind and recorded balances stay, so switching back restores them.
    const { rampKind: _kind, platform: _platform, ...kept } = existing;
    const definition = {
      ...kept,
      ...(rampKind ? { rampKind } : {}),
      ...(platform ? { platform } : {}),
    };
    next = {
      ...workspace,
      counterparties: {
        ...records,
        definitions: records.definitions.map((party) => (party.id === id ? definition : party)),
      },
    };
  }
  const wanted = rampKind ? RAMP_DEFAULT_CLASS[rampKind] : undefined;
  if (wanted !== undefined && existing.rampKind !== rampKind) {
    const current = counterpartyClass(next, id);
    const previous = existing.rampKind ? RAMP_DEFAULT_CLASS[existing.rampKind] : undefined;
    if (current !== (wanted ?? undefined) && (current === undefined || current === previous))
      next = setProvenanceClass(next, [counterpartyReference(id)], wanted ?? undefined, colors);
  }
  return next;
}

/** Create a counterparty from a template, optionally assigning it, as one undoable edit. */
export function createCounterpartyFromTemplate(
  workspace: Workspace,
  template: RampTemplate,
  id: string,
  colors: Record<ProvenanceClass, string>,
  subject?: CounterpartySubject,
): Workspace {
  let next = saveCounterparty(workspace, { id, name: template.name, category: template.category });
  if (template.rampKind)
    next = setCounterpartyRamp(
      next,
      id,
      { rampKind: template.rampKind, platform: template.platform },
      colors,
    );
  if (template.boxKind && template.rampKind === 'own-account')
    next = {
      ...next,
      counterparties: {
        ...next.counterparties!,
        definitions: next.counterparties!.definitions.map((party) =>
          party.id === counterpartyReference(id).slice(6)
            ? { ...party, boxKind: template.boxKind }
            : party,
        ),
      },
    };
  if (template.class && counterpartyClass(next, id) !== template.class)
    next = setProvenanceClass(next, [counterpartyReference(id)], template.class, colors);
  return subject ? assignCounterparty(next, id, subject) : next;
}

/** Templates matching typed text, or the featured ones before anything is typed, leaving out
 * names that already exist. */
export function matchingRampTemplates(
  query: string,
  existingNames: readonly string[],
): RampTemplate[] {
  const text = query.trim().toLowerCase();
  const taken = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  return RAMP_TEMPLATES.filter(
    (template) =>
      !taken.has(template.name.toLowerCase()) &&
      (text
        ? `${template.name} ${template.summary}`.toLowerCase().includes(text)
        : template.featured),
  );
}
