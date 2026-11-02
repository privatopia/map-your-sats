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
