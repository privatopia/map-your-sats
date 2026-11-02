// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';
import { useWorkspaces } from './useWorkspaces';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function fixture() {
  const save = vi.fn(async () => []);
  const store = new WorkspaceStore({
    initialError: '',
    list: () => [],
    assertCurrent: () => {},
    save,
    load: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  });
  const workspace = createWorkspace('Public autosave fixture', 'mainnet');
  store.open(workspace, 'public fixture password');
  const listener = vi.fn();
  store.subscribe(listener);
  renderHook(() => useWorkspaces(store));
  const session = () => store.getUnlocked(workspace.id)!;
  const edit = (n: number) =>
    act(() => session().edit((current) => ({ ...current, description: `Edit ${n}` }), false));
  return { store, save, session, edit, listener };
}

it('saves at most every 8 seconds while a scan edits continuously, then once at the end', async () => {
  vi.useFakeTimers();
  const f = fixture();
  act(() => f.session().throttleAutosave(true));
  for (let second = 0; second < 30; second++) {
    f.edit(second);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  }
  // A stream of edits a second apart would postpone a quiet-period save forever.
  expect(f.save.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(f.save.mock.calls.length).toBeLessThanOrEqual(5);
  const during = f.save.mock.calls.length;
  f.edit(99);
  await act(async () => {
    f.session().throttleAutosave(false);
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(f.save).toHaveBeenCalledTimes(during + 1);
  expect(f.session().revision).toBe(f.session().savedRevision);
});

it('keeps the quiet-period save for ordinary edits and ignores patches that change nothing', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.edit(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  f.edit(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(899);
  });
  expect(f.save).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(f.save).toHaveBeenCalledTimes(1);
  const notifications = f.listener.mock.calls.length;
  // Saving an unchanged workspace again notifies no subscriber.
  await act(async () => {
    await f.session().persist();
  });
  expect(f.listener).toHaveBeenCalledTimes(notifications);
});

it('saves pending edits when the page is left during a scan', async () => {
  vi.useFakeTimers();
  const f = fixture();
  act(() => f.session().throttleAutosave(true));
  f.edit(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const before = f.save.mock.calls.length;
  f.edit(2);
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(f.save).toHaveBeenCalledTimes(before + 1);
});
