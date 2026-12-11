import type { Locator, Page } from '@playwright/test';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import { mockBackend } from '../fixtures/liquidBrowser';
import { PHOENIX_CSV, lightningWorkspace } from '../fixtures/lightningBrowser';
import { openFixtureWorkspace } from '../fixtures/open-workspace';
import {
  dialogCopy,
  expect,
  provenanceSection,
  rawKeys,
  setLanguage,
  test,
  untranslated,
  workbench,
  type Qa,
} from './qa';

/** English sentence words: copy with one of them that reads the same in German is untranslated. */
const ENGLISH =
  /\b(the|and|or|of|to|is|are|a|an|this|that|with|from|for|not|be|can|its|it|in|on|your|add|import|choose|file|wallet name|cancel)\b/i;

/** Open the dialog in English, then in German, and compare their copy. */
async function compare(
  page: Page,
  qa: Qa,
  name: string,
  open: () => Promise<Locator>,
  close: () => Promise<void>,
) {
  await setLanguage(page, 'en');
  const english = await dialogCopy(await open());
  await close();
  await setLanguage(page, 'de');
  const dialog = await open();
  const german = await dialogCopy(dialog);
  await qa.shot(`${name}-de`);
  const same = untranslated(english, german);
  qa.note(`${name}-copy`, { english, german, same, rawKeys: rawKeys(german) });
  expect.soft(rawKeys(german), 'raw translation keys').toEqual([]);
  expect
    .soft(
      same.filter((text) => ENGLISH.test(text)),
      'English copy in the German dialog',
    )
    .toEqual([]);
  await close();
  await setLanguage(page, 'en');
}

test('German Liquid add-wallet dialog', async ({ page, qa }) => {
  await mockBackend(page);
  const workspace = createWorkspace('German Liquid dialog', 'mainnet');
  workspace.demo = false;
  await openFixtureWorkspace(page, workspace, 'german-browser-qa');
  await workbench(page, 'wallet');
  await compare(
    page,
    qa,
    'liquid-add-wallet',
    async () => {
      await page.locator('.wallet-empty button.primary').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('tab').last().click();
      await expect(dialog.locator('textarea')).toBeVisible();
      // An invalid descriptor shows the error copy as well.
      await dialog.locator('textarea').fill('ct(slip77(00),elwpkh(xpub-invalid/<0;1>/*))');
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      return dialog;
    },
    async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  );
});

test('German Lightning import dialog', async ({ page, qa }) => {
  await mockBackend(page);
  await openFixtureWorkspace(page, lightningWorkspace(), 'german-browser-qa');
  await workbench(page, 'provenance');
  await provenanceSection(page, 'Accounts and swaps');
  await compare(
    page,
    qa,
    'lightning-import',
    async () => {
      const box = page.locator('li.black-box').filter({ hasText: 'Phoenix' });
      await box.locator('button[aria-haspopup="dialog"]').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByTestId('lightning-import-file').setInputFiles({
        name: 'phoenix-export.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PHOENIX_CSV),
      });
      await expect(dialog.locator('.lightning-import-figures')).toBeVisible();
      return dialog;
    },
    async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    },
  );
  // The black boxes themselves, with their movements and balance form open
  const card = page.locator('li.black-box').filter({ hasText: 'Phoenix' });
  const toggles = card.locator('.black-box-toggles > button.text-button');
  await compare(
    page,
    qa,
    'black-boxes',
    async () => {
      await toggles.nth(0).click();
      await expect(card.locator('form.black-box-form')).toBeVisible();
      return page.locator('section.black-boxes');
    },
    async () => {
      await toggles.nth(0).click();
      await expect(card.locator('form.black-box-form')).toHaveCount(0);
    },
  );
  await compare(
    page,
    qa,
    'black-box-balances',
    async () => {
      await toggles.nth(1).click();
      await expect(card.locator('form.black-box-form')).toBeVisible();
      return page.locator('section.black-boxes');
    },
    async () => {
      await toggles.nth(1).click();
      await expect(card.locator('form.black-box-form')).toHaveCount(0);
    },
  );
  await setLanguage(page, 'de');
  const section = page.locator('section.black-boxes');
  await expect(section.locator('h2')).toHaveText('Blackboxen');
  await expect(card).toContainText('Ein- und Auszahlungen');
  await qa.shot('black-boxes-de');
});
