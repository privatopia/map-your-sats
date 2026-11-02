// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createWorkspace } from '../../../../../../Core/Workspace/createWorkspace';
import { emptyAnnotation } from '../../../../../../Core/Workspace/Annotations/emptyAnnotation';
import type { Workspace } from '../../../../../../Core/Workspace/workspace';
import { useExplorerDataSources } from './useExplorerDataSources';

it('changes the style version when provenance recomputes, and only then', () => {
  const first = createWorkspace('Explorer styles', 'mainnet');
  const { result, rerender } = renderHook(
    ({ activeWorkspace }: { activeWorkspace: Workspace }) =>
      useExplorerDataSources({ activeWorkspace }),
    { initialProps: { activeWorkspace: first } },
  );
  const initial = result.current.styleProvider?.version;
  expect(initial).toBeTypeOf('number');

  // A view-only change keeps the provenance inputs, so the styles stay as they are
  rerender({
    activeWorkspace: {
      ...first,
      view: { ...first.view, showAddresses: !first.view.showAddresses },
    },
  });
  expect(result.current.styleProvider?.version).toBe(initial);

  // A label change recomputes provenance
  const labelled: Workspace = {
    ...first,
    annotations: {
      ...first.annotations,
      entities: { ...first.annotations.entities, [`tx:${'1'.repeat(64)}`]: emptyAnnotation },
    },
  };
  rerender({ activeWorkspace: labelled });
  expect(result.current.styleProvider?.version).not.toBe(initial);
});

it('keeps its provenance styles while Graph is hidden and derives once when shown again', () => {
  const first = createWorkspace('Explorer styles', 'mainnet');
  const { result, rerender } = renderHook(
    ({ activeWorkspace, shownWorkbench }: { activeWorkspace: Workspace; shownWorkbench: string }) =>
      useExplorerDataSources({ activeWorkspace, shownWorkbench }),
    { initialProps: { activeWorkspace: first, shownWorkbench: 'graph' } },
  );
  const initial = result.current.styleProvider;
  const labelled: Workspace = {
    ...first,
    annotations: {
      ...first.annotations,
      entities: { ...first.annotations.entities, [`tx:${'1'.repeat(64)}`]: emptyAnnotation },
    },
  };
  // Behind the Wallet workbench, an edit that provenance reads does not derive it again.
  rerender({ activeWorkspace: first, shownWorkbench: 'wallet' });
  rerender({ activeWorkspace: labelled, shownWorkbench: 'wallet' });
  expect(result.current.styleProvider).toBe(initial);
  rerender({ activeWorkspace: labelled, shownWorkbench: 'graph' });
  expect(result.current.styleProvider?.version).not.toBe(initial?.version);
});
