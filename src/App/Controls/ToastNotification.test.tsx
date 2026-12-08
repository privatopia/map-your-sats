// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBatchTag } from '../../Core/Workspace/Annotations/batchMetadata';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';
import { createFeedback } from '../feedback';
import { setPrivacyMode } from '../privacyMode';
import type { useAppState } from '../useAppState';
import type { WorkspaceController } from '../Workspace/useWorkspace';
import { useWorkspaceHistory } from '../Workspace/useWorkspaceHistory';
import { WorkspaceToolbar } from '../Workspace/WorkspaceToolbar';
import { ToastNotification } from './ToastNotification';

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
});

const TAG = 'Alice Exchange';

/** A real session whose tag creations were undone, as after Undo on the batch Tag control. */
function undoneTagCreation(tags = [TAG]) {
  return undoneTagSession(tags)();
}

/** Reads the latest snapshot of the session in `undoneTagCreation`, which later edits replace. */
function undoneTagSession(tags: string[]) {
  const store = new WorkspaceStore({
    initialError: '',
    list: () => [],
    assertCurrent: () => {},
    save: vi.fn(async () => []),
    load: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  });
  const workspace = createWorkspace('Public fixture', 'mainnet');
  store.open(workspace, 'public fixture password');
  const session = () => store.getUnlocked(workspace.id)!;
  const hasTag = (name: string) =>
    session().data.annotations.tags?.some((tag) => tag.name === name) ?? false;
  for (const [index, name] of tags.entries()) {
    // An explicit step description can name the value, as a batch summary does.
    session().edit(
      (current) =>
        createBatchTag(current, { name, color: '#22aa66' }, [`tx:${String(index).repeat(64)}`]),
      true,
      undefined,
      `Created tag ${name} with 1 record.`,
    );
    expect(hasTag(name)).toBe(true);
  }
  tags.forEach(() => session().undo());
  for (const name of tags) expect(hasTag(name)).toBe(false);
  return session;
}

const tagNotice = (tag: string) =>
  createFeedback(`Created tag ${tag} with 1 record. Undo restores the previous values.`);

function Surfaces({
  active,
  tag = TAG,
  notice = tagNotice(tag),
}: {
  active: ReturnType<typeof undoneTagCreation>;
  tag?: string;
  notice?: ReturnType<typeof createFeedback>;
}) {
  const workspaces = { active, storageError: '' };
  const history = useWorkspaceHistory({
    workspaces: workspaces as Parameters<typeof useWorkspaceHistory>[0]['workspaces'],
  });
  const app = {
    activeWorkspace: active.data,
    workspaces,
    error: '',
    notice,
    setNotice: vi.fn(),
    setError: vi.fn(),
  } as unknown as ReturnType<typeof useAppState>;
  const controller = {
    shownWorkbench: 'graph',
    switchWorkbench: vi.fn(),
    tour: {},
    workbench: 'graph',
    activeWorkspace: active.data,
    canLoadChainData: false,
    operation: { status: undefined, cancel: vi.fn() },
    prefetchDepth: 0,
    setPrefetchDepth: vi.fn(),
    history,
    workspaces,
    exportWorkspace: vi.fn(),
    dialogs: {},
    annotations: {},
    setLockingWorkspace: vi.fn(),
    setError: vi.fn(),
    graph: {
      lookup: {
        inputRef: { current: null },
        resetToken: 0,
        error: '',
        setError: vi.fn(),
        resolveLoaded: () => undefined,
        submit: vi.fn(),
      },
    },
  } as unknown as WorkspaceController;
  return (
    <>
      <ToastNotification app={app} workspace={controller} />
      <WorkspaceToolbar workspace={controller} />
    </>
  );
}

it('keeps an undone tag name hidden in the toast and the Redo control', () => {
  render(<Surfaces active={undoneTagCreation()} />);
  const toast = screen.getByRole('status');
  const redo = screen.getByRole('button', { name: /^Redo/ });
  // The tag is gone from the workspace, yet the notice and the Redo step still name it.
  expect(toast.textContent).toContain(TAG);
  expect(redo.getAttribute('aria-label')).toContain(TAG);

  act(() => setPrivacyMode(true));
  expect(toast.textContent).toContain('Created tag');
  expect(toast.textContent).not.toContain(TAG);
  expect(redo.getAttribute('aria-label')).not.toContain(TAG);
  expect(redo.getAttribute('title')).not.toContain(TAG);
});

it('keeps a tag name hidden in the toast after a later step was undone as well', () => {
  const LATER = 'Bob Merchant';
  // After two undos the step that created the toast's tag is no longer the next Redo step.
  render(<Surfaces active={undoneTagCreation([TAG, LATER])} tag={LATER} />);
  const toast = screen.getByRole('status');
  expect(toast.textContent).toContain(LATER);

  act(() => setPrivacyMode(true));
  expect(toast.textContent).toContain('Created tag');
  expect(toast.textContent).not.toContain(LATER);
});

it('keeps an undone tag name hidden in the toast after a later edit clears Redo', () => {
  const session = undoneTagSession([TAG]);
  // The app keeps one notice object while the same toast is shown.
  const notice = tagNotice(TAG);
  const { rerender } = render(<Surfaces active={session()} notice={notice} />);
  expect(screen.getByRole('status').textContent).toContain(TAG);

  // An unrelated undoable edit clears Redo, so no state holds the tag any longer.
  session().edit(
    (current) => ({ ...current, view: { ...current.view, showAddresses: true } }),
    true,
    undefined,
    'Showed addresses.',
  );
  expect(session().redoHistory).toHaveLength(0);
  expect(session().history.some((entry) => entry.workspace.annotations.tags?.length)).toBe(false);
  rerender(<Surfaces active={session()} notice={notice} />);

  act(() => setPrivacyMode(true));
  const toast = screen.getByRole('status');
  expect(toast.textContent).toContain('Created tag');
  expect(toast.textContent).not.toContain(TAG);
});
