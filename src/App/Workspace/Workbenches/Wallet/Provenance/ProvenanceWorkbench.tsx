import { useTranslation } from '../../../../i18n';
import { useId, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { download } from '../../../../../Core/Browser/download';
import { allWalletScripthashes } from '../../../../../Core/Workspace/Provenance/inheritance';
import {
  isInflowReason,
  provenanceAttention,
} from '../../../../../Core/Workspace/Provenance/attention';
import { exportInheritedLabels } from '../../../../../Core/Workspace/Provenance/provenanceLabels';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { AnchoredPopover } from '../../../../Controls/AnchoredPopover';
import type { ProvenanceStatusGroup } from '../../../../Controls/Display/provenanceStatus';
import type { WorkspaceController } from '../../../useWorkspace';
import { useWorkspaceProvenance } from '../../../useWorkspaceProvenance';
import { usePossibleOwnWallets } from '../../../usePossibleOwnWallets';
import type { PossibleOwnWalletDeepSearchController } from '../../../usePossibleOwnWalletsDeepSearch';
import { PossibleOwnWalletList } from './PossibleOwnWallets';
import { CoinList, CombinedList, SourceList } from './ProvenanceLists';
import { ProvenanceOverview } from './ProvenanceOverview';
import { LiquidPegIns } from './LiquidPegIns';
import { BisqEscrowLinks } from './BisqEscrowLinks';
import { OutsidePayments, openFiatPaymentCount } from './OutsidePayments';
import {
  BridgedList,
  InflowWorklist,
  OutflowWorklist,
  type ProvenanceEditing,
} from './ProvenanceWorklists';
import { worklistProgress, type ProvenanceSection } from './provenanceView';
import './provenance-workbench.css';
import { hasBitcoinWallets } from '../../../../../Core/Workspace/Wallets/walletViews';

const SECTIONS: { id: ProvenanceSection; label: string; description: string }[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'How much of your coins is KYC, noKYC or mixed, and what is left to label.',
  },
  {
    id: 'inflows',
    label: 'Inflows to label',
    description: 'Incoming payments that still need a sender or a KYC or noKYC class.',
  },
  {
    id: 'outflows',
    label: 'Outflows to label',
    description: 'Payments you sent that still need a recipient.',
  },
  {
    id: 'payments',
    label: 'Outside payments',
    description:
      'Fiat you paid or received for bitcoin outside an exchange, matched with the bitcoin that arrived or left.',
  },
  {
    id: 'coins',
    label: 'Coins',
    description: 'Your current coins with the class and sources they carry from your labels.',
  },
  {
    id: 'combined',
    label: 'KYC + noKYC combined',
    description: 'Transactions that spent KYC and noKYC coins together, which links them on chain.',
  },
  {
    id: 'sources',
    label: 'Sources',
    description: 'Everyone who sent you coins, what you still hold from them and where it went.',
  },
  {
    id: 'accounts',
    label: 'Accounts and swaps',
    description:
      'Your exchange accounts and Lightning, Liquid or ecash wallets with what went in and out on chain, and the coins that came back from them or from a swap you linked.',
  },
  {
    id: 'possible',
    label: 'Possible own wallets',
    description:
      'Outside addresses that moved coins from one of your wallets to another, found in loaded transactions or by searching deeper. A suggestion is not proof of ownership.',
  },
];

export interface ProvenanceWorkbenchViewProps {
  workspace: Workspace;
  /** Derive provenance only while the view is shown. */
  shown: boolean;
  /** Accepts edits and handoffs (not locking, not previewing a tour). */
  active: boolean;
  busy: boolean;
  onChange: ProvenanceEditing['onChange'];
  onNotice: (message: string) => void;
  onOpenRecord: ProvenanceEditing['onOpenRecord'];
  onAddWallet: () => void;
  /** A section another workbench asked for; a new token shows it again. */
  sectionRequest?: { section: ProvenanceSection; token: number };
  /** The possible own wallets deep search of this session. */
  deepSearch?: PossibleOwnWalletDeepSearchController;
}

