import type { ReactNode } from 'react';
import { useTranslation } from '../../i18n';
import { PRIVATE_MASK, usePrivacyMode } from '../../privacyMode';

/** The mask privacy mode shows in place of a value; assistive technology hears "Hidden value". */
export function PrivateMask() {
  const t = useTranslation();
  return (
    <span className="privacy-mask">
      <span aria-hidden="true">{PRIVATE_MASK}</span>
      <span className="visually-hidden">{t('Hidden value')}</span>
    </span>
  );
}

/**
 * Shows identifying content (names, labels, notes, identifiers, amounts) unless privacy mode is on.
 * Content that contains no identifying values does not need this wrapper.
 */
export function Private({ children }: { children: ReactNode }) {
  return usePrivacyMode() ? <PrivateMask /> : <>{children}</>;
}
