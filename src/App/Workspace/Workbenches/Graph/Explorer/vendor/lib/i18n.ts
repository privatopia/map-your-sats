// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Local stand-in for react-i18next. Upstream passes English copy as `defaultValue` with every key,
// so the shim renders that copy and interpolates `{{name}}` placeholders. No catalogue is loaded.
// For a `count` other than 1, `defaultValue_other` is used when given.

type TOptions = { defaultValue?: string; defaultValue_other?: string; count?: number } & Record<
  string,
  unknown
>;

export function interpolate(template: string, opts?: TOptions): string {
  if (!opts) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
    const value = opts[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function t(key: string, opts?: TOptions): string {
  const plural = typeof opts?.count === 'number' && opts.count !== 1;
  const template = (plural ? opts?.defaultValue_other : undefined) ?? opts?.defaultValue ?? key;
  return interpolate(template, opts);
}

const i18n = { language: 'en' } as const;
const translation = { t, i18n } as const;

export function useTranslation() {
  return translation;
}