export function ProvenanceWorkbenchView({
  workspace,
  shown,
  active,
  busy,
  onChange,
  onNotice,
  onOpenRecord,
  onAddWallet,
  sectionRequest,
  deepSearch,
}: ProvenanceWorkbenchViewProps) {
  const t = useTranslation();
  const [section, setSection] = useState<ProvenanceSection>('overview');
  const [appliedRequest, setAppliedRequest] = useState(sectionRequest?.token);
  if (sectionRequest && sectionRequest.token !== appliedRequest) {
    setAppliedRequest(sectionRequest.token);
    setSection(sectionRequest.section);
  }
  const [coinFilter, setCoinFilter] = useState<{
    group?: ProvenanceStatusGroup;
    walletId?: string;
    /** Remounts the list so a new filter from the overview replaces the previous one. */
    key: number;
  }>({ key: 0 });
  const [newestFirst, setNewestFirst] = useState(false);
  const [exportAnchor, setExportAnchor] = useState<HTMLButtonElement>();
  const exportId = useId();
  const descriptionId = useId();
  if (exportAnchor && !active) setExportAnchor(undefined);
  const hasWallets = hasBitcoinWallets(workspace.wallets) || !!workspace.wallets.liquid?.length;
  const result = useWorkspaceProvenance(workspace, shown && hasWallets);
  const possible = usePossibleOwnWallets(workspace, shown && hasWallets);
  const definitions = workspace.wallets.definitions;
  const multisig = workspace.wallets.multisig;
  const addressSets = workspace.wallets.addressSets;
  const network = workspace.network;
  const walletScripthashes = useMemo(
    () => allWalletScripthashes({ network, wallets: { definitions, multisig, addressSets } }),
    [network, definitions, multisig, addressSets],
  );
  const progress = useMemo(() => (result ? worklistProgress(result) : undefined), [result]);
  if (!hasWallets)
    return (
      <div className="provenance-body">
        <p className="provenance-empty">
          {t('Add your wallets to see where their coins came from and where they went.')}
        </p>
        <button className="primary" disabled={!active} onClick={onAddWallet}>
          {t('Add wallet')}
        </button>
      </div>
    );
  if (!result || !progress || !possible) return null;
  const editing: ProvenanceEditing = {
    workspace,
    result,
    active,
    busy,
    onChange,
    onNotice,
    onOpenRecord,
    possible,
    confirmWithPath: deepSearch?.confirm,
  };
  const counts: Record<Exclude<ProvenanceSection, 'overview'>, number> = {
    inflows: result.worklists.inflows.length,
    outflows: result.worklists.outflows.length,
    payments: openFiatPaymentCount(workspace),
    accounts: result.bridges.size,
    possible: possible.clusters.length,
    coins: result.coins.length,
    combined: result.contaminationEvents.length + result.disclosureEvents.length,
    sources: result.sources.size,
  };
  const current = SECTIONS.find((entry) => entry.id === section)!;
  const order = (
    <button
      className="provenance-order"
      aria-pressed={newestFirst}
      onClick={() => setNewestFirst((current) => !current)}
    >
      {t(newestFirst ? 'Newest first' : 'Oldest first')}
    </button>
  );
  const exportLabels = () => {
    const exported = exportInheritedLabels(result);
    if (!exported.recordCount) {
      onNotice('No wallet outputs to export.');
      return;
    }
    download('inherited-labels.jsonl', exported.content, 'application/x-ndjson');
    onNotice(
      `Exported ${exported.recordCount.toLocaleString()} inherited output labels in an unencrypted file${
        exported.omitted
          ? `; ${exported.omitted.toLocaleString()} spent outputs left out at the 10,000-record limit`
          : ''
      }.`,
    );
  };
  return (
    <div className="provenance-body">
      <header className="provenance-header">
        <h1>{t('Provenance')}</h1>
        <button
          disabled={!active}
          aria-haspopup="dialog"
          aria-expanded={!!exportAnchor}
          onClick={(event) => setExportAnchor(event.currentTarget)}
        >
          <Download size={14} aria-hidden="true" /> {t('Export inherited labels')}
        </button>
        {exportAnchor && (
          <AnchoredPopover
            id={exportId}
            anchor={exportAnchor}
            title={t('Export inherited labels')}
            width={340}
            className="compact-controls"
            onClose={() => setExportAnchor(undefined)}
          >
            <div className="provenance-export">
              <p>
                {t(
                  'Saves the KYC or noKYC class and sources of your wallet coins as a label file (BIP329 JSONL) that Sparrow and other wallets can import.',
                )}
              </p>
              <p className="provenance-export-warning">
                {t(
                  'The file is not encrypted. Anyone who gets it can see where your coins came from.',
                )}
              </p>
              <div className="provenance-export-actions">
                <button onClick={() => setExportAnchor(undefined)}>{t('Cancel')}</button>
                <button
                  className="primary"
                  onClick={() => {
                    setExportAnchor(undefined);
                    exportLabels();
                  }}
                >
                  <Download size={14} aria-hidden="true" /> {t('Download file')}
                </button>
              </div>
            </div>
          </AnchoredPopover>
        )}
      </header>
      <nav className="provenance-tabs" aria-label={t('Provenance sections')}>
        {SECTIONS.map(({ id, label }) => (
          <button
            key={id}
            aria-pressed={section === id}
            aria-describedby={section === id ? descriptionId : undefined}
            className={section === id ? 'active' : ''}
            onClick={() => setSection(id)}
          >
            {t(label)}
            {id !== 'overview' && (
              <span className="wallet-count">{counts[id].toLocaleString()}</span>
            )}
          </button>
        ))}
      </nav>
      <p className="provenance-description small muted" id={descriptionId}>
        {t(current.description)}
      </p>
      {result.incomplete && (
        <p className="provenance-notice small">
          {t(
            [...result.bridges.values()].some((bridge) => bridge.bisqPurchase === 'unknown')
              ? 'Some Bisq payouts have no clear split. Check Accounts and swaps.'
              : 'Some funding transactions are not loaded, so some coins may have more sources than shown.',
          )}
        </p>
      )}
      {section === 'overview' ? (
        <ProvenanceOverview
          editing={editing}
          possible={possible}
          onOpenCoins={(filter) => {
            setCoinFilter((previous) => ({ ...filter, key: previous.key + 1 }));
            setSection('coins');
          }}
          onOpenSection={setSection}
          onStartInFlow={(target) => {
            // The oldest transaction of that list that still needs information, in Flow.
            const attention = provenanceAttention(result);
            const txid = attention.questions.find(
              (id) =>
                isInflowReason(attention.byTransaction.get(id)![0]!.reason) ===
                (target === 'inflows'),
            );
            if (txid) onOpenRecord([`tx:${txid}`], 'show');
          }}
        />
      ) : section === 'inflows' ? (
        <>
          <LiquidPegIns editing={editing} />
          <BisqEscrowLinks editing={editing} />
          <InflowWorklist
            editing={editing}
            progress={progress.inflows}
            newestFirst={newestFirst}
            toolbar={order}
          />
        </>
      ) : section === 'outflows' ? (
        <OutflowWorklist
          editing={editing}
          progress={progress.outflows}
          newestFirst={newestFirst}
          walletScripthashes={walletScripthashes}
          toolbar={order}
        />
      ) : section === 'payments' ? (
        <OutsidePayments editing={editing} />
      ) : section === 'accounts' ? (
        <BridgedList editing={editing} newestFirst={newestFirst} toolbar={order} />
      ) : section === 'possible' ? (
        <PossibleOwnWalletList editing={editing} possible={possible} deepSearch={deepSearch} />
      ) : section === 'coins' ? (
        <CoinList
          key={coinFilter.key}
          viewing={editing}
          initialGroup={coinFilter.group}
          initialWalletId={coinFilter.walletId}
        />
      ) : section === 'combined' ? (
        <CombinedList viewing={editing} />
      ) : (
        <SourceList viewing={editing} />
      )}
    </div>
  );
}

