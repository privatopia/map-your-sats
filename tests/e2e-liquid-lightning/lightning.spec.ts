import { mockBackend } from '../fixtures/liquidBrowser';
import { LND_CHANNELS_JSON, PHOENIX_CSV, lightningWorkspace } from '../fixtures/lightningBrowser';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import { expect, provenanceSection, fitFlow, test, workbench } from './qa';
import type { Page } from '@playwright/test';

async function importInto(page: Page, account: string, name: string, contents: string) {
  const box = page.getByRole('listitem', { name: account, exact: true });
  await box.getByRole('button', { name: 'Import Lightning history' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import Lightning history' });
  await dialog.getByTestId('lightning-import-file').setInputFiles({
    name,
    mimeType: name.endsWith('.json') ? 'application/json' : 'text/csv',
    buffer: Buffer.from(contents),
  });
  return { box, dialog };
}

test('Phoenix CSV and LND channel list fill the Lightning accounts', async ({ page, qa }) => {
  const backend = await mockBackend(page);
  await openFixtureWorkspace(page, lightningWorkspace(), 'lightning-browser-qa');
  await workbench(page, 'provenance');
  await provenanceSection(page, 'Accounts and swaps');
  await page.getByRole('heading', { name: 'Black boxes' }).scrollIntoViewIfNeeded();
  await qa.shot('black-boxes-empty');

  const phoenix = await importInto(page, 'Phoenix', 'phoenix-export.csv', PHOENIX_CSV);
  await expect(phoenix.dialog).toContainText('4 new entries');
  await expect(phoenix.dialog.getByRole('combobox', { name: 'Format' })).toContainText(
    '(detected)',
  );
  await qa.shot('phoenix-import-preview');
  await phoenix.dialog.getByRole('button', { name: 'Import 4' }).click();
  await expect(phoenix.dialog).toHaveCount(0);

  // The ledger names the swap-in and the channel close: offered as deposit and withdrawal.
  const deposit = phoenix.box.getByRole('button', { name: /as a deposit into Phoenix$/ });
  const withdrawal = phoenix.box.getByRole('button', { name: /as a withdrawal from Phoenix$/ });
  await expect(deposit).toHaveCount(1);
  await expect(withdrawal).toHaveCount(1);
  await phoenix.box.scrollIntoViewIfNeeded();
  await qa.shot('phoenix-onchain-suggestions');
  await deposit.click();
  await withdrawal.click();
  await expect(deposit).toHaveCount(0);
  await expect(withdrawal).toHaveCount(0);
  await phoenix.box.getByRole('button', { name: /^Lightning history \(4\)$/ }).click();
  await expect(
    phoenix.box.getByRole('list', { name: /^Lightning history of Phoenix/ }),
  ).toBeVisible();
  await phoenix.box.scrollIntoViewIfNeeded();
  await qa.shot('phoenix-ledger');
  await phoenix.box.getByRole('button', { name: /^Deposits and withdrawals/ }).click();
  await expect(phoenix.box).toContainText(/Deposit/i);
  await expect(phoenix.box).toContainText(/Withdrawal/i);
  await qa.shot('phoenix-deposits-withdrawals');

  const lnd = await importInto(page, 'LND node', 'listchannels.json', LND_CHANNELS_JSON);
  await expect(lnd.dialog).toContainText('1 new entry');
  await qa.shot('lnd-import-preview');
  await lnd.dialog.getByRole('button', { name: 'Import 1' }).click();
  await expect(lnd.dialog).toHaveCount(0);
  const open = lnd.box.getByRole('button', { name: /as a deposit into LND node$/ });
  await expect(open).toHaveCount(1);
  await open.click();
  await lnd.box.getByRole('button', { name: /^Lightning history \(1\)$/ }).click();
  await expect(lnd.box).toContainText(/Channel open/i);
  await lnd.box.scrollIntoViewIfNeeded();
  await qa.shot('lnd-ledger');

  // The accounts as Flow lanes
  await workbench(page, 'graph');
  const flow = await fitFlow(page);
  // A phone's Flow canvas is short: fit again until the layout has settled with both lanes.
  await expect(async () => {
    await flow.getByRole('button', { name: 'Fit', exact: true }).click();
    await expect(flow.locator('[data-testid="timeline-box-label"]')).toHaveCount(2, {
      timeout: 2000,
    });
  }).toPass({ timeout: 20000 });
  await qa.shot('flow-lightning-lanes');
  await flow.locator('[data-testid="timeline-box-label"]', { hasText: 'Phoenix' }).press('Enter');
  await expect(page.getByTestId('flow-box-panel')).toBeVisible();
  await qa.shot('flow-phoenix-panel');
  expect(backend.unexpected, backend.unexpected.join('\n')).toEqual([]);
});
