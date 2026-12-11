import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  BIP84_ZPUB,
  BITCOIN_PAYMENT,
  guardRequests,
  LWK_MAINNET_DESCRIPTOR,
} from './blockstreamMock';

// Chain actions on the hosted site: the first one asks for consent, then loads from the mocked
// Blockstream server (no real network). Screenshots land in artifacts/ for manual review.
const SHOTS = 'artifacts/hosted-screenshots';
const PASSWORD = 'correct horse battery';
const CONSENT_EN = 'Connect to a public server?';
const CONSENT_DE = 'Mit einem öffentlichen Server verbinden?';

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function createWorkspace(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create a workspace' });
  await create.getByLabel('Name (public)').fill(name);
  await create.getByLabel('Bitcoin network').selectOption('mainnet');
  await create.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await create.getByLabel('Confirm password').fill(PASSWORD);
  await create.getByRole('button', { name: /Create workspace/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(name);
}

function expectClean(guard: ReturnType<typeof guardRequests>) {
  expect(guard.violations).toEqual([]);
  expect(guard.unknown).toEqual([]);
  expect(guard.problems).toEqual([]);
  // Only the fixed script-hash, transaction and block routes; never an address route.
  for (const path of guard.providerRequests)
    expect(path).toMatch(
      /^\/(?:liquid\/|liquidtestnet\/|testnet4\/)?api\/(?:block-height\/\d+|blocks\/tip\/(?:height|hash)|block\/[0-9a-f]{64}(?:\/status)?|tx\/[0-9a-f]{64}(?:\/hex|\/status|\/outspends)?|scripthash\/[0-9a-f]{64}(?:\/txs(?:\/chain\/[0-9a-f]{64})?|\/utxo)?)$/,
    );
}

const providerIndicator = (page: Page) => page.getByTestId('public-chain-indicator');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chaingraph.tour.seen', '1'));
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('adding a Bitcoin wallet asks first, then scans it from the public server', async ({
    page,
    baseURL,
  }) => {
    const guard = guardRequests(page, baseURL!);
    await createWorkspace(page, 'Bitcoin workspace');
    await page.getByRole('button', { name: 'Add wallet' }).first().click();
    const add = page.getByRole('dialog', { name: 'Add a wallet' });
    await add.getByLabel('Wallet name').fill('BIP84 test wallet');
    await add.getByLabel('Extended public key').fill(BIP84_ZPUB);
    await add.getByRole('button', { name: 'Add wallet', exact: true }).click();

    const consent = page.getByRole('dialog', { name: CONSENT_EN });
    await expect(consent).toContainText('Blockstream will see your IP address');
    expect(guard.providerRequests).toEqual([]);
    await shot(page, 'desktop-consent-en');
    await consent.getByRole('button', { name: 'Connect to Blockstream' }).click();
    await expect(consent).toBeHidden();
    await expect(providerIndicator(page)).toContainText('Public server: Blockstream');

    // The new wallet is scanned at once; its one synthetic payment is found and checked.
    const wallet = page.locator('#wallet-workspace');
    await expect(wallet.getByLabel('Wallet balance at last coin check')).toContainText(
      /0\.00\D{0,3}050\D{0,3}000\D{0,3}BTC/,
      {
        timeout: 30_000,
      },
    );
    expect(guard.providerRequests).toContain(`/api/tx/${BITCOIN_PAYMENT.txid}/hex`);
    await shot(page, 'desktop-wallet-connected');

    // Spender lookups stay off on hosted, with the reason on the button.
    await page.getByRole('navigation', { name: 'Workbench' }).getByText('Transaction view').click();
    await page.getByLabel('Transaction, output, or address').fill(BITCOIN_PAYMENT.txid);
    await page.getByRole('button', { name: 'Add to graph' }).click();
    const findSpending = page.getByRole('button', { name: 'Find spending txs' }).first();
    await expect(findSpending).toBeDisabled();
    await expect(findSpending).toHaveAttribute('title', /own Map Your Sats installation/);
    await shot(page, 'desktop-find-spending-disabled');

    // Price refresh is off on hosted, with its reason.
    await page.getByRole('navigation', { name: 'Workbench' }).getByText('Buys & sells').click();
    const refreshPrices = page.getByRole('button', { name: 'Refresh prices' });
    await expect(refreshPrices).toBeDisabled();
    await expect(refreshPrices).toHaveAttribute('title', /cannot refresh prices/);
    await shot(page, 'desktop-prices-disabled');

    expectClean(guard);
  });

  test('adding a Liquid wallet asks first, then scans and unblinds it', async ({
    page,
    baseURL,
  }) => {
    const guard = guardRequests(page, baseURL!);
    await createWorkspace(page, 'Liquid workspace');
    await page.getByRole('button', { name: 'Add wallet' }).first().click();
    const add = page.getByRole('dialog', { name: 'Add a wallet' });
    await add.getByRole('tab', { name: 'Liquid' }).click();
    await expect(add.getByRole('status')).toContainText('not connected to a public server yet');
    await add.getByLabel('Wallet name').fill('LWK test wallet');
    await add.getByLabel('CT descriptor').fill(LWK_MAINNET_DESCRIPTOR);
    await shot(page, 'desktop-liquid-add-offline');
    await add.getByRole('button', { name: 'Add Liquid wallet' }).click();

    const consent = page.getByRole('dialog', { name: CONSENT_EN });
    await consent.getByRole('button', { name: 'Stay offline' }).click();
    await expect(consent).toBeHidden();
    const liquid = page.locator('.liquid-wallets');
    await expect(liquid).toContainText('Not connected');
    await expect(liquid).toContainText('Not scanned');
    expect(guard.providerRequests).toEqual([]);
    await shot(page, 'desktop-liquid-declined');

    // Refresh asks again; after Connect the wallet is scanned and its own output unblinded.
    await liquid.getByRole('button', { name: 'Refresh LWK test wallet' }).click();
    await consent.getByRole('button', { name: 'Connect to Blockstream' }).click();
    await expect(liquid.getByRole('table', { name: 'Balances of LWK test wallet' })).toContainText(
      'L-BTC',
      { timeout: 30_000 },
    );
    await expect(liquid).not.toContainText('Not scanned');
    expect(guard.providerRequests.some((path) => path.startsWith('/liquid/api/tx/'))).toBe(true);
    await shot(page, 'desktop-liquid-connected');

    expectClean(guard);
  });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a lookup asks in English and German; declining keeps it offline', async ({
    page,
    baseURL,
  }) => {
    const guard = guardRequests(page, baseURL!);
    await createWorkspace(page, 'Lookup workspace');
    await shot(page, 'mobile-workspace-offline');
    const lookup = async () => {
      await page.locator('.search-form input').fill(BITCOIN_PAYMENT.txid);
      await page.locator('.search-form .search-go').click();
    };

    await lookup();
    const consent = page.getByRole('dialog', { name: CONSENT_EN });
    await expect(consent).toBeVisible();
    await shot(page, 'mobile-consent-en');
    await consent.getByRole('button', { name: 'Stay offline' }).click();
    await expect(page.getByText(/live lookup is unavailable/)).toBeVisible();
    expect(guard.providerRequests).toEqual([]);

    await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
    await lookup();
    const consentDe = page.getByRole('dialog', { name: CONSENT_DE });
    await expect(consentDe).toContainText('Blockstream sieht dabei deine IP-Adresse');
    await shot(page, 'mobile-consent-de');
    await consentDe.getByRole('button', { name: 'Offline bleiben' }).click();
    await expect(consentDe).toBeHidden();
    expect(guard.providerRequests).toEqual([]);
    await shot(page, 'mobile-declined-de');

    // Accepting runs the same lookup against the public server.
    await lookup();
    await consentDe.getByRole('button', { name: 'Mit Blockstream verbinden' }).click();
    await expect(providerIndicator(page)).toBeVisible();
    await expect
      .poll(() => guard.providerRequests, { timeout: 30_000 })
      .toContain(`/api/tx/${BITCOIN_PAYMENT.txid}/hex`);
    await expect(page.locator('.search-form input')).toHaveValue('', { timeout: 30_000 });
    await shot(page, 'mobile-connected-de');

    expectClean(guard);
  });
});
