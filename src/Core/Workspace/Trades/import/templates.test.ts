import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../createWorkspace';
import { saveCounterparty } from '../../Counterparties/counterparties';
import { createWorkspacePersistence } from '../../Persistence';
import { validateWorkspace, type Workspace } from '../../workspace';
import { importTradeDrafts } from '../addTradeDrafts';
import { savePaymentAccount } from '../tradeEdits';
import { tradeNames } from '../tradeExports';
import { closestName, knownEntities, suggestLinks } from './entityLinks';
import { createMappedImporter, csvHeaders, suggestMapping } from './mapped';
import { RAMP_KINDS } from '../../Counterparties/counterpartyRecords';
import { headerFingerprint, IMPORT_RAMP_KINDS, IMPORT_TEMPLATE_VERSION } from './templateRecords';
import {
  findImportTemplate,
  removeImportTemplate,
  renameImportTemplate,
  saveImportTemplate,
} from './templates';

const colors = { kyc: '#5d83d4', noKyc: '#a4c977' };
const id = (n: number) => `60000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ids = () => {
  let next = 100;
  return () => id(next++);
};
const CSV = [
  'Datum;Typ;BTC;EUR;Verkäufer;Bezahlt mit',
  '01.05.2024;Kauf;0,01;600;Alice;Bargeld',
  '02.05.2024;Kauf;0,02;1200;Bob Miller;N26 Konto',
  '03.05.2024;Kauf;0,01;610;alice;Bargeld',
].join('\n');

function fixture(): Workspace {
  let workspace = createWorkspace('Public import fixture', 'testnet4');
  workspace = saveCounterparty(workspace, { id: id(1), name: 'Alice' });
  workspace = savePaymentAccount(workspace, { id: id(2), name: 'Cash', type: 'cash' });
  return workspace;
}

describe('import links and templates', () => {
  it('suggests close existing names and new entities for the rest', () => {
    expect(closestName('alice ', [{ name: 'Alice' }])?.name).toBe('Alice');
    expect(closestName('Krakn', [{ name: 'Kraken' }])?.name).toBe('Kraken');
    expect(closestName('Bob', [{ name: 'Alice' }])).toBeUndefined();
    const links = suggestLinks(knownEntities(fixture()), 'paymentAccount', [
      'Bargeld',
      'N26 Konto',
    ]);
    expect(links).toEqual({
      bargeld: { to: 'new', name: 'Bargeld', type: 'cash' },
      'n26 konto': { to: 'new', name: 'N26 Konto', type: 'bank' },
    });
  });

  it('creates linked entities, adds the trades and saves the template in one update', () => {
    const workspace = fixture();
    const mapping = { ...suggestMapping(csvHeaders(CSV), CSV), decimal: ',' as const };
    const drafts = createMappedImporter(mapping).parse(CSV).drafts;
    const result = importTradeDrafts(
      workspace,
      {
        drafts,
        target: {},
        links: {
          counterparty: {
            alice: { to: 'existing', id: id(1) },
            'bob miller': { to: 'new', name: 'Bob Miller', rampKind: 'p2p-cash' },
          },
          paymentAccount: {
            bargeld: { to: 'existing', id: id(2) },
            'n26 konto': { to: 'new', name: 'N26 Konto', type: 'bank' },
          },
        },
        template: { name: 'Bitcoin.de', headers: csvHeaders(CSV), format: { mapping } },
      },
      { colors, createId: ids(), now: new Date('2026-01-01T00:00:00Z') },
    );
    const next = result.workspace;
    const names = tradeNames(next);
    expect(
      result.added.map((trade) => [
        names.counterparty(trade.counterpartyId),
        names.paymentAccount(trade.paymentAccountId),
      ]),
    ).toEqual([
      ['Alice', 'Cash'],
      ['Bob Miller', 'N26 Konto'],
      ['Alice', 'Cash'],
    ]);
    const bob = next.counterparties!.definitions.find((party) => party.id === id(100));
    expect(bob?.rampKind).toBe('p2p-cash');
    // The template stores the created entities as existing links.
    const template = findImportTemplate(next.trades?.importTemplates, csvHeaders(CSV))!;
    expect(template).toMatchObject({
      version: IMPORT_TEMPLATE_VERSION,
      name: 'Bitcoin.de',
      links: {
        counterparty: { 'bob miller': { to: 'existing', id: bob!.id } },
        paymentAccount: { 'n26 konto': { to: 'existing' } },
      },
    });
    // Rows the ledger cannot accept create nothing.
    const none = importTradeDrafts(
      workspace,
      { drafts: [], target: {}, links: { counterparty: { '': { to: 'new', name: 'X' } } } },
      { colors, createId: ids() },
    );
    expect(none.workspace).toBe(workspace);
  });

  it('keeps one template per header row, renames and deletes it', () => {
    const headers = csvHeaders(CSV);
    const mapping = suggestMapping(headers, CSV);
    let workspace = saveImportTemplate(
      fixture(),
      { name: 'First', headers, format: { mapping } },
      { createId: () => id(50) },
    );
    workspace = saveImportTemplate(workspace, {
      name: 'Second',
      headers: headers.map((header) => ` ${header.toUpperCase()} `),
      format: { importer: 'kraken-trades' },
    });
    expect(workspace.trades?.importTemplates).toEqual([
      expect.objectContaining({
        id: id(50),
        name: 'Second',
        format: { importer: 'kraken-trades' },
      }),
    ]);
    expect(findImportTemplate(workspace.trades?.importTemplates, ['Datum', 'Typ'])).toBeUndefined();
    workspace = renameImportTemplate(workspace, id(50), 'Renamed');
    expect(workspace.trades?.importTemplates?.[0].name).toBe('Renamed');
    workspace = removeImportTemplate(workspace, id(50));
    expect(workspace.trades?.importTemplates).toBeUndefined();
  });

  it('persists templates encrypted, loads older workspaces and leaves out newer templates', async () => {
    const headers = csvHeaders(CSV);
    const workspace = saveImportTemplate(
      fixture(),
      {
        name: 'Saved',
        headers,
        format: { mapping: { ...suggestMapping(headers, CSV), timeZone: 'Europe/Berlin' } },
        links: { counterparty: { alice: { to: 'existing', id: id(1) } } },
      },
      { createId: () => id(51) },
    );
    const persistence = createWorkspacePersistence();
    const file = await persistence.exportFile(workspace, 'public test password');
    expect(await persistence.readFile(new Blob([file.contents]), 'public test password')).toEqual(
      workspace,
    );
    // A workspace saved before templates existed loads unchanged.
    const older = structuredClone(fixture());
    expect(validateWorkspace(older, false).trades?.importTemplates).toBeUndefined();
    // A template from a later version is left out; the rest of the workspace loads.
    const newer = structuredClone(workspace) as Workspace & {
      trades: { importTemplates: unknown[] };
    };
    newer.trades.importTemplates.push({ version: 2, id: id(52), shape: 'unknown' });
    expect(validateWorkspace(newer, false).trades?.importTemplates).toHaveLength(1);
    // A malformed version 1 template is rejected like any other invalid record.
    const broken = structuredClone(workspace);
    broken.trades!.importTemplates![0].fingerprint = 'not a fingerprint';
    expect(() => validateWorkspace(broken, false)).toThrow();
    expect(headerFingerprint([' Datum ', 'typ'])).toBe(headerFingerprint(['datum', 'TYP']));
    // Templates validate ramp kinds with their own copy of the list.
    expect([...IMPORT_RAMP_KINDS]).toEqual([...RAMP_KINDS]);
  });
});
