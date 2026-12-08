import { useTranslation } from './i18n';
import { useState } from 'react';
import { ExternalLink, ShieldCheck, X } from 'lucide-react';
import { PROJECT_PAGE_URL, SELF_HOSTING_URL } from '../buildMode';

const STORAGE_KEY = 'map-your-sats.hosted-banner-dismissed';

/** Whether this browser dismissed the browser-only banner. Unreadable storage shows it again. */
function readHostedBannerDismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveHostedBannerDismissed() {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, '1');
  } catch {
    // Dismissal still applies to this page when storage is unavailable.
  }
}

/** Privacy note of the hosted browser-only build, shown until the visitor dismisses it. */
export function HostedBanner() {
  const t = useTranslation();
  const [dismissed, setDismissed] = useState(readHostedBannerDismissed);
  if (dismissed) return null;
  return (
    <aside
      className="hosted-banner"
      aria-label={t('Browser-only mode')}
      data-testid="hosted-banner"
    >
      <ShieldCheck size={16} aria-hidden="true" className="hosted-banner-icon" />
      <p>
        <strong>{t('Browser-only mode:')}</strong>{' '}
        {t(
          'everything you enter stays encrypted in this browser and is never sent to Privatopia. For more privacy use a VPN. For full privacy and live chain data, host Map Your Sats yourself.',
        )}
      </p>
      <span className="hosted-banner-links">
        <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
          {t('Self-hosting guide')} <ExternalLink size={12} aria-hidden="true" />
        </a>
        <a href={PROJECT_PAGE_URL} target="_blank" rel="noreferrer">
          {t('Project page')} <ExternalLink size={12} aria-hidden="true" />
        </a>
      </span>
      <button
        type="button"
        className="icon-button hosted-banner-close"
        aria-label={t('Dismiss browser-only notice')}
        title={t('Dismiss')}
        onClick={() => {
          saveHostedBannerDismissed();
          setDismissed(true);
        }}
      >
        <X size={15} />
      </button>
    </aside>
  );
}
