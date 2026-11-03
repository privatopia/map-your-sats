// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspacePersistence } from '../../../../../Core/Workspace/Persistence';
import { WorkspaceStore } from '../../../../../Core/Workspace/Session/WorkspaceStore';
import { createChainDataAcquisition } from '../../../../../Core/Workspace/Session/chainDataAcquisition';
import type { WorkspaceCore } from '../../../workspaceCore';
import { usePossibleOwnWalletsDeepSearch } from '../../../usePossibleOwnWalletsDeepSearch';
import { DeepSearchPanel } from './PossibleOwnWalletsDeepSearch';
import { SELF_HOSTING_URL } from '../../../../../buildMode';
import { hiddenTransfer, workspaceWith } from '../../../../../../tests/fixtures/deep-search-chain';

// The hosted browser-only build: no backend, so no node to search.
vi.mock(import('../../../../../buildMode'), async (original) => ({
  ...(await original()),
  HOSTED_MODE: true,
  BUILD_MODE: { hosted: true, chainAccess: 'none' as const },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('is disabled in the hosted build, points to self-hosting and never queries anything', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const store = new WorkspaceStore(createWorkspacePersistence());
  const workspace = workspaceWith(hiddenTransfer().loaded);
  store.open(workspace, 'public fixture password');
  const acquisition = createChainDataAcquisition({
    activeWorkspace: workspace,
    getUnlocked: store.getUnlocked,
    fetchScope: store.getUnlocked(workspace.id)!.fetchScope,
  });
  const core = {
    workspaceId: workspace.id,
    workspaces: { getUnlocked: store.getUnlocked },
    activeWorkspaceRef: { current: workspace },
  } as unknown as Pick<WorkspaceCore, 'workspaceId' | 'workspaces' | 'activeWorkspaceRef'>;
  function Panel() {
    // canLoadChainData stays true here, so only the build mode disables the search.
    const search = usePossibleOwnWalletsDeepSearch({
      core,
      transactions: acquisition,
      canLoadChainData: true,
    });
    return <DeepSearchPanel search={search} active />;
  }
  render(<Panel />);
  const panel = screen.getByRole('region', { name: /search deeper/i });
  const start = within(panel).getByRole<HTMLButtonElement>('button', { name: 'Start' });
  expect(start.disabled).toBe(true);
  expect(within(panel).getByRole<HTMLAnchorElement>('link').href).toBe(SELF_HOSTING_URL);
  fireEvent.click(start);
  expect(fetch).not.toHaveBeenCalled();
  expect(store.getUnlocked(workspace.id)!.data.deepSearch).toBeUndefined();
});
