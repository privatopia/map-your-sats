import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { saveCounterparty } from './counterparties';
import {
  counterpartyClass,
  createCounterpartyFromTemplate,
  matchingRampTemplates,
  RAMP_TEMPLATES,
  setCounterpartyRamp,
} from './rampProfiles';
import { setProvenanceClass } from '../Provenance/provenanceTags';

const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };
const PARTY = '40000000-0000-4000-8000-000000000001';

const withParty = () =>
  saveCounterparty(createWorkspace('Ramps', 'mainnet'), { id: PARTY, name: 'Venue' });
const definition = (workspace: ReturnType<typeof withParty>) =>
  workspace.counterparties!.definitions.find((party) => party.id === PARTY);

describe('counterparty ramp kinds', () => {
  it('applies the usual class of a kind through the counterparty tag', () => {
    const exchange = setCounterpartyRamp(withParty(), PARTY, { rampKind: 'exchange' }, COLORS);
    expect(definition(exchange)).toEqual({ id: PARTY, rampKind: 'exchange' });
    expect(counterpartyClass(exchange, PARTY)).toBe('kyc');
    // Switching to a kind with another usual class replaces the untouched default.
    const p2p = setCounterpartyRamp(exchange, PARTY, { rampKind: 'p2p-cash' }, COLORS);
    expect(counterpartyClass(p2p, PARTY)).toBe('noKyc');
    // An own account keeps whatever class the venue has.
    const own = setCounterpartyRamp(exchange, PARTY, { rampKind: 'own-account' }, COLORS);
    expect(counterpartyClass(own, PARTY)).toBe('kyc');
  });

  it("gives a swap service no class, removing only the previous kind's usual one", () => {
    const exchange = setCounterpartyRamp(withParty(), PARTY, { rampKind: 'exchange' }, COLORS);
    const swap = setCounterpartyRamp(exchange, PARTY, { rampKind: 'swap-service' }, COLORS);
    expect(definition(swap)).toEqual({ id: PARTY, rampKind: 'swap-service' });
    expect(counterpartyClass(swap, PARTY)).toBeUndefined();
    const chosen = setProvenanceClass(exchange, [`party:${PARTY}`], 'noKyc', COLORS);
    const kept = setCounterpartyRamp(chosen, PARTY, { rampKind: 'swap-service' }, COLORS);
    expect(counterpartyClass(kept, PARTY)).toBe('noKyc');
  });

  it('keeps a class the user chose', () => {
    const chosen = setProvenanceClass(withParty(), [`party:${PARTY}`], 'noKyc', COLORS);
    const atm = setCounterpartyRamp(chosen, PARTY, { rampKind: 'atm' }, COLORS);
    expect(counterpartyClass(atm, PARTY)).toBe('noKyc');
  });

  it('keeps a platform only for online P2P trades and survives renames', () => {
    let workspace = setCounterpartyRamp(
      withParty(),
      PARTY,
      { rampKind: 'p2p-online', platform: ' RoboSats ' },
      COLORS,
    );
    expect(definition(workspace)).toEqual({
      id: PARTY,
      rampKind: 'p2p-online',
      platform: 'RoboSats',
    });
    workspace = saveCounterparty(workspace, { id: PARTY, name: 'Renamed', category: 'Trades' });
    expect(definition(workspace)).toEqual({
      id: PARTY,
      category: 'Trades',
      rampKind: 'p2p-online',
      platform: 'RoboSats',
    });
    workspace = setCounterpartyRamp(
      workspace,
      PARTY,
      { rampKind: 'person', platform: 'Bisq' },
      COLORS,
    );
    expect(definition(workspace)).toEqual({ id: PARTY, category: 'Trades', rampKind: 'person' });
    workspace = setCounterpartyRamp(workspace, PARTY, {}, COLORS);
    expect(definition(workspace)).toEqual({ id: PARTY, category: 'Trades' });
  });

  it('creates a counterparty from a template with kind, platform and class', () => {
    const bisq = RAMP_TEMPLATES.find((template) => template.name === 'Bisq')!;
    const workspace = createCounterpartyFromTemplate(
      createWorkspace('Templates', 'mainnet'),
      bisq,
      PARTY,
      COLORS,
    );
    expect(definition(workspace)).toEqual({ id: PARTY, rampKind: 'p2p-online', platform: 'Bisq' });
    expect(workspace.annotations.entities[`party:${PARTY}`].label).toBe('Bisq');
    expect(counterpartyClass(workspace, PARTY)).toBe('noKyc');
    expect(matchingRampTemplates('', ['bisq']).map((template) => template.name)).toEqual([
      'Kraken',
      'Cash meetup',
      'Phoenix',
      'Boltz',
    ]);
    expect(matchingRampTemplates('robo', []).map((template) => template.name)).toEqual([
      'RoboSats',
    ]);
  });

  it('creates merchants from their templates without a class', () => {
    for (const name of ['Proton', 'Bitrefill']) {
      const template = RAMP_TEMPLATES.find((entry) => entry.name === name)!;
      const workspace = createCounterpartyFromTemplate(
        createWorkspace('Templates', 'mainnet'),
        template,
        PARTY,
        COLORS,
      );
      expect(definition(workspace)).toEqual({ id: PARTY, rampKind: 'merchant' });
      expect(counterpartyClass(workspace, PARTY)).toBeUndefined();
    }
  });

  it('creates swap services from their templates without a class', () => {
    for (const name of ['Boltz', 'SideSwap']) {
      const template = RAMP_TEMPLATES.find((entry) => entry.name === name)!;
      const workspace = createCounterpartyFromTemplate(
        createWorkspace('Templates', 'mainnet'),
        template,
        PARTY,
        COLORS,
      );
      expect(definition(workspace)).toEqual({ id: PARTY, rampKind: 'swap-service' });
      expect(counterpartyClass(workspace, PARTY)).toBeUndefined();
    }
  });
});
