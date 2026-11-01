import { resolveGraphHandoff } from '../../graphHandoffNavigation';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

import type { WorkbenchMode, WorkbenchSwitchOptions } from '../../../workbenchTypes';
import type { WorkspaceCore } from '../../../workspaceCore';
import type { GraphHandoff } from '../../workbenchHandoff';

interface ProvenanceActionRuntime {
  switchWorkbench: (next: WorkbenchMode, options?: WorkbenchSwitchOptions) => void;
}

interface Inputs {
  activeWorkspace: Workspace | undefined;
  workspaces: WorkspaceCore['workspaces'];
  handoff: GraphHandoff;
}

/** Provenance rows refer to loaded wallet transactions and outputs only, so a handoff admits
 * exactly the clicked records to Graph without fetching or expanding anything else. */
export function createProvenanceActions({ activeWorkspace, workspaces, handoff }: Inputs) {
  function openRecord(
    runtime: ProvenanceActionRuntime,
    ids: readonly string[],
    presentation: 'show' | 'inspect' = 'show',
  ) {
    const current = activeWorkspace && workspaces.getUnlocked(activeWorkspace.id)?.data;
    if (!current) return false;
    const resolved = resolveGraphHandoff(current, ids);
    if (!resolved) return false;
    workspaces.getUnlocked(current.id)?.edit(() => resolved.workspace, false);
    if (!handoff.showOnGraph(resolved.ids, { selectedId: resolved.selectedId })) return false;
    handoff.showRecordTab('inspect');
    handoff.showPanel(presentation === 'inspect' ? 'right' : 'graph');
    runtime.switchWorkbench('graph', {
      interaction: 'handoff',
      focus: presentation === 'inspect' ? 'inspector' : 'stage',
    });
    return true;
  }
  return { openRecord };
}
