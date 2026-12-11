import { useEffect, useSyncExternalStore } from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { useTranslation } from '../i18n';
import { Modal } from '../Dialogs';
import { BUILD_MODE, SELF_HOSTING_URL, type BuildMode } from '../../buildMode';
import {
  DEFAULT_PUBLIC_CHAIN_PROVIDER,
  PUBLIC_CHAIN_CONSENT_TEXT,
} from '../../Core/ChainData/esplora/consent';
import type { UnlockedWorkspace } from '../../Core/Workspace/Session/WorkspaceStore';
import { chainConsentPrompts, offersPublicChainConsent } from './chainConsent';
import { connectPublicChain } from './useChainConsent';
import './chain-consent.css';

/**
 * Asks once per workspace whether it may load chain data from a public server. Shows the
 * approved text; closing the dialog in any other way than the Connect button stays offline.
 */
export function ChainConsentDialog({
  getSession,
  mode = BUILD_MODE,
}: {
  getSession: (id: string) => Pick<UnlockedWorkspace, 'data' | 'edit'> | undefined;
  mode?: BuildMode;
}) {
  const t = useTranslation();
  const prompt = useSyncExternalStore(chainConsentPrompts.subscribe, chainConsentPrompts.get);
  const session = prompt && getSession(prompt.workspaceId);
  const askable = !!session && offersPublicChainConsent(session.data, mode);
  useEffect(() => {
    // The workspace was locked, or it is the demo: nothing to ask, stay offline.
    if (prompt && !askable && chainConsentPrompts.get() === prompt)
      chainConsentPrompts.settle(false);
  }, [prompt, askable]);
  if (!prompt || !askable) return null;
  const provider = DEFAULT_PUBLIC_CHAIN_PROVIDER;
  const text = PUBLIC_CHAIN_CONSENT_TEXT[provider];
  const decline = () => chainConsentPrompts.settle(false);
  return (
    <Modal title={t(text.title)} onClose={decline} className="chain-consent-dialog">
      <p className="chain-consent-body" data-testid="chain-consent-text">
        {t(text.body)}
      </p>
      <p className="small">
        <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
          {t('Self-hosting guide')} <ExternalLink size={12} aria-hidden="true" />
        </a>
      </p>
      <div className="button-row">
        <button type="button" onClick={decline}>
          {t(text.decline)}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            const current = getSession(prompt.workspaceId);
            if (current && offersPublicChainConsent(current.data, mode)) {
              connectPublicChain(current, provider, mode);
              chainConsentPrompts.settle(true);
            } else chainConsentPrompts.settle(false);
          }}
        >
          <Globe size={15} aria-hidden="true" />
          {t(text.accept)}
        </button>
      </div>
    </Modal>
  );
}
