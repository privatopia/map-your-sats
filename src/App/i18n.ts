import { useSyncExternalStore } from 'react';
import { germanTranslations } from './germanTranslations';
import { workspaceTranslations } from './workspaceTranslations';
import { taxTranslations } from './taxTranslations';
import { liquidTranslations } from './liquidTranslations';
import { lightningImporterTranslations } from './lightningImporterTranslations';
import { lightningTranslations } from './lightningTranslations';
import { lightningRoundTripTranslations } from './lightningRoundTripTranslations';
import { publicChainTranslations } from './publicChainTranslations';
import { importedNotesTranslations } from './importedNotesTranslations';
import { bisqTranslations } from './bisqTranslations';
import { walletKindTranslations } from './walletKindTranslations';
import { outsidePaymentsTranslations } from './outsidePaymentsTranslations';

export type Locale = 'en' | 'de';
const storageKey = 'map-your-sats.language';
function readLocale(): Locale {
  try {
    return localStorage.getItem(storageKey) === 'de' ? 'de' : 'en';
  } catch {
    return 'en';
  }
}
let locale = readLocale();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getLocale = () => locale;
export const useLocale = () => useSyncExternalStore(subscribe, getLocale, () => 'en' as Locale);
export function setLocale(next: Locale) {
  locale = next;
  document.documentElement.lang = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    /* Storage may be disabled. */
  }
  for (const listener of listeners) listener();
}
/** Translate application copy before substituting counts, file names or other values. */
type Values = Record<string, string | number>;
function translate(language: Locale, source: string, values?: Values): string {
  const message =
    language === 'de'
      ? (germanTranslations[source] ??
        taxTranslations[source] ??
        workspaceTranslations[source] ??
        liquidTranslations[source] ??
        lightningTranslations[source] ??
        lightningRoundTripTranslations[source] ??
        lightningImporterTranslations[source] ??
        publicChainTranslations[source] ??
        importedNotesTranslations[source] ??
        bisqTranslations[source] ??
        walletKindTranslations[source] ??
        outsidePaymentsTranslations[source] ??
        source)
      : source;
  return values
    ? message.replace(/\{(\w+)\}/g, (key, name: string) => String(values[name] ?? key))
    : message;
}

const german = (source: string, values?: Values) => translate('de', source, values);
const english = (source: string, values?: Values) => translate('en', source, values);
export const t = (source: string, values?: Values) => translate(locale, source, values);
export const useTranslation = () => (useLocale() === 'de' ? german : english);
