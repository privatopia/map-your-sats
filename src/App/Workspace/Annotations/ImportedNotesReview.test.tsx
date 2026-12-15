// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../Core/Workspace/createWorkspace';
import { emptyAnnotation } from '../../../Core/Workspace/Annotations/emptyAnnotation';
import { planImportedNotes } from '../../../Core/Workspace/Annotations/importedNotes';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { useImportedNotes, type ImportedNotesController } from './useImportedNotes';
import { ImportedNotesOffer, ImportedNotesReview } from './ImportedNotesReview';

afterEach(cleanup);

// Synthetic references only.
const txA = 'a'.repeat(64),
  txB = 'b'.repeat(64);

function withTrades(workspace: Workspace, notes: [string, string][]): Workspace {
  return {
    ...workspace,
    trades: {
      entries: notes.map(([txid, note], index) => ({ id: `trade-${index}`, txid, note })),
    },
  };
}

function fixture(initial: Workspace) {
  let current = initial;
  const edit = vi.fn((update: (workspace: Workspace) => Workspace) => {
    current = update(current);
  });
  const setNotice = vi.fn();
  const setError = vi.fn();
  const view = renderHook(() => useImportedNotes({ current, edit, setError, setNotice }));
  return {
    view,
    edit,
    setNotice,
    get current() {
      return current;
    },
    setCurrent(next: Workspace) {
      current = next;
      view.rerender();
    },
  };
}

it('offers descriptions that arrive with an import, not those already there on opening', () => {
  const base = withTrades(createWorkspace('Offer fixture', 'mainnet'), [[txA, 'Bought from Dave']]);
  const state = fixture(base);
  expect(state.view.result.current).toMatchObject({ pending: 1, offer: false, plan: undefined });
  state.setCurrent(
    withTrades(base, [
      [txA, 'Bought from Dave'],
      [txB, 'Sold to Grace'],
    ]),
  );
  expect(state.view.result.current).toMatchObject({ pending: 2, offer: true });
  act(() => state.view.result.current.dismissOffer());
  expect(state.view.result.current.offer).toBe(false);
});

it('does not offer again when the user clears a label', () => {
  const base = withTrades(createWorkspace('Clear fixture', 'mainnet'), [[txA, 'Bought from Dave']]);
  base.annotations.entities[`tx:${txA}`] = { ...emptyAnnotation, label: 'Bought from Dave' };
  const state = fixture(base);
  expect(state.view.result.current.pending).toBe(0);
  state.setCurrent({
    ...base,
    annotations: { ...base.annotations, entities: {} },
  });
  expect(state.view.result.current).toMatchObject({ pending: 1, offer: false });
});

it('writes nothing until the review is confirmed, then one edit', () => {
  const base = withTrades(createWorkspace('Apply fixture', 'mainnet'), [
    [txA, 'Bought from Dave'],
    [txB, 'Interest'],
  ]);
  const state = fixture(base);
  act(() => state.view.result.current.apply());
  expect(state.edit).not.toHaveBeenCalled();
  act(() => state.view.result.current.openReview());
  expect(state.view.result.current.plan?.transactionCount).toBe(1);
  act(() => state.view.result.current.apply());
  state.view.rerender();
  expect(state.edit).toHaveBeenCalledOnce();
  expect(state.current.annotations.entities[`tx:${txA}`].label).toBe('Bought from Dave');
  expect(state.current.annotations.entities[`tx:${txB}`]).toBeUndefined();
  expect(state.setNotice).toHaveBeenCalledWith(expect.stringContaining('Undo restores'));
  expect(state.view.result.current).toMatchObject({ pending: 0, plan: undefined });
});

function controller(workspace: Workspace, patch: Partial<ImportedNotesController> = {}) {
  return {
    pending: 1,
    offer: false,
    plan: planImportedNotes(workspace),
    openReview: vi.fn(),
    closeReview: vi.fn(),
    dismissOffer: vi.fn(),
    apply: vi.fn(),
    ...patch,
  } satisfies ImportedNotesController;
}

it('shows current and new values and takes them over with one click', () => {
  const workspace = withTrades(createWorkspace('Review fixture', 'mainnet'), [
    [txA, 'Bought from Dave'],
  ]);
  workspace.annotations.entities[`tx:${txA}`] = { ...emptyAnnotation, label: 'Mine' };
  const notes = controller(workspace);
  render(<ImportedNotesReview notes={notes} />);
  expect(screen.getByRole('dialog', { name: 'Imported descriptions' })).toBeTruthy();
  // The user label stays; the description goes to the empty note.
  expect(screen.queryByText('Mine')).toBeNull();
  expect(screen.getByText('Notes')).toBeTruthy();
  expect(screen.getByText('Empty')).toBeTruthy();
  expect(screen.getByText('Bought from Dave')).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'After taking over' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Take over 1 description' }));
  expect(notes.apply).toHaveBeenCalledOnce();
});

it('offers a review after an import and can be put off', () => {
  const workspace = createWorkspace('Offer banner fixture', 'mainnet');
  const notes = controller(workspace, { pending: 3, offer: true, plan: undefined });
  render(<ImportedNotesOffer notes={notes} />);
  expect(screen.getByText('Descriptions for 3 transactions can become labels.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
  expect(notes.openReview).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(notes.dismissOffer).toHaveBeenCalledOnce();
});
