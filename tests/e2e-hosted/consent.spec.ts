import { expect, test, type Page } from '@playwright/test';
import { TEST_WORKSPACE_NAME } from '../fixtures/test-workspace';

// Consent to ask a public block explorer, per workspace. Provider hosts are mocked: the test never
// reaches a real server. Any other outside request is aborted and fails the test.
const STATIC_PATH =
  /^\/(?:|index\.html|assets\/[\w.-]+|brand\/[\w.-]+|demo\/test-workspace\.chaingraph|favicon[\w.-]*|apple-touch-icon\.png|android-chrome-[\w.-]+|site\.webmanifest)$/;
const PROVIDER_ORIGINS = new Set(['https://blockstream.info']);
const PASSWORD = 'correct horse battery';

function guardRequests(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const violations: string[] = [];
  const problems: string[] = [];
  const providerRequests: string[] = [];
  void page.context().route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (PROVIDER_ORIGINS.has(url.origin) && request.method() === 'GET') {
      providerRequests.push(url.pathname);
      return route.fulfill({
        status: 404,
        headers: { 'access-control-allow-origin': '*' },
        body: 'mocked provider',
      });
    }
    if (url.origin !== origin || request.method() !== 'GET' || !STATIC_PATH.test(url.pathname)) {
      violations.push(`${request.method()} ${request.url()}`);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && !PROVIDER_ORIGINS.has(new URL(response.url()).origin))
      problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // A Content-Security-Policy violation is reported as a console error.
    if (message.type() === 'error') problems.push(message.text());
  });
  return { violations, problems, providerRequests };
}

async function createWorkspace(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create a workspace' });
  await create.getByLabel('Name (public)').fill(name);
  await create.getByLabel('Bitcoin network').selectOption('testnet4');
  await create.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await create.getByLabel('Confirm password').fill(PASSWORD);
  await create.getByRole('button', { name: /Create workspace/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(name);
}

async function workspaceMenu(page: Page) {
  await page.getByRole('button', { name: 'Workspace menu' }).click();
  return page.getByRole('group', { name: 'Workspace actions' });
}

const offlineIndicator = (page: Page) =>
  page.getByRole('button', { name: 'Browser-only mode details' });
const providerIndicator = (page: Page) => page.getByTestId('public-chain-indicator');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chaingraph.tour.seen', '1'));
});

test('a workspace connects only after consent and keeps it encrypted', async ({
  page,
  baseURL,
}) => {
  const guard = guardRequests(page, baseURL!);
  await createWorkspace(page, 'Consent workspace');
  await expect(offlineIndicator(page)).toBeVisible();
  await expect(providerIndicator(page)).toHaveCount(0);

  await (
    await workspaceMenu(page)
  )
    .getByRole('button', { name: /Connect to a public server/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Connect to a public server?' });
  await expect(dialog).toContainText('Blockstream will see your IP address');
  await expect(dialog).toContainText('including KYC and noKYC wallets you keep here together');
  await dialog.getByRole('button', { name: 'Connect to Blockstream' }).click();
  await expect(dialog).toBeHidden();
  await expect(providerIndicator(page)).toContainText('Blockstream');
  await expect(offlineIndicator(page)).toHaveCount(0);

  await providerIndicator(page).click();
  const about = page.getByRole('dialog', { name: 'About Map Your Sats' });
  await expect(about.getByRole('heading', { name: 'Connected to Blockstream' })).toBeVisible();
  await about.getByRole('button', { name: 'Close dialog' }).click();

  // The consent lives in the encrypted workspace: it survives lock and unlock, and the readable
  // part of browser storage does not name the provider.
  await (await workspaceMenu(page)).getByRole('button', { name: 'Lock workspace' }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).not.toContainText(
    'Consent workspace',
  );
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(
    /blockstream|publicChainAccess/i,
  );
  await page.locator('.saved-row', { hasText: 'Consent workspace' }).click();
  const unlock = page.getByRole('dialog', { name: 'Unlock workspace' });
  await unlock.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await unlock.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(providerIndicator(page)).toContainText('Blockstream');

  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('declining keeps the workspace offline and usable', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  await createWorkspace(page, 'Offline workspace');
  await (
    await workspaceMenu(page)
  )
    .getByRole('button', { name: /Connect to a public server/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Connect to a public server?' });
  await dialog.getByRole('button', { name: 'Stay offline' }).click();
  await expect(dialog).toBeHidden();
  await expect(offlineIndicator(page)).toBeVisible();
  await expect(providerIndicator(page)).toHaveCount(0);

  // Still fully usable offline, and it can be asked again later.
  await page.getByRole('button', { name: 'Add wallet' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Add a wallet' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    (await workspaceMenu(page)).getByRole('button', { name: /Connect to a public server/ }),
  ).toBeVisible();

  expect(guard.providerRequests).toEqual([]);
  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('Disconnect goes offline and Undo does not reconnect', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  await createWorkspace(page, 'Disconnect workspace');
  await (
    await workspaceMenu(page)
  )
    .getByRole('button', { name: /Connect to a public server/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Connect to a public server?' })
    .getByRole('button', { name: 'Connect to Blockstream' })
    .click();
  await expect(providerIndicator(page)).toBeVisible();

  // An ordinary edit while connected, so Undo has a step to restore.
  await (await workspaceMenu(page)).getByRole('button', { name: 'Workspace details' }).click();
  const details = page.getByRole('dialog', { name: 'Workspace details' });
  await details.getByLabel('Workspace description').fill('Edited while connected');
  await details.getByRole('button', { name: 'Done' }).click();

  await (
    await workspaceMenu(page)
  )
    .getByRole('button', { name: 'Disconnect from Blockstream' })
    .click();
  await expect(offlineIndicator(page)).toBeVisible();
  const providerRequestsAtDisconnect = guard.providerRequests.length;

  await page.locator('.workspace-undo').click();
  await (await workspaceMenu(page)).getByRole('button', { name: 'Workspace details' }).click();
  await expect(details.getByLabel('Workspace description')).toHaveValue('');
  await details.getByRole('button', { name: 'Done' }).click();
  await expect(offlineIndicator(page)).toBeVisible();
  await expect(providerIndicator(page)).toHaveCount(0);
  await page.locator('.workspace-redo').click();
  await expect(offlineIndicator(page)).toBeVisible();
  await expect(
    (await workspaceMenu(page)).getByRole('button', { name: /Connect to a public server/ }),
  ).toBeVisible();

  expect(guard.providerRequests).toHaveLength(providerRequestsAtDisconnect);
  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('the demo never asks and stays offline', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('open-demo-workspace').click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(
    TEST_WORKSPACE_NAME,
  );
  await expect(offlineIndicator(page)).toBeVisible();
  const menu = await workspaceMenu(page);
  await expect(menu.getByRole('button', { name: 'Lock workspace' })).toBeVisible();
  await expect(menu.getByRole('button', { name: /Connect to a public server/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await offlineIndicator(page).click();
  const about = page.getByRole('dialog', { name: 'About Map Your Sats' });
  await expect(about.getByRole('heading', { name: 'Not connected' })).toBeVisible();
  await expect(about.getByRole('button', { name: /Connect to a public server/ })).toHaveCount(0);
  await about.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  expect(guard.providerRequests).toEqual([]);
  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});
