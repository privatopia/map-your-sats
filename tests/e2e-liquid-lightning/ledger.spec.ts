import { buildTestWorkspace, TEST_WORKSPACE_PASSWORD } from '../fixtures/test-workspace';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import { expect, setLanguage, test, workbench } from './qa';

test('the trade ledger fits beside Holdings in English and German', async ({ page, qa }) => {
  // Offline like the e2e tour: the test workspace's /api requests fail by design.
  qa.ignoreConsole(/^console: Failed to load resource/);
  const { workspace } = buildTestWorkspace();
  await openFixtureWorkspace(page, workspace, TEST_WORKSPACE_PASSWORD);
  await workbench(page, 'trades');
  const ledger = page.locator('#trades-workspace .trade-ledger-scroll').first();
  const desktop = test.info().project.name === 'desktop';
  if (desktop)
    await expect(page.locator('aside.workspace-holdings')).toHaveAttribute('data-expanded', 'true');
  for (const language of ['en', 'de'] as const) {
    await setLanguage(page, language);
    await ledger.evaluate((wrap) => wrap.scrollIntoView({ block: 'start' }));
    const size = await ledger.evaluate((wrap) => ({
      scrollWidth: wrap.scrollWidth,
      clientWidth: wrap.clientWidth,
      columns: [...wrap.querySelectorAll('thead th')].map((th) => [
        th.textContent,
        Math.round(th.getBoundingClientRect().width),
      ]),
    }));
    qa.note(`ledger-${language}`, size);
    await qa.shot(`ledger-${language}`);
    // On a desktop the last column is in view without a sideways scroll; a phone scrolls the
    // ledger sideways with status and date kept in view.
    if (desktop) {
      expect(size.scrollWidth - size.clientWidth).toBeLessThanOrEqual(0);
      await expect(ledger.locator('thead th').last()).toBeInViewport();
    }
  }
  await setLanguage(page, 'en');
});
