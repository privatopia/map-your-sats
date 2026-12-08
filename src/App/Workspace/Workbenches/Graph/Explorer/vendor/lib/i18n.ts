// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Local stand-in for react-i18next. Upstream passes English copy as `defaultValue` with every key.
// The host supplies a translator through GraphTranslationProvider; it receives that English copy
// (or the key when no default is given) and returns the text for its current language. Without
// a provider the English copy is rendered. `{{name}}` placeholders are interpolated afterwards.
// For a `count` other than 1, `defaultValue_other` is used when given.
import { ENGLISH, translateWith, type TOptions } from './graphLanguage';

export { interpolate, type GraphTranslator } from './graphLanguage';
export { GraphTranslationProvider } from './GraphTranslationProvider';
export { useTranslation } from './useTranslation';

/** English copy, for code outside a rendered explorer. */
export function t(key: string, opts?: TOptions): string {
  return translateWith(ENGLISH.translate, key, opts);
}
