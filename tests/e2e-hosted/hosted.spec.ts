import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { buildTestWorkspace, TEST_WORKSPACE_NAME } from '../fixtures/test-workspace';

// The hosted build is a static site: every request must be one of its own files. Anything else,
// including any /api path, is aborted and fails the test.
const STATIC_PATH =
  /^\/(?:|index\.html|assets\/[\w.-]+|brand\/[\w.-]+|demo\/test-workspace\.chaingraph|favicon[\w.-]*|apple-touch-icon\.png|android-chrome-[\w.-]+|site\.webmanifest)$/;

function guardRequests(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const violations: string[] = [];
  const problems: string[] = [];
  void page.context().route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin !== origin || request.method() !== 'GET' || !STATIC_PATH.test(url.pathname)) {
      violations.push(`${request.method()} ${request.url()}`);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // A Content-Security-Policy violation is reported as a console error.
    if (message.type() === 'error') problems.push(message.text());
  });
  return { violations, problems };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chaingraph.tour.seen', '1'));
});

test('the banner explains browser-only mode and stays dismissed', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  await page.goto('/');
  const banner = page.getByTestId('hosted-banner');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('link', { name: /self-hosting guide/i })).toHaveAttribute(
    'href',
    /github\.com\/privatopia\/map-your-sats/,
  );
  await expect(banner.getByRole('link', { name: /project page/i })).toHaveAttribute(
    'href',
    'https://privatopia.de/map-your-sats',
  );
  await expect(page.getByRole('button', { name: 'Browser-only mode details' })).toBeVisible();
  await banner.getByRole('button', { name: /dismiss/i }).click();
  await expect(banner).toBeHidden();
  await page.reload();
  await expect(page.getByTestId('open-demo-workspace')).toBeVisible();
  await expect(page.getByTestId('hosted-banner')).toBeHidden();
  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('the demo opens without a password, shows its data and resets', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  await page.goto('/');
  await page.getByTestId('open-demo-workspace').click();
  const tabs = page.getByRole('navigation', { name: 'Open workspaces' });
  await expect(tabs).toContainText(TEST_WORKSPACE_NAME);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Graph, Analysis and Provenance are in the workspace menu.
  const investigate = async (label: string) => {
    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page
      .getByRole('group', { name: 'Workspace actions' })
      .getByRole('combobox', { name: 'Investigation tools' })
      .selectOption({ label });
  };
  await investigate('Provenance');
  // Nine wallets with labelled inflows: the overview lists every wallet.
  await expect(page.getByRole('table').first()).toContainText('Savings (Sparrow)');
  await investigate('Graph');
  await expect(page.getByTestId('flow-view')).toBeVisible();
  // Live lookups are off in the demo and say why; the demo never offers to connect.
  await expect(page.locator('.connection-notice')).toContainText(/disabled in this demo/i);

  // An edit to the demo is saved in this browser; Reset restores the original.
  const unknowns = page.getByRole('group', { name: 'Transactions to label' });
  await expect(unknowns).toContainText('11 to label');
  await unknowns.getByRole('button', { name: 'Next unknown' }).click();
  const quickLabel = page.getByTestId('quick-label');
  await quickLabel.getByRole('button', { name: 'Cash meetup' }).click();
  await quickLabel.getByRole('button', { name: 'noKYC', exact: true }).click();
  await expect(unknowns).toContainText('10 to label');
  await page.keyboard.press('Control+s');
  await expect(tabs.getByLabel('Unsaved changes')).toHaveCount(0);

  await tabs.getByRole('button', { name: 'Workspaces' }).click();
  await page.getByTestId('open-demo-workspace').click();
  await expect(unknowns).toContainText('10 to label');
  await tabs.getByRole('button', { name: 'Workspaces' }).click();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await expect(tabs).toContainText(TEST_WORKSPACE_NAME);
  await investigate('Graph');
  await expect(unknowns).toContainText('11 to label');

  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('an own workspace derives wallet addresses offline', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  // A watch-only key from the public test seed; nothing is fetched for it.
  const { workspace } = buildTestWorkspace();
  const key = workspace.wallets.definitions.find(
    (wallet) => wallet.name === 'Savings (Sparrow)',
  )!.key;

  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create a workspace' });
  await create.getByLabel('Name (public)').fill('My own wallets');
  await create.getByLabel('Bitcoin network').selectOption('testnet4');
  await create.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await create.getByLabel('Confirm password').fill('correct horse battery');
  await create.getByRole('button', { name: /Create workspace/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(
    'My own wallets',
  );

  await page.getByRole('button', { name: 'Add wallet' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a wallet' });
  await dialog.getByLabel('Wallet name').fill('Spending');
  await dialog.getByLabel('Extended public key').fill(key);
  await dialog.getByRole('button', { name: 'Preview first receive address' }).click();
  const first = workspace.wallets.definitions
    .find((wallet) => wallet.name === 'Savings (Sparrow)')!
    .addresses.find((address) => address.branch === 0 && address.index === 0)!.address;
  await expect(dialog.locator('.preview-address')).toHaveText(first);
  await dialog.getByRole('button', { name: 'Add wallet', exact: true }).click();
  await expect(dialog).toBeHidden();
  // Adding a wallet asks whether its chain data may be loaded; Stay offline sends nothing.
  const consent = page.getByRole('dialog', { name: 'Connect to a public server?' });
  await consent.getByRole('button', { name: 'Stay offline' }).click();
  await expect(consent).toBeHidden();

  // The wallet is in the workspace with its derived addresses. Refresh asks again.
  const wallet = page.locator('#wallet-workspace');
  await expect(wallet.getByRole('combobox').first()).toHaveValue(/.+/);
  await expect(wallet.getByText(/^Not connected: connect this workspace/).first()).toBeVisible();
  await wallet.getByRole('button', { name: 'Refresh wallet' }).click();
  await consent.getByRole('button', { name: 'Stay offline' }).click();
  await expect(consent).toBeHidden();
  await wallet.getByRole('button', { name: 'Addresses', exact: true }).click();
  await expect(wallet.getByText(first.slice(0, 8)).first()).toBeVisible();

  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});

test('a multisig wallet from a sample file is added offline', async ({ page, baseURL }) => {
  const guard = guardRequests(page, baseURL!);
  // Synthetic sample with the public BIP-129 test keys (tests/fixtures/multisig/SOURCE.md).
  const file = readFileSync('tests/fixtures/multisig/multisig-sparrow-descriptor.txt', 'utf8');
  const first = 'bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej';

  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create a workspace' });
  await create.getByLabel('Name (public)').fill('Shared vault');
  await create.getByLabel('Bitcoin network').selectOption('mainnet');
  await create.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await create.getByLabel('Confirm password').fill('correct horse battery');
  await create.getByRole('button', { name: /Create workspace/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(
    'Shared vault',
  );

  await page.getByRole('button', { name: 'Add wallet' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a wallet' });
  await dialog.getByRole('tab', { name: 'Multisig' }).click();
  await dialog.getByLabel('Wallet name').fill('Vault');
  await dialog.getByLabel('Multisig descriptor or wallet file').fill(file);
  const preview = dialog.getByRole('region', { name: 'Wallet preview' });
  await expect(preview).toContainText('2 of 2');
  await expect(preview).toContainText(first);
  await dialog.getByRole('button', { name: 'Add multisig wallet' }).click();
  await expect(dialog).toBeHidden();
  const consent = page.getByRole('dialog', { name: 'Connect to a public server?' });
  await consent.getByRole('button', { name: 'Stay offline' }).click();
  await expect(consent).toBeHidden();

  // Listed with its kind; Refresh asks for consent first, Stay offline sends nothing.
  const wallets = page
    .locator('#wallet-workspace')
    .getByRole('region', { name: 'Multisig and address-list wallets' });
  await expect(wallets).toContainText('Vault');
  await expect(wallets).toContainText('2 of 2 multisig');
  await wallets.getByRole('button', { name: 'Refresh Vault' }).click();
  await consent.getByRole('button', { name: 'Stay offline' }).click();
  await expect(consent).toBeHidden();

  // Rename keeps the wallet; Stop watching removes it.
  await wallets.getByRole('button', { name: 'Rename Vault' }).click();
  const rename = page.getByRole('dialog', { name: 'Edit wallet name' });
  await rename.getByLabel('Wallet name').fill('Family vault');
  await rename.getByRole('button', { name: 'Done' }).click();
  await expect(wallets).toContainText('Family vault');
  await wallets.getByRole('button', { name: 'Stop watching Family vault' }).click();
  await expect(wallets).toBeHidden();

  expect(guard.violations).toEqual([]);
  expect(guard.problems).toEqual([]);
});
