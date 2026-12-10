// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { setLocale, t } from './i18n';

afterEach(() => setLocale('en'));

it('translates the Liquid and Lightning copy into German', () => {
  setLocale('de');
  expect(t('Add Liquid wallet')).toBe('Liquid-Wallet hinzufügen');
  expect(t('Import Lightning history')).toBe('Lightning-Verlauf importieren');
  setLocale('en');
  expect(t('Add Liquid wallet')).toBe('Add Liquid wallet');
});
