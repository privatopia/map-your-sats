import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { LBTC_ASSET_ID } from '../../src/Core/Liquid/assets';
import { liquidPegSwapWorkspace, SWAP_TXID } from '../fixtures/liquidPegSwapWorkspace';
import {
  LWK_MAINNET_DESCRIPTOR,
  lwkWalletChain,
  mockBackend,
  withPublicTestKey,
} from '../fixtures/liquidBrowser';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import { expect, provenanceSection, fitFlow, test, workbench } from './qa';

const PASSWORD = 'liquid-browser-qa';

test('a Liquid wallet from a CT descriptor scans and shows its balances per asset', async ({
  page,
  qa,
}) => {
  const backend = await mockBackend(page, lwkWalletChain());
  const workspace = createWorkspace('Liquid add wallet', 'mainnet');
  workspace.demo = false;
  await openFixtureWorkspace(page, workspace, PASSWORD);
  await workbench(page, 'wallet');
  await qa.shot('empty-wallets');

  await page.getByRole('button', { name: 'Add a wallet', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a wallet' });
  await dialog.getByRole('tab', { name: 'Liquid' }).click();
  await expect(dialog.getByLabel('CT descriptor')).toBeVisible();
  await qa.shot('liquid-dialog');
  await dialog.getByLabel('Wallet name').fill('LWK test wallet');
  await dialog.getByLabel('CT descriptor').fill(LWK_MAINNET_DESCRIPTOR);
  await qa.shot('liquid-dialog-filled');
  await dialog.getByRole('button', { name: 'Add Liquid wallet' }).click();
  await expect(dialog).toHaveCount(0);

  const section = page.locator('section.liquid-wallets');
  await expect(section).toBeVisible();
  const table = section.locator('table.liquid-balance-table');
  await expect(table).toBeVisible({ timeout: 30000 });
  await expect(section.getByRole('status')).toHaveCount(0, { timeout: 30000 });
  for (const ticker of ['L-BTC', 'EURx', 'USDt'])
    await expect(table.getByRole('rowheader', { name: ticker, exact: true })).toBeVisible();
  await expect(table.getByRole('row', { name: /EURx/ })).toContainText('125.00');
  await expect(table.getByRole('row', { name: /USDt/ })).toContainText('40.00');
  // The 5000 sats the LWK vector pays the wallet
  await expect(table.getByRole('row', { name: /L-BTC/ })).toContainText('0.00005000');
  // The output no key opens is counted, never shown as zero.
  await expect(section).toContainText('1 output could not be unblinded');
  // With only a Liquid wallet, Wallet offers a Bitcoin wallet without the first-run review copy.
  await expect(page.getByRole('heading', { name: 'Wallet review' })).toHaveCount(0);
  await expect(page.locator('.wallet-empty.is-compact')).toContainText('Add a Bitcoin');
  await section.scrollIntoViewIfNeeded();
  await qa.shot('liquid-balances');

  // Holdings lists the Liquid balances and does not claim there is no wallet.
  await workbench(page, 'trades');
  const holdings = page.locator('aside.workspace-holdings');
  // Folded on a phone: open it here and fold it again, as it would stay open over Flow.
  const folded = (await holdings.locator('.holdings-content').getAttribute('hidden')) !== null;
  if (folded) await holdings.locator('button.holdings-toggle').click();
  const liquidHoldings = holdings.locator('section.holdings-liquid');
  await expect(liquidHoldings).toContainText('LWK test wallet');
  await expect(liquidHoldings.getByRole('row', { name: /EURx/ })).toContainText('125.00');
  await expect(holdings).not.toContainText('Add a watch-only wallet');
  await liquidHoldings.scrollIntoViewIfNeeded();
  await qa.shot('holdings-liquid');
  if (folded) await holdings.locator('button.holdings-toggle').click();

  await workbench(page, 'graph');
  const flow = await fitFlow(page);
  const lane = flow.locator('[data-testid="timeline-box-label"]', { hasText: 'LWK test wallet' });
  await expect(lane).toHaveCount(1);
  await qa.shot('flow-liquid-lane');
  await lane.press('Enter');
  const panel = page.getByTestId('flow-liquid-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Amount unknown');
  await expect(panel).toContainText('EURx');
  await qa.shot('flow-liquid-panel');
  expect(backend.unexpected, backend.unexpected.join('\n')).toEqual([]);
  expect(backend.liquidCalls).toBeGreaterThan(0);
});

const REVERSE_TXID = '6'.repeat(64);

/** The peg and swap fixture plus a swap of the EURx back into L-BTC (as in
 * LiquidSwapSales.test.tsx). */
function pegSwapWorkspace(): Workspace {
  const workspace = withPublicTestKey(liquidPegSwapWorkspace());
  workspace.demo = false;
  const liquid = workspace.chainData.liquid!;
  const own = liquid.transactions[SWAP_TXID].vout[0].scriptPubKey!;
  liquid.transactions[REVERSE_TXID] = {
    txid: REVERSE_TXID,
    vin: [
      { txid: SWAP_TXID, vout: 0 },
      { txid: '7'.repeat(64), vout: 1 },
    ],
    vout: [
      {
        n: 0,
        kind: 'unblinded',
        scriptPubKey: own,
        asset: LBTC_ASSET_ID.liquid,
        amount: 6_000_000,
      },
      { n: 1, kind: 'blinded', scriptPubKey: '0014' + 'ee'.repeat(20) },
      { n: 2, kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 30 },
    ],
    status: { kind: 'confirmed', blockHeight: 3_000_160, blocktime: 1_736_917_200 },
  };
  const scripthash = workspace.wallets.liquid![0].addresses.find(
    (address) => address.scriptPubKey === own,
  )!.scripthash;
  liquid.histories![scripthash].history.push({ tx_hash: REVERSE_TXID, height: 3_000_160 });
  return workspace;
}

test('Liquid lanes in Flow, a peg-in link in Provenance and swaps in Buys & sells', async ({
  page,
  qa,
}) => {
  const backend = await mockBackend(page);
  await openFixtureWorkspace(page, pegSwapWorkspace(), PASSWORD);

  // The Liquid wallet has its lane beside the Bitcoin transactions before any link, too.
  await workbench(page, 'graph');
  let flow = await fitFlow(page);
  const lane = flow.locator('[data-testid="timeline-box-label"]', { hasText: 'Liquid savings' });
  await expect(lane).toHaveCount(1);
  await qa.shot('flow-before-link');

  await workbench(page, 'provenance');
  await provenanceSection(page, 'Inflows to label');
  const pegins = page.locator('section.provenance-pegins');
  await expect(pegins).toBeVisible();
  await expect(pegins).toContainText('Peg-ins to link (1)');
  await pegins.scrollIntoViewIfNeeded();
  await qa.shot('provenance-pegins');
  await pegins.getByRole('button', { name: /^Link peg-in/ }).click();
  await expect(pegins).toHaveCount(0);
  await qa.shot('provenance-pegin-linked');
  await provenanceSection(page, 'Accounts and swaps');
  await qa.shot('provenance-accounts-swaps');

  await workbench(page, 'graph');
  flow = await fitFlow(page);
  await expect(lane).toHaveCount(1);
  await qa.shot('flow-liquid-lane');
  await lane.press('Enter');
  const panel = page.getByTestId('flow-liquid-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Show linked Bitcoin transaction/ })).toHaveCount(
    1,
  );
  // The swap back into L-BTC paid the EURx: an outgoing amount, signed once.
  await expect(panel).toContainText('−5,400.00 EURx');
  await expect(panel).not.toContainText('+−');
  await qa.shot('flow-liquid-panel');
  await page.getByRole('button', { name: 'Close Liquid wallet details' }).click();

  await workbench(page, 'trades');
  const sale = page.getByRole('button', { name: /^Record the swap of .* as a sale$/ });
  const purchase = page.getByRole('button', { name: /^Record the swap of .* as a purchase$/ });
  await expect(sale).toHaveCount(1);
  await expect(purchase).toHaveCount(1);
  await sale.scrollIntoViewIfNeeded();
  await qa.shot('trades-swap-suggestions');
  await sale.click();
  await purchase.click();
  await expect(sale).toHaveCount(0);
  await expect(purchase).toHaveCount(0);
  const ledger = page.locator('#trades-workspace');
  await expect(ledger.getByRole('table').first()).toBeVisible();
  // The swaps count at their market value in the totals and the price chart, as in the profit
  // or loss, and the page says so.
  for (const label of ['Gross spent', 'Average buy price', 'Average sell price']) {
    const kpi = page.locator('.trade-kpi').filter({ hasText: label });
    await expect(kpi.locator('dd strong')).toContainText('€');
  }
  await expect(page.getByTestId('trades-market-valued')).toContainText(
    '2 Liquid swaps without a recorded EUR amount',
  );
  await expect(page.getByText('Appears once trades have a fiat and a BTC amount.')).toHaveCount(0);
  await qa.shot('trades-swaps-recorded');
  expect(backend.unexpected, backend.unexpected.join('\n')).toEqual([]);
});
