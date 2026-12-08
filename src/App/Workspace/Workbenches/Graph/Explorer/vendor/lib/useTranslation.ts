// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useContext, useMemo } from 'react';
import { GraphLanguageContext, translateWith, type TOptions } from './graphLanguage';

/** react-i18next's hook, translated by the host's GraphTranslationProvider. */
export function useTranslation() {
  const { translate, language } = useContext(GraphLanguageContext);
  return useMemo(
    () => ({
      t: (key: string, opts?: TOptions) => translateWith(translate, key, opts),
      i18n: { language },
    }),
    [translate, language],
  );
}
