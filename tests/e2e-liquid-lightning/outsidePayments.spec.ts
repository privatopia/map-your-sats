import {
  collectMatchCandidates,
  type MatchCandidate,
} from '../../src/Core/Workspace/FiatPayments/matching';
import { computeProvenance } from '../../src/Core/Workspace/Provenance/provenance';
import type { PricePoint } from '../../src/Core/Workspace/Trades/prices/priceSeries';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import { buildTestWorkspace, TEST_WORKSPACE_PASSWORD } from '../fixtures/test-workspace';
import { expect, provenanceSection, setLanguage, test, workbench } from './qa';

/** A flat EUR 50,000 a day over the test workspace's story, as an imported price file would be. */
const PRICE_CENTS = 5_000_000;
function flatPrices(from: number, until: number): PricePoint[] {
  const points: PricePoint[] = [];
  const day = 86_400;
  for (let time = Math.floor(from / day) * day; time <= until; time += day)
    points.push([time, PRICE_CENTS]);
  return points;
}

test('an outside payment typed in is matched with its inflow and undone', async ({ page, qa }) => {
  // Offline like the e2e tour: the test workspace's /api requests fail by design.
  qa.ignoreConsole(/^console: Failed to load resource/);
  const { workspace } = buildTestWorkspace();
  const result = computeProvenance(workspace);
  // The last on-chain inflow without a trade or a sender: what a P2P purchase looks like.
  const inflow = collectMatchCandidates(workspace, result)
    .filter(
      (candidate): candidate is MatchCandidate & { ref: { kind: 'bitcoin'; txid: string } } =>
        candidate.direction === 'in' &&
        candidate.ref.kind === 'bitcoin' &&
        !candidate.counterpartyIds.length &&
        candidate.sats >= 10_000,
    )
    .at(-1);
  expect(inflow, 'the test workspace has an unlabelled inflow').toBeTruthy();
  const times = Object.values(workspace.chainData.transactions).flatMap((transaction) =>
    transaction.status?.kind === 'confirmed' && transaction.status.blocktime
      ? [transaction.status.blocktime]
      : [],
  );
  workspace.view = {
    ...workspace.view,
    prices: {
      version: 1,
      series: [
        {
          currency: 'EUR',
          source: 'date-price',
          fetchedAt: '2026-12-01T00:00:00.000Z',
          points: flatPrices(Math.min(...times) - 10 * 86_400, Math.max(...times) + 10 * 86_400),
        },
      ],
    },
  };
  // Paid 2 % over the market price on the day the bitcoin arrived.
  const amount = Math.round(((inflow!.sats * PRICE_CENTS) / 1e8) * 1.02) / 100;
  const day = new Date(inflow!.time).toISOString().slice(0, 10);

  await openFixtureWorkspace(page, workspace, TEST_WORKSPACE_PASSWORD);
  await workbench(page, 'provenance');
  await provenanceSection(page, 'Outside payments');
  await expect(page.getByText('No outside payments yet.', { exact: false })).toBeVisible();
  await qa.shot('outside-payments-empty');

  await page.getByTestId('outside-payments-add').click();
  const form = page.getByRole('dialog', { name: 'Add payment' });
  await form.getByLabel('Date').fill(day);
  await form.getByLabel('Amount').fill(amount.toFixed(2));
  await qa.shot('outside-payment-form');
  await form.getByRole('button', { name: 'Add payment' }).click();
  await expect(form).toHaveCount(0);

  const card = page.locator(`[data-candidate="btc:${inflow!.ref.txid}"]`);
  await expect(card).toBeVisible();
  await expect(card).toContainText('inside the Unknown platform band');
  await qa.shot('outside-payment-candidates');

  await card.getByRole('button', { name: 'This is it' }).click();
  await expect(page.getByText('It counts for tax as a purchase', { exact: false })).toBeVisible();
  await qa.shot('outside-payment-matched');

  await setLanguage(page, 'de');
  await expect(page.getByRole('button', { name: 'Abgleich aufheben' })).toBeVisible();
  await qa.shot('outside-payment-matched-de');
  await setLanguage(page, 'en');

  await page.getByRole('button', { name: 'Undo match' }).click();
  await expect(card).toBeVisible();
  await qa.shot('outside-payment-undone');
});
