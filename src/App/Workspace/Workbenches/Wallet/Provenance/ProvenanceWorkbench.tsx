import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { download } from '../../../../../Core/Browser/download';
import { allWalletScripthashes } from '../../../../../Core/Workspace/Provenance/inheritance';
import { exportInheritedLabels } from '../../../../../Core/Workspace/Provenance/provenanceLabels';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import type { WorkspaceController } from '../../../useWorkspace';
import { useWorkspaceProvenance } from '../../../useWorkspaceProvenance';
import { usePossibleOwnWallets } from '../../../usePossibleOwnWallets';
import { PossibleOwnWalletList } from './PossibleOwnWallets';
import { CoinList, MixingList, SourceList } from './ProvenanceLists';
import {
  BridgedList,
  InflowWorklist,
  OutflowWorklist,
  type ProvenanceEditing,
} from './ProvenanceWorklists';
import { worklistProgress } from './provenanceView';
import './provenance-workbench.css';

export type ProvenanceSection =
  'inflows' | 'outflows' | 'coins' | 'mixing' | 'sources' | 'bridged' | 'possible';
const SECTIONS: { id: ProvenanceSection; label: string }[] = [
  { id: 'inflows', label: 'Inflows to label' },
  { id: 'outflows', label: 'Outflows to label' },
  { id: 'coins', label: 'Coins' },
  { id: 'mixing', label: 'Mixing' },
  { id: 'sources', label: 'Sources' },
  { id: 'bridged', label: 'Bridged' },
  { id: 'possible', label: 'Possible own wallets' },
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
}: ProvenanceWorkbenchViewProps) {
  const [section, setSection] = useState<ProvenanceSection>('inflows');
  const [newestFirst, setNewestFirst] = useState(false);
  const hasWallets = workspace.wallets.definitions.length > 0;
  const result = useWorkspaceProvenance(workspace, shown && hasWallets);
  const possible = usePossibleOwnWallets(workspace, shown && hasWallets);
  const definitions = workspace.wallets.definitions;
  const network = workspace.network;
  const walletScripthashes = useMemo(
    () => allWalletScripthashes({ network, wallets: { definitions } }),
    [network, definitions],
  );
  const progress = useMemo(() => (result ? worklistProgress(result) : undefined), [result]);
  if (!hasWallets)
    return (
      <div className="provenance-body">
        <p className="provenance-empty">
          Add your wallets to see where their coins came from and where they went.
        </p>
        <button className="primary" disabled={!active} onClick={onAddWallet}>
          Add wallet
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
  };
  const counts: Record<ProvenanceSection, number> = {
    inflows: result.worklists.inflows.length,
    outflows: result.worklists.outflows.length,
    bridged: result.bridges.size,
    possible: possible.clusters.length,
    coins: result.coins.length,
    mixing: result.contaminationEvents.length + result.disclosureEvents.length,
    sources: result.sources.size,
  };
  const order = (
    <button
      className="provenance-order"
      aria-pressed={newestFirst}
      onClick={() => setNewestFirst((current) => !current)}
    >
      {newestFirst ? 'Newest first' : 'Oldest first'}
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
      `Exported ${exported.recordCount.toLocaleString()} inherited output labels as unencrypted JSONL${
        exported.omitted
          ? `; ${exported.omitted.toLocaleString()} spent outputs left out at the 10,000-record limit`
          : ''
      }.`,
    );
  };
  return (
    <div className="provenance-body">
      <header className="provenance-header">
        <h1>Provenance</h1>
        <span className="provenance-export">
          <span className="muted small">Unencrypted JSONL</span>
          <button disabled={!active} onClick={exportLabels}>
            <Download size={14} /> Export inherited labels (BIP329)
          </button>
        </span>
      </header>
      <nav className="provenance-tabs" aria-label="Provenance sections">
        {SECTIONS.map(({ id, label }) => (
          <button
            key={id}
            aria-pressed={section === id}
            className={section === id ? 'active' : ''}
            onClick={() => setSection(id)}
          >
            {label} <span className="wallet-count">{counts[id].toLocaleString()}</span>
          </button>
        ))}
      </nav>
      {result.incomplete && (
        <p className="provenance-notice small">
          Some funding transactions are not loaded, so some coins may have more sources than shown.
        </p>
      )}
      {section === 'inflows' ? (
        <InflowWorklist
          editing={editing}
          progress={progress.inflows}
          newestFirst={newestFirst}
          toolbar={order}
        />
      ) : section === 'outflows' ? (
        <OutflowWorklist
          editing={editing}
          progress={progress.outflows}
          newestFirst={newestFirst}
          walletScripthashes={walletScripthashes}
          toolbar={order}
        />
      ) : section === 'bridged' ? (
        <BridgedList editing={editing} newestFirst={newestFirst} toolbar={order} />
      ) : section === 'possible' ? (
        <PossibleOwnWalletList editing={editing} possible={possible} />
      ) : section === 'coins' ? (
        <CoinList viewing={editing} />
      ) : section === 'mixing' ? (
        <MixingList viewing={editing} />
      ) : (
        <SourceList viewing={editing} />
      )}
    </div>
  );
}

/** Binds the workspace controller to the view Workspace mounts. */
export function ProvenanceWorkbench({ workspace }: { workspace: WorkspaceController }) {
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
      aria-label="Provenance workspace"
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
      />
    </section>
  );
}
