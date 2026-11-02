import { expect, test, type Page } from '@playwright/test';
import { buildTestWorkspace, TEST_WORKSPACE_PASSWORD } from '../fixtures/test-workspace';
import { openFixtureWorkspace } from '../fixtures/open-workspace';

// Walks the made-up test workspace through every workbench and Provenance section in both
// themes. Screenshots land in artifacts/ (ignored by git) for manual review.
const SHOTS = 'artifacts/tour';
const SECTIONS = [
  'Overview',
  'Inflows to label',
  'Outflows to label',
  'Coins',
  'KYC + noKYC combined',
  'Sources',
  'Accounts and swaps',
  'Possible own wallets',
];

async function workbench(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Workbench' }).getByRole('button', { name }).click();
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

for (const theme of ['light', 'dark'] as const) {
  test(`test workspace tour (${theme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      // The e2e server has no node backend, so its /api requests fail by design (checked below).
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
        errors.push(message.text());
    });
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      if (response.status() >= 400 && !path.startsWith('/api/'))
        errors.push(`${response.status()} ${path}`);
    });
    const requests = new Set<string>();
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname !== '127.0.0.1') requests.add(url.origin);
    });
    await page.addInitScript((value) => {
      try {
        localStorage.setItem('map-your-sats.color-theme', value);
      } catch {
        // Storage may be unavailable; the default theme is then used.
      }
    }, theme);
    await page.emulateMedia({ colorScheme: theme });

    const { workspace } = buildTestWorkspace();
    await openFixtureWorkspace(page, workspace, TEST_WORKSPACE_PASSWORD);
    await shot(page, `${theme}-00-opened`);

    await workbench(page, 'Wallet');
    await shot(page, `${theme}-01-wallet`);

    await workbench(page, 'Graph');
    await expect(page.getByTestId('flow-view')).toBeVisible();
    await shot(page, `${theme}-02-flow`);

    await workbench(page, 'Analysis');
    await shot(page, `${theme}-03-analysis`);

    await workbench(page, 'Provenance');
    for (const [index, section] of SECTIONS.entries()) {
      const control = page.getByRole('button', { name: section, exact: false }).first();
      const tab = (await control.count())
        ? control
        : page.getByRole('tab', { name: section, exact: false }).first();
      await tab.click();
      const slug = section
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await shot(page, `${theme}-1${index}-provenance-${slug}`);
    }

    await workbench(page, 'Buys & sells');
    const trades = page.locator('#trades-workspace');
    await expect(trades.getByRole('table')).toBeVisible();
    await shot(page, `${theme}-20-trades`);
    await trades.getByRole('button', { name: /Next missing/ }).click();
    await expect(trades.getByRole('region', { name: /Buy on/ })).toBeVisible();
    await shot(page, `${theme}-22-trades-editor`);
    await trades.getByRole('combobox', { name: 'Cost basis method' }).selectOption('fifo');
    await trades.getByRole('heading', { name: 'Cost basis' }).scrollIntoViewIfNeeded();
    await shot(page, `${theme}-23-trades-fifo`);

    expect(errors, errors.join('\n')).toEqual([]);
    expect([...requests], 'requests outside 127.0.0.1').toEqual([]);
  });
}
