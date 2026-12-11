import { mkdirSync, writeFileSync } from 'node:fs';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export { expect };

export interface Qa {
  /** Full-page screenshot under artifacts/ll-qa/<project>/. */
  shot: (name: string) => Promise<void>;
  /** Write a JSON note beside the screenshots. */
  note: (name: string, value: unknown) => void;
  /** Console errors and uncaught exceptions so far. */
  errors: string[];
  /** Accept console errors matching `pattern` in this test (an offline workspace's failed
   * /api requests, as in the e2e tour). */
  ignoreConsole: (pattern: RegExp) => void;
}

const ROOT = 'artifacts/ll-qa';

/**
 * Every test fails on a console error, an uncaught exception or a request that leaves
 * 127.0.0.1, checked after its last step so the screenshots are taken either way.
 */
export const test = base.extend<{ qa: Qa }>({
  qa: [
    async ({ page }, use, testInfo) => {
      const errors: string[] = [];
      // Flow's timeline shows wallets and accounts as lanes; Compact has none.
      await page.addInitScript(() => localStorage.setItem('map-your-sats.flow-layout', 'timeline'));
      page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error')
          errors.push(`console: ${message.text()} (${message.location().url})`);
      });
      const outside = new Set<string>();
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1')
          outside.add(url.origin);
      });
      const dir = `${ROOT}/${testInfo.project.name}`;
      mkdirSync(dir, { recursive: true });
      const prefix = testInfo.titlePath
        .slice(-1)[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      let step = 0;
      const ignored: RegExp[] = [];
      await use({
        errors,
        ignoreConsole: (pattern) => ignored.push(pattern),
        shot: async (name) => {
          await page.waitForTimeout(350);
          await page.screenshot({
            path: `${dir}/${prefix}-${String(++step).padStart(2, '0')}-${name}.png`,
            fullPage: true,
          });
        },
        note: (name, value) =>
          writeFileSync(`${dir}/${prefix}-${name}.json`, JSON.stringify(value, null, 2)),
      });
      const kept = errors.filter((error) => !ignored.some((pattern) => pattern.test(error)));
      expect(kept, kept.join('\n')).toEqual([]);
      expect([...outside], 'requests outside 127.0.0.1').toEqual([]);
    },
    { auto: true },
  ],
});

/** Switch workbench without relying on its translated name. */
export async function workbench(
  page: Page,
  mode: 'graph' | 'trades' | 'wallet' | 'analysis' | 'provenance',
) {
  const nav = ['graph', 'trades', 'wallet'].indexOf(mode);
  if (nav >= 0) {
    await page.locator('.workbench-nav > button').nth(nav).click();
    return;
  }
  await page.locator('.workspace-menu > button.icon-button').click();
  await page.locator('#workspace-menu-actions select').selectOption(mode);
}

export async function setLanguage(page: Page, language: 'en' | 'de') {
  await page.locator('select.language-picker').selectOption(language);
  await expect(page.locator('html')).toHaveAttribute('lang', language);
}

/**
 * Visible copy of a dialog: text nodes and the labels, titles and placeholders a user meets.
 * Values the user typed and file contents are left out.
 */
export async function dialogCopy(dialog: Locator): Promise<string[]> {
  return dialog.evaluate((root) => {
    const found = new Set<string>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest('textarea, code, .mono, [hidden]')) continue;
      const text = node.textContent?.trim();
      if (text) found.add(text);
    }
    for (const element of root.querySelectorAll('[aria-label], [title], [placeholder]'))
      for (const name of ['aria-label', 'title', 'placeholder']) {
        const value = element.getAttribute(name)?.trim();
        if (value) found.add(value);
      }
    const own = root.getAttribute('aria-label');
    if (own) found.add(own);
    return [...found];
  });
}

/** Copy that reads the same in English and German, minus names that stay untranslated. */
export function untranslated(english: string[], german: string[], keep: RegExp[] = []) {
  const shown = new Set(german);
  return english.filter(
    (text) =>
      shown.has(text) && /[A-Za-z]{3,}/.test(text) && !keep.some((pattern) => pattern.test(text)),
  );
}

/** Raw translation keys or unfilled placeholders. */
export function rawKeys(copy: string[]) {
  return copy.filter(
    (text) => /^[a-z][a-zA-Z]*(\.[a-zA-Z]+){1,}$/.test(text) || /\{\{?\w+\}?\}/.test(text),
  );
}

/** Open a Provenance section by its (English) name: a button on wide screens, a tab otherwise. */
export async function provenanceSection(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: false }).first();
  const control = (await button.count())
    ? button
    : page.getByRole('tab', { name, exact: false }).first();
  await control.click();
}

/** Fold the legend away and fit Flow's timeline, so every lane is on screen. */
export async function fitFlow(page: Page) {
  const flow = page.getByTestId('flow-view');
  await expect(flow).toBeVisible();
  const legend = flow.locator('button[aria-expanded="true"]', { hasText: 'Legend' });
  if (await legend.count()) await legend.click();
  await flow.getByRole('button', { name: 'Fit', exact: true }).click();
  return flow;
}
