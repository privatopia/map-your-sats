// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import type { ReactNode } from 'react';
import { GraphLanguageContext, type GraphLanguage } from './graphLanguage';

/** Renders the explorer in the host's language. Pass a stable translator per language. */
export function GraphTranslationProvider({
  translate,
  language,
  children,
}: GraphLanguage & { children?: ReactNode }) {
  return (
    <GraphLanguageContext.Provider value={{ translate, language }}>
      {children}
    </GraphLanguageContext.Provider>
  );
}
