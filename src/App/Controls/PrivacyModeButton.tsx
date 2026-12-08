import { useEffect } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from '../i18n';
import { isPrivacyModeShortcut, togglePrivacyMode, usePrivacyMode } from '../privacyMode';

/** Top bar switch for privacy mode, also bound to Alt+Shift+P anywhere in the app. */
export function PrivacyModeButton() {
  const t = useTranslation();
  const on = usePrivacyMode();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPrivacyModeShortcut(event)) return;
      event.preventDefault();
      // Holding the keys toggles once, not back and forth with each repeat.
      if (event.repeat) return;
      togglePrivacyMode();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <button
      type="button"
      className={`icon-button privacy-mode-button${on ? ' active' : ''}`}
      aria-label={t('Privacy mode')}
      aria-pressed={on}
      aria-keyshortcuts="Alt+Shift+P"
      title={
        on
          ? t(
              'Privacy mode is on: addresses, transactions, amounts and names are hidden on screen. Exports and copied values are unchanged. Alt+Shift+P',
            )
          : t(
              'Privacy mode: hide addresses, transactions, amounts and names on screen for screenshots. Exports and copied values are unchanged. Alt+Shift+P',
            )
      }
      onClick={togglePrivacyMode}
    >
      {on ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
    </button>
  );
}
