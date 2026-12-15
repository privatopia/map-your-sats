import { describe, expect, it } from 'vitest';
import {
  MATCHED_PAYMENT_ID,
  nextFeaturesWorkspace,
} from '../../../../tests/fixtures/nextFeaturesWorkspace';
import { createWorkspacePersistence } from '../Persistence';
import type { Workspace } from '../workspace';
import {
  addImportedFiatPayments,
  fiatPaymentsOf,
  markFiatPaymentMatched,
  rejectFiatPaymentCandidate,
  unmatchFiatPayment,
  withFiatPayments,
} from './fiatPaymentEdits';
import { fiatPaymentCandidateKey } from './fiatPayments';
import { paymentsFromTickedRows } from './import/bankRows';
import { fixtureBytes } from './import/fixtures.test-helpers';
import { readBankFile } from './import/registry';

const PASSWORD = 'outside-payments-fixture';
const persistence = createWorkspacePersistence();
const ids = () => {
  let next = 0;
  return () => `72000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
};

async function saveAndOpen(workspace: Workspace) {
  const { contents } = await persistence.exportFile(workspace, PASSWORD);
  const reopened = await persistence.readFile(new Blob([contents]), PASSWORD);
  // What was saved is what opens again (checked below), so its text stands for the document.
  return { document: JSON.stringify(reopened), reopened };
}

describe('outside payments in a saved workspace', () => {
  it('survive saving and reopening, with only the ticked rows and no account data', async () => {
    const workspace = nextFeaturesWorkspace();
    const before = fiatPaymentsOf(workspace);
    const camt = readBankFile(fixtureBytes('camt053-001-08.xml'))!;
    const revolut = readBankFile(fixtureBytes('revolut-personal-statement.csv'))!;
    const createId = ids();
    const ticked = [
      ...paymentsFromTickedRows(camt, [{ line: 1, platform: 'Peach' }], createId),
      ...paymentsFromTickedRows(revolut, [{ line: 3, note: 'Bisq Easy' }], createId),
    ];
    const { list } = addImportedFiatPayments(before, ticked);
    const rejected = rejectFiatPaymentCandidate(
      list,
      ticked[0].id,
      fiatPaymentCandidateKey({ kind: 'bitcoin', txid: 'ab'.repeat(32) }),
    );
    const edited = withFiatPayments(workspace, rejected);
    expect(fiatPaymentsOf(edited)).toEqual(rejected);
    expect(edited.trades?.entries).toEqual(workspace.trades?.entries);

    const { document, reopened } = await saveAndOpen(edited);
    expect(reopened).toEqual(edited);
    expect(fiatPaymentsOf(reopened)).toHaveLength(before.length + 2);
    expect(fiatPaymentsOf(reopened).slice(-2)).toEqual([
      {
        id: ticked[0].id,
        date: '2026-03-03',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        platform: 'Peach',
        source: 'camt053',
        externalRef: 'SYNTH-REF-0001',
        status: 'open',
        rejectedCandidates: [`btc:${'ab'.repeat(32)}`],
      },
      {
        id: ticked[1].id,
        date: '2026-03-03T19:42:12.000Z',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        note: 'Bisq Easy',
        source: 'revolut-csv',
        status: 'open',
      },
    ]);
    // Unticked rows, statement text, IBANs, BICs, the owner and balances are not in the file.
    for (const value of [
      'DE00',
      'TESTDEFF',
      'Testkunde',
      'Mustermann',
      'Erika',
      'Bakery',
      '1734.56',
      'SYNTH-REF-0002',
    ])
      expect(document).not.toContain(value);
  });

  it('keep a match and its undo through a save', async () => {
    const workspace = nextFeaturesWorkspace();
    const matched = fiatPaymentsOf(workspace).find((entry) => entry.id === MATCHED_PAYMENT_ID)!;
    const undone = withFiatPayments(
      workspace,
      unmatchFiatPayment(fiatPaymentsOf(workspace), MATCHED_PAYMENT_ID),
    );
    const { reopened } = await saveAndOpen(undone);
    const reopenedPayment = fiatPaymentsOf(reopened).find(
      (entry) => entry.id === MATCHED_PAYMENT_ID,
    )!;
    expect(reopenedPayment.status).toBe('open');
    expect(reopenedPayment.tradeId).toBeUndefined();
    const rematched = withFiatPayments(
      reopened,
      markFiatPaymentMatched(fiatPaymentsOf(reopened), MATCHED_PAYMENT_ID, matched.tradeId!),
    );
    expect((await saveAndOpen(rematched)).reopened).toEqual(workspace);
  });

  it('leave no payments field once the last payment is gone', () => {
    const workspace = withFiatPayments({ version: 11 } as Workspace, []);
    expect(workspace.trades).toBeUndefined();
  });
});
