import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mockBackend } from '../fixtures/liquidBrowser';
import { expect, provenanceSection, test, workbench } from './qa';

const fixture = (name: string) =>
  readFileSync(path.join(process.cwd(), 'tests/fixtures', name), 'utf8');

test('a schema version 9 workspace without Liquid data opens unchanged', async ({ page, qa }) => {
  const backend = await mockBackend(page);
  const envelope: unknown = JSON.parse(fixture('workspace-v9.chaingraph'));
  const document = JSON.parse(fixture('workspace-v9.json')) as { id: string; name: string };
  await page.addInitScript(
    ({ id, name, envelope }) => {
      localStorage.setItem('chaingraph.tour.seen', '1');
      if (localStorage.getItem('chaingraph.encrypted-workspaces.v1') === null)
        localStorage.setItem(
          'chaingraph.encrypted-workspaces.v1',
          JSON.stringify([{ id, publicName: name, savedAt: '2026-06-01T00:00:00.000Z', envelope }]),
        );
    },
    { id: document.id, name: document.name, envelope },
  );
  await page.goto('/');
  await page.locator('.saved-row').filter({ hasText: document.name }).click();
  const unlock = page.getByRole('dialog', { name: 'Unlock workspace' });
  await unlock.getByLabel('Password', { exact: true }).fill('workspace-v9-fixture');
  await unlock.getByRole('button', { name: 'Unlock workspace', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Open workspaces' })).toContainText(
    document.name,
  );
  await qa.shot('opened');

  await workbench(page, 'wallet');
  await expect(page.getByText('Hot wallet').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Cold storage').filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator('section.liquid-wallets')).toHaveCount(0);
  await qa.shot('wallets');

  await workbench(page, 'graph');
  await expect(page.getByTestId('flow-view')).toBeVisible();
  await qa.shot('flow');

  await workbench(page, 'provenance');
  await provenanceSection(page, 'Accounts and swaps');
  await expect(page.getByRole('listitem', { name: 'Phoenix', exact: true })).toBeVisible();
  await qa.shot('provenance-accounts');

  await workbench(page, 'trades');
  await expect(page.locator('#trades-workspace').getByRole('table').first()).toBeVisible();
  await qa.shot('trades');
  // Nothing about Liquid is offered where there is no Liquid data.
  expect(backend.liquidCalls).toBe(0);
  expect(backend.unexpected, backend.unexpected.join('\n')).toEqual([]);
});
