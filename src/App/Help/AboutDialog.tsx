import { useState } from 'react';
import { BookOpen, ExternalLink, Info, Keyboard, RefreshCw, ShieldCheck } from 'lucide-react';
import { Modal } from '../Dialogs';
import type { BackendStatus } from '../../Core/ChainData/api';
import type { Network } from '../../Core/Bitcoin';
import { PROJECT_PAGE_URL, SELF_HOSTING_URL } from '../../buildMode';
import './product.css';

function GitHubMark() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function AboutDialog({
  initialTab = 'guide',
  onClose,
  onTour,
  status,
  statusError,
  networks,
  statuses = {},
  onReconnect,
  browserOnly = false,
}: {
  initialTab?: 'guide' | 'about' | 'connection';
  onClose: () => void;
  onTour?: () => void;
  status?: BackendStatus;
  statusError?: string;
  networks?: Network[];
  statuses?: Partial<Record<Network, BackendStatus>>;
  onReconnect: () => void;
  /** The hosted static build: no backend, nothing leaves the browser. */
  browserOnly?: boolean;
}) {
  const [tab, setTab] = useState<'guide' | 'about' | 'connection'>(initialTab);
  return (
    <Modal title="About Map Your Sats" onClose={onClose}>
      <nav className="help-tabs" aria-label="Help sections">
        <button aria-pressed={tab === 'guide'} onClick={() => setTab('guide')}>
          <BookOpen size={15} />
          Guide
        </button>
        <button aria-pressed={tab === 'connection'} onClick={() => setTab('connection')}>
          <ShieldCheck size={15} />
          Connection
        </button>
        <button aria-pressed={tab === 'about'} onClick={() => setTab('about')}>
          <Info size={15} />
          About
        </button>
      </nav>
      {tab === 'guide' ? (
        <div className="help-content">
          <h3>
            <Keyboard size={15} /> Keyboard and Flow controls
          </h3>
          <dl className="shortcut-list">
            <div>
              <dt>Quick lookup</dt>
              <dd>
                <kbd>Ctrl / ⌘ K</kbd>
              </dd>
            </div>
            <div>
              <dt>Flush automatic save</dt>
              <dd>
                <kbd>Ctrl / ⌘ S</kbd>
              </dd>
            </div>
            <div>
              <dt>Open the focused transaction</dt>
              <dd>
                <kbd>Enter</kbd> in Flow, arrows to move
              </dd>
            </div>
            <div>
              <dt>Close a dialog</dt>
              <dd>
                <kbd>Esc</kbd>
              </dd>
            </div>
            <div>
              <dt>Pan / zoom / fit</dt>
              <dd>
                Drag / scroll / <kbd>0</kbd>
              </dd>
            </div>
          </dl>
          <p className="small muted">
            The entity list offers the same actions without a pointer. Filters are saved in your
            encrypted workspace. Selection history and what Flow has expanded stay in this session.
          </p>
          <h3>Build an investigation</h3>
          <ol className="workflow-guide">
            <li>
              <strong>Start with an output or wallet.</strong> Paste a transaction, txid:vout or
              address.
            </li>
            <li>
              <strong>Follow one path at a time.</strong> Flow shows each transaction with its
              inputs on the left and outputs on the right. Expand an input or output to fetch the
              next transaction from your node; add it to the workspace when it matters.
            </li>
            <li>
              <strong>Narrow your view.</strong> Use Entities to filter labels, values, funding
              details and loaded spends. Flow starts from the selection, or from the listed
              transactions when nothing is selected. Clear filters keeps manual hiding.
            </li>
            <li>
              <strong>Review the evidence.</strong> Open Analysis and Scan Current selection or
              Loaded workspace. Every applicable tool runs together. Open affected outputs,
              addresses and supporting transactions individually from a finding. Findings explain
              assumptions and become stale when underlying data changes.
            </li>
            <li>
              <strong>Label what you know.</strong> Add notes, bookmarks and workspace tags for
              known sources and destinations. Export encrypted backups; your public workspace name
              remains visible while locked.
            </li>
          </ol>
          {onTour && (
            <button
              className="primary"
              onClick={() => {
                onClose();
                onTour();
              }}
            >
              Restart guided tour
            </button>
          )}
          <h3>Wallet matches and tags</h3>
          <p>
            Wallet highlights match loaded scripts to addresses derived from your imported wallets.
            A related transaction can include other participants. Manual tags group your
            observations independently from analysis findings. Use Tags to group imported labels or
            apply a counterparty to an address and its outputs.
          </p>
        </div>
      ) : tab === 'connection' && browserOnly ? (
        <div className="help-content">
          <h3>Browser-only mode</h3>
          <p>
            This site has no backend. Workspaces, derived addresses, labels, trades and imports stay
            encrypted in this browser and are never sent to Privatopia. Export an encrypted backup
            before clearing browser data.
          </p>
          <p>
            Chain data is not loaded here: lookups, wallet scans and price refreshes are off.
            Imported wallets still derive their addresses, and price files still import.
          </p>
          <p className="small muted">
            The site itself still sees your IP address when you load it. For more privacy use a VPN.
            For full privacy and live chain data from your own node, host Map Your Sats yourself.
          </p>
          <div className="about-links">
            <a href={SELF_HOSTING_URL} target="_blank" rel="noreferrer">
              Self-hosting guide
              <ExternalLink size={13} />
            </a>
            <a href={PROJECT_PAGE_URL} target="_blank" rel="noreferrer">
              Project page
              <ExternalLink size={13} />
            </a>
          </div>
        </div>
      ) : tab === 'connection' ? (
        <div className="help-content">
          <h3>
            {status?.connected && !statusError
              ? 'Your node is connected'
              : 'Your node is unavailable'}
          </h3>
          <dl className="details">
            <div>
              <dt>Network</dt>
              <dd>{status?.network ?? 'Unknown'}</dd>
            </div>
            <div>
              <dt>Reported height</dt>
              <dd>{status?.height?.toLocaleString() ?? 'Unavailable'}</dd>
            </div>
          </dl>
          {(statusError || status?.error) && (
            <p className="error-text">{statusError || status?.error}</p>
          )}
          {!!networks?.length && (
            <section aria-label="Configured backend networks" className="network-connections">
              <h3>Configured networks</h3>
              {networks.map((network) => (
                <div key={network} className="network-connection-row" data-network={network}>
                  <strong>{network}</strong>
                  <span>
                    {statuses[network]?.connected
                      ? `Connected · ${statuses[network]?.height?.toLocaleString() ?? 'height unavailable'}`
                      : statuses[network]
                        ? 'Unavailable'
                        : 'Checking connection…'}
                  </span>
                </div>
              ))}
            </section>
          )}
          <button onClick={onReconnect}>
            <RefreshCw size={15} />
            Check connection
          </button>
          <p>
            Each network has separate Bitcoin and Fulcrum connections. Every workspace stays on its
            own network. Check that network’s RPC credentials, upstream availability and TLS trust
            if it is unavailable.
          </p>
          <p className="small muted">
            Saved workspaces can be explored offline. Loaded transactions are snapshots;
            reconnecting does not automatically refresh every saved confirmation count.
          </p>
          <p className="small muted">
            Map Your Sats is designed for a trusted, single-user, self-hosted setup. The backend has
            no user login. Use localhost or HTTPS, and keep it on a trusted network.
          </p>
        </div>
      ) : (
        <div className="help-content">
          <div className="about-brand">
            <img src={`${import.meta.env.BASE_URL}brand/privatopia-mark.png`} alt="" />
            <span>
              <strong>Map Your Sats</strong>
              <small>by Privatopia</small>
            </span>
            <span className="eyebrow">VERSION {__APP_VERSION__}</span>
          </div>
          <p>
            A watch-only Bitcoin workbench for your own wallets: see where your coins came from,
            which ones carry KYC history, and how they moved. Built for mainnet and testnet4, with
            client-owned encrypted workspaces.
          </p>
          {browserOnly && (
            <p>
              <strong>This is the browser-only version.</strong> Everything you enter stays
              encrypted in this browser and no chain data is loaded. Host Map Your Sats yourself for
              live data from your own node.
            </p>
          )}
          <div className="about-links">
            {__SOURCE_URL__ ? (
              <>
                <a href={__SOURCE_URL__} target="_blank" rel="noreferrer">
                  <GitHubMark />
                  GitHub
                  <ExternalLink size={13} />
                </a>
                <a href={`${__SOURCE_URL__}/issues`} target="_blank" rel="noreferrer">
                  Report an issue
                  <ExternalLink size={13} />
                </a>
                <a href={`${__SOURCE_URL__}/releases`} target="_blank" rel="noreferrer">
                  Releases
                  <ExternalLink size={13} />
                </a>
              </>
            ) : (
              <p className="small muted">
                GitHub source and release links are not configured for this build yet.
              </p>
            )}
            <a href="https://privatopia.de" target="_blank" rel="noreferrer">
              privatopia.de
              <ExternalLink size={13} />
            </a>
            <a href="https://opensource.org/license/mit" target="_blank" rel="noreferrer">
              MIT license
              <ExternalLink size={13} />
            </a>
          </div>
          <p className="small">
            Based on{' '}
            <a href="https://github.com/remcoros/chaingraph" target="_blank" rel="noreferrer">
              chaingraph
            </a>{' '}
            by Remco Ros (MIT).
          </p>
          <h3>Research and acknowledgements</h3>
          <p className="small">
            Flow is adapted from the am-i-exposed transaction graph explorer. Bitcoin primitives use
            bitcoinjs, scure and noble libraries. Analysis references are recorded with their
            assumptions in the project research log.
          </p>
          <div className="about-links">
            <a href="https://github.com/bitcoin/bips" target="_blank" rel="noreferrer">
              Bitcoin Improvement Proposals
            </a>
            <a href="https://github.com/Copexit/am-i-exposed" target="_blank" rel="noreferrer">
              am-i-exposed
            </a>
          </div>
          <p className="small muted">
            No private keys, signing or spending. Heuristics do not establish ownership or identity.
            There is no telemetry or third-party analytics. External links open only when you choose
            them.
          </p>
        </div>
      )}
    </Modal>
  );
}