/** Binds the workspace controller to the view Workspace mounts. */
export function ProvenanceWorkbench({ workspace }: { workspace: WorkspaceController }) {
  const t = useTranslation();
  const {
    activeWorkspace,
    shownWorkbench,
    workbench,
    lockingWorkspace,
    tour,
    edit,
    setNotice,
    dialogs,
    operation,
    viewOwner,
  } = workspace;
  const { sectionRef, actions } = workspace.provenance;
  if (!activeWorkspace) return null;
  return (
    <section
      className="workbench-page provenance-workbench"
      hidden={shownWorkbench !== 'provenance'}
      ref={sectionRef}
      id="provenance-workspace"
      tabIndex={-1}
      aria-label={t('Provenance workspace')}
    >
      <ProvenanceWorkbenchView
        key={activeWorkspace.id}
        workspace={activeWorkspace}
        shown={shownWorkbench === 'provenance'}
        active={
          viewOwner === activeWorkspace.id &&
          workbench === 'provenance' &&
          !lockingWorkspace &&
          !tour.step
        }
        busy={!!operation.status}
        onChange={(update, group) => edit(update, true, group)}
        onNotice={setNotice}
        onOpenRecord={(ids, presentation) => actions.openRecord(ids, presentation)}
        onAddWallet={() => dialogs.openAddWallet()}
        sectionRequest={workspace.provenance.sectionRequest}
        deepSearch={workspace.provenance.deepSearch}
      />
    </section>
  );
}
