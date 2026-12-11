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
  const nav = page.getByRole('navigation', { name: 'Workbench' });
  if (['Graph', 'Analysis', 'Provenance'].includes(name)) {
    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('combobox', { name: 'Investigation tools' }).selectOption({ label: name });
  } else await nav.getByRole('button', { name, exact: true }).click();
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

for (const theme of ['light', 'dark'] as const) {
  test(`test workspace tour (${theme})`, async ({ page }) => {
    // Every workbench, eight Provenance sections and two CSV imports: longer than one smoke test.
    test.setTimeout(180_000);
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
        // Flow opens in Compact; the tour walks the Timeline's lanes, chips and black boxes.
        localStorage.setItem('map-your-sats.flow-layout', 'timeline');
      } catch {
        // Storage may be unavailable; the default theme is then used.
      }
    }, theme);
    await page.emulateMedia({ colorScheme: theme });

    const { workspace } = buildTestWorkspace();
    await openFixtureWorkspace(page, workspace, TEST_WORKSPACE_PASSWORD);
    await shot(page, `${theme}-00-opened`);

    await workbench(page, 'Wallets');
    await shot(page, `${theme}-01-wallet`);

    await workbench(page, 'Graph');
    await expect(page.getByTestId('flow-view')).toBeVisible();
    await shot(page, `${theme}-02-flow`);
    // Fit shows every lane of the timeline at once; the legend is folded away for it
    const flow = page.getByTestId('flow-view');
    const legend = flow.locator('button[aria-expanded="true"]', { hasText: 'Legend' });
    if (await legend.count()) await legend.click();
    await flow.getByRole('button', { name: 'Fit', exact: true }).click();
    await shot(page, `${theme}-02-flow-fit`);

    // Every follow button on screen takes its own clicks: no minimap, legend or lane name covers
    // one, the lowest left one included.
    const canvas = (await flow.locator('.cgx-viewport__scroll').boundingBox())!;
    const follows = flow.locator(
      'g[role="button"][aria-label^="Follow these coins"], g[role="button"][aria-label="Needs a connection to your node"], [data-testid="port-follow"]',
    );
    let lowest: { index: number; x: number; y: number } | undefined;
    for (let index = 0; index < (await follows.count()); index++) {
      const box = await follows.nth(index).boundingBox();
      if (!box || box.y + box.height > canvas.y + canvas.height || box.x < canvas.x) continue;
      if (!lowest || box.y > lowest.y + 4 || (Math.abs(box.y - lowest.y) <= 4 && box.x < lowest.x))
        lowest = { index, x: box.x, y: box.y };
    }
    expect(lowest).toBeDefined();
    await follows.nth(lowest!.index).click({ trial: true });

    // A possible own wallet's chip opens its decision in the sidebar
    // (from the keyboard: the chip may sit below the fitted view)
    await flow.locator('[data-testid="flow-chip"][data-suggestion]').first().press('Enter');
    await expect(page.getByTestId('own-wallet-suggestion')).toBeVisible();
    await shot(page, `${theme}-02-flow-own-wallet`);
    // A black box lane's name opens the account's movements beside Flow
    await flow.locator('[data-testid="timeline-box-label"]').first().press('Enter');
    await expect(page.getByTestId('flow-box-panel')).toBeVisible();
    await shot(page, `${theme}-02-flow-black-box`);
    await page.getByRole('button', { name: 'Close account details' }).click();
    // Amounts switch to sats and back
    await flow.getByRole('button', { name: 'sats', exact: true }).click();
    await shot(page, `${theme}-02-flow-sats`);
    await flow.getByRole('button', { name: 'BTC', exact: true }).click();

    // Label an unknown from Flow: Next unknown opens the oldest one with its quick labels.
    const unknowns = page.getByRole('group', { name: 'Transactions to label' });
    await expect(unknowns).toContainText('11 to label');
    await unknowns.getByRole('button', { name: 'Next unknown' }).click();
    const quickLabel = page.getByTestId('quick-label');
    await expect(quickLabel).toBeVisible();
    // A closed legend leaves the centred transaction in full view
    if (await legend.count()) await legend.click();
    await expect(page.getByTestId('node-attention').first()).toBeVisible();
    await shot(page, `${theme}-02-flow-quick-label`);
    await quickLabel.getByRole('button', { name: 'Cash meetup' }).click();
    await quickLabel.getByRole('button', { name: 'noKYC', exact: true }).click();
    await expect(unknowns).toContainText('10 to label');
    await shot(page, `${theme}-02-flow-quick-label-done`);
    // Both edits are ordinary workspace edits: Undo puts the unknown back.
    for (let step = 0; step < 2; step++)
      await page
        .getByRole('button', { name: /^Undo: / })
        .first()
        .click();
    await expect(unknowns).toContainText('11 to label');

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

    // Black boxes: Phoenix with its recorded balances beside the other own accounts.
    await page.getByRole('button', { name: 'Accounts and swaps', exact: false }).first().click();
    const phoenix = page.getByRole('listitem', { name: 'Phoenix' });
    await phoenix.getByRole('button', { name: /^Recorded balances/ }).click();
    await expect(phoenix.getByText('Phoenix app', { exact: true })).toBeVisible();
    await page.getByRole('heading', { name: 'Black boxes' }).scrollIntoViewIfNeeded();
    await shot(page, `${theme}-18-provenance-black-boxes`);

    // A combined KYC and noKYC event shown on the graph: its warning explains what happened.
    await page.getByRole('button', { name: 'KYC + noKYC combined', exact: false }).first().click();
    await page
      .getByRole('button', { name: /^Show .* on graph$/ })
      .first()
      .click();
    await expect(page.getByTestId('quick-label')).toBeVisible();
    await expect(
      page.locator('[data-testid="node-attention"][data-kind="warning"]'),
    ).not.toHaveCount(0);
    await shot(page, `${theme}-20-flow-warning`);

    await workbench(page, 'Buys & sells');
    const trades = page.locator('#trades-workspace');
    // The trade ledger, not the tax tables above and below it
    await expect(
      trades.getByRole('region', { name: 'Trades', exact: true }).getByRole('table'),
    ).toBeVisible();
    // A made-up daily EUR price file, imported as the alternative to a mempool refresh.
    const start = Date.UTC(2024, 10, 1);
    const prices = Array.from({ length: 730 }, (_, day) => {
      const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
      return `${date},${Math.round(85_000 + 12_000 * Math.sin(day / 60) + day * 8)}`;
    });
    await trades.getByLabel('Import a price file').setInputFiles({
      name: 'test-prices.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(['date,eur', ...prices].join('\n')),
    });
    await expect(trades.getByText(/Market prices from a price file/)).toBeVisible();
    await shot(page, `${theme}-30-trades`);
    await trades.getByRole('button', { name: /Next missing/ }).click();
    await expect(trades.getByRole('region', { name: /Buy on/ })).toBeVisible();
    await shot(page, `${theme}-31-trades-editor`);
    await trades.getByRole('combobox', { name: 'Cost basis method' }).selectOption('fifo');
    await trades.getByRole('heading', { name: 'Cost basis' }).scrollIntoViewIfNeeded();
    await shot(page, `${theme}-32-trades-fifo`);
    await trades.getByRole('button', { name: 'Import CSV' }).click();
    await page.getByTestId('trade-import-file').setInputFiles({
      name: 'kraken-trades.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          '"txid","ordertxid","pair","time","type","ordertype","price","cost","fee","vol","margin","misc","ledgers"',
          '"TEST-1","O1","XXBTZEUR","2026-10-01 10:00:00","buy","limit","90000","900.00","1.44","0.01","0","",""',
          '"TEST-2","O2","XXBTZEUR","2026-10-08 10:00:00","buy","limit","91000","455.00","0.73","0.005","0","",""',
        ].join('\n'),
      ),
    });
    await expect(page.getByRole('button', { name: /^Import 2$/ })).toBeVisible();
    await shot(page, `${theme}-33-trades-import`);
    // A made-up bank export no importer knows: columns, type values and names are mapped.
    await page.getByTestId('trade-import-file').setInputFiles({
      name: 'test-bank-export.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'Buchungsdatum;Vorgang;Menge (mBTC);Betrag;Währung;Gebühr;Gegenpartei;Bezahlt mit;Referenz',
          '03.10.2026 18:30;Kauf;2,5;"237,50";EUR;0,50;Erika Muster;Bargeld;T-100',
          '12.10.2026 09:15;Kauf;1,2;"113,90";EUR;0,25;Bitcoin Laden;N26 Konto;T-101',
          '15.10.2026 12:00;Verkauf;-0,8;"79,10";EUR;0,20;Erika Muster;Bargeld;T-102',
          '20.10.2026 08:00;Auszahlung;-1,5;;EUR;;;;T-103',
          '31.10.2026 23:59;Zinsen;0,01;;EUR;;;;T-104',
          '01.11.2026 10:00;Sparplan;1;"96,00";EUR;0,30;Bitcoin Laden;N26 Konto;T-105',
        ].join('\n'),
      ),
    });
    const dialog = page.getByRole('dialog', { name: 'Import CSV' });
    await expect(dialog.getByRole('combobox', { name: 'Field for column Vorgang' })).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Type for Sparplan' }).selectOption('buy');
    await shot(page, `${theme}-34-trades-import-mapping`);
    await dialog.getByRole('table').last().scrollIntoViewIfNeeded();
    await shot(page, `${theme}-35-trades-import-preview`);
    await page.keyboard.press('Escape');
    // The ledger sits below the totals, charts and venue accounts: scroll to it, then it fits
    // the page: its last column is in view at this width, without a horizontal scroll.
    const ledger = trades.locator('.trade-table-scroll').first();
    await trades
      .getByRole('heading', { name: 'Trades', exact: true })
      .evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
    await expect(trades.getByRole('columnheader', { name: 'Reference' })).toBeInViewport();
    await shot(page, `${theme}-36-trades-ledger`);
    expect(
      await ledger.evaluate((wrap) => wrap.scrollWidth - wrap.clientWidth),
    ).toBeLessThanOrEqual(0);

    expect(errors, errors.join('\n')).toEqual([]);
    expect([...requests], 'requests outside 127.0.0.1').toEqual([]);
  });
}
