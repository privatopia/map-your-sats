// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// The language the host renders the explorer in. See i18n.ts.
import { createContext } from 'react';

export type TOptions = {
  defaultValue?: string;
  defaultValue_other?: string;
  count?: number;
} & Record<string, unknown>;

/** Returns the host's text for an English source string, or the source itself. */
export type GraphTranslator = (source: string) => string;

export interface GraphLanguage {
  translate: GraphTranslator;
  /** BCP 47 tag used for number and date formatting. */
  language: string;
}

export const ENGLISH: GraphLanguage = { translate: (source) => source, language: 'en' };
export const GraphLanguageContext = createContext<GraphLanguage>(ENGLISH);

export function interpolate(template: string, opts?: TOptions): string {
  if (!opts) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
    const value = opts[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function translateWith(translate: GraphTranslator, key: string, opts?: TOptions): string {
  const plural = typeof opts?.count === 'number' && opts.count !== 1;
  const template = (plural ? opts?.defaultValue_other : undefined) ?? opts?.defaultValue ?? key;
  return interpolate(translate(template), opts);
}
