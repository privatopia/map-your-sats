import { mockBackend } from '../fixtures/liquidBrowser';
import { lightningRoundTripWorkspace } from '../fixtures/lightningRoundTripBrowser';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import { expect, fitFlow, provenanceSection, setLanguage, test, workbench } from './qa';

test('Lightning worklist, transfers between accounts and a round trip', async ({ page, qa }) => {
  const backend = await mockBackend(page);
  await openFixtureWorkspace(page, lightningRoundTripWorkspace(), 'lightning-round-trip-qa');
  await workbench(page, 'provenance');
  await provenanceSection(page, 'Accounts and swaps');

  // The threshold the first import wrote, and the note that no prices are loaded
  const threshold = page.getByRole('group', { name: 'Ignore Lightning payments under' });
  await expect(threshold.getByRole('button', { name: '100 EUR' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText(/No EUR prices are loaded/)).toBeVisible();
  await threshold.scrollIntoViewIfNeeded();
  await qa.shot('threshold');

  // A receipt names its sender and leaves the list
  const phoenix = page.getByRole('listitem', { name: 'Phoenix', exact: true });
  await phoenix.getByRole('button', { name: /^To explain/ }).click();
  const explain = page.getByRole('region', { name: 'Lightning payments to explain in Phoenix' });
  await expect(explain).toBeVisible();
  await explain.scrollIntoViewIfNeeded();
  await qa.shot('worklist');
  const receipt = explain.getByTestId('lightning-explain-row').filter({ hasText: 'Robosats' });
  await receipt.getByRole('combobox').selectOption({ label: 'Friend' });
  await expect(explain.getByText('Robosats')).toHaveCount(0);

  // Transfers: the hash pair is in force, the amount-and-time pair needs one click
  const transfers = page.getByRole('region', { name: 'Transfers between your accounts' });
  const likely = transfers.getByRole('list', { name: 'Likely transfers' });
  await expect(likely.getByTestId('lightning-transfer-row')).toHaveCount(1);
  await transfers.scrollIntoViewIfNeeded();
  await qa.shot('transfers-likely');
  await likely.getByRole('button', { name: /^Confirm transfer/ }).click();
  await expect(
    transfers
      .getByRole('list', { name: 'Confirmed transfers' })
      .getByTestId('lightning-transfer-row'),
  ).toHaveCount(2);
  await qa.shot('transfers-confirmed');

  // A round trip: a Lightning payment out, a Lightning receipt back weeks later, via Monero
  await page.getByRole('button', { name: 'Link a round trip' }).click();
  const form = page.getByRole('form', { name: 'Link a round trip' });
  await form
    .getByRole('group', { name: 'Outgoing payments' })
    .getByRole('checkbox', { name: /Swap to XMR/ })
    .check();
  await form
    .getByRole('search', { name: 'Search incoming payments' })
    .getByRole('searchbox')
    .fill('xmr');
  await form
    .getByRole('group', { name: 'Incoming payments' })
    .getByRole('checkbox', { name: /XMR back/ })
    .check();
  await form.getByRole('combobox', { name: 'What was in between?' }).selectOption('monero');
  await form.scrollIntoViewIfNeeded();
  await qa.shot('round-trip-form');
  await form.getByRole('button', { name: 'Link', exact: true }).click();
  const trip = page.getByTestId('round-trip');
  await expect(trip.getByTestId('round-trip-marker')).toHaveText('via Monero');
  await trip.scrollIntoViewIfNeeded();
  await qa.shot('round-trip-card');

  // German copy of the section
  await setLanguage(page, 'de');
  await expect(
    page.getByRole('region', { name: 'Transfers zwischen deinen Konten' }),
  ).toBeVisible();
  await expect(trip.getByTestId('round-trip-marker')).toHaveText('über Monero');
  await expect(
    page.getByRole('group', { name: 'Lightning-Zahlungen ignorieren unter' }),
  ).toBeVisible();
  await qa.shot('german');
  await setLanguage(page, 'en');

  // Flow: an edge between the two Lightning account lanes for each confirmed transfer
  await workbench(page, 'graph');
  const flow = await fitFlow(page);
  await expect(async () => {
    await flow.getByRole('button', { name: 'Fit', exact: true }).click();
    await expect(flow.locator('[data-testid="timeline-box-label"]')).toHaveCount(2, {
      timeout: 2000,
    });
  }).toPass({ timeout: 20000 });
  await expect(flow.locator('[data-testid="timeline-lane-transfer"]')).toHaveCount(2);
  await qa.shot('flow-transfer-edges');
  expect(backend.unexpected, backend.unexpected.join('\n')).toEqual([]);
});
