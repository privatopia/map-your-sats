// @vitest-environment jsdom
import { address } from 'bitcoinjs-lib';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../../Core/Workspace/createWorkspace';
import {
  SelectionCheckbox,
  SelectionToolbar,
  type SelectionToolbarProps,
} from './SelectionToolbar';
import { setPrivacyMode } from '../../privacyMode';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
  vi.unstubAllGlobals();
});

function fixture(): SelectionToolbarProps {
  const ids = [`tx:${'a'.repeat(64)}`];
  return {
    workspace: createWorkspace('Selection fixture', 'mainnet'),
    selection: {
      mode: true,
      ids,
      count: ids.length,
      setMode: vi.fn(),
      has: (id) => ids.includes(id),
      toggle: vi.fn(),
      replace: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
    },
    visibleSelectedCount: 1,
    hiddenSelectedCount: 0,
    onApply: vi.fn(() => 1),
    undoToken: 0,
    onSetHidden: vi.fn(),
    onIsolate: vi.fn(),
    onUndo: vi.fn(),
  };
}

it('uses one editor for label, icon and tags without capture events', () => {
  render(<SelectionToolbar {...fixture()} />);
  for (const [button, dialog] of [
    ['Label', 'Label selected records'],
    ['Set an icon on 1 selected entities: None', 'Choose node icon'],
    ['Tags', 'Tag selected records'],
    ['Set an icon on 1 selected entities: None', 'Choose node icon'],
    ['Label', 'Label selected records'],
  ]) {
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: dialog })).toBeTruthy();
  }
});

it('closes icons on selection, workspace and active changes without reopening', () => {
  const props = fixture();
  const { rerender } = render(<SelectionToolbar {...props} />);
  const icon = () =>
    screen.getByRole('button', { name: 'Set an icon on 1 selected entities: None' });
  fireEvent.click(icon());
  const next = { ...props, selection: { ...props.selection, ids: [`tx:${'b'.repeat(64)}`] } };
  rerender(<SelectionToolbar {...next} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(icon());
  const otherWorkspace = createWorkspace('Other fixture', 'mainnet');
  rerender(<SelectionToolbar {...next} workspace={otherWorkspace} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(icon());
  rerender(<SelectionToolbar {...next} workspace={otherWorkspace} active={false} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(<SelectionToolbar {...next} workspace={otherWorkspace} />);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('applies one icon edit, returns focus and keeps the owned Undo boundary', () => {
  const props = fixture();
  const onApply = vi.fn(
    (
      _summary: string,
      _update: SelectionToolbarProps['onApply'] extends (
        summary: string,
        update: infer Update,
      ) => unknown
        ? Update
        : never,
    ) => 1,
  );
  const { rerender } = render(<SelectionToolbar {...props} onApply={onApply} />);
  const trigger = screen.getByRole('button', { name: 'Set an icon on 1 selected entities: None' });
  act(() => trigger.focus());
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Star' }));
  expect(onApply).toHaveBeenCalledOnce();
  expect(
    onApply.mock.calls[0][1](props.workspace).annotations.entities[props.selection.ids[0]].icon,
  ).toBe('★');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('button', { name: /Undo:/ })).toBeNull();
  rerender(<SelectionToolbar {...props} onApply={onApply} undoToken={1} />);
  expect(screen.getByRole('button', { name: 'Undo: Icon set on 1 records' })).toBeTruthy();
  rerender(<SelectionToolbar {...props} onApply={onApply} undoToken={2} />);
  expect(screen.queryByRole('button', { name: /Undo:/ })).toBeNull();
});

it('marks a mixed selection as mine in one update and shows that applying Mine again is unnecessary', () => {
  const props = fixture();
  const keys = Array.from({ length: 19 }, (_, i) =>
    address.toBech32(new Uint8Array(20).fill(i + 1), 0, 'bc'),
  );
  props.selection.ids = keys.map((a) => 'addr:' + a);
  props.selection.count = keys.length;
  props.workspace.annotations.ownWallets = [
    { id: keys[0], addresses: [keys[0]], status: 'confirmed' },
  ];
  props.onApply = vi.fn((_summary, update) => {
    props.workspace = update(props.workspace);
    return 1;
  });
  const view = render(<SelectionToolbar {...props} />);
  const mine = screen.getByRole('button', { name: 'Mine' });
  fireEvent.click(mine);
  view.rerender(<SelectionToolbar {...props} />);
  expect(mine.getAttribute('aria-pressed')).toBe('true');
  expect((mine as HTMLButtonElement).disabled).toBe(true);
  expect(props.workspace.annotations.ownWallets?.map((d) => d.addresses[0]).sort()).toEqual(
    [...keys].sort(),
  );
  fireEvent.click(mine);
  expect(props.onApply).toHaveBeenCalledTimes(1);
});

it('hides tag names, labels and identifiers in the batch toolbar while privacy mode is on', () => {
  const txid = 'c'.repeat(64);
  const props = { ...fixture(), undoToken: 1 };
  props.workspace.annotations.entities[`tx:${txid}`] = {
    label: 'Rent from Alice',
    note: '',
    icon: '',
    bookmarked: false,
  };
  props.workspace.annotations.tags = [
    {
      id: '60000000-0000-4000-8000-000000000001',
      name: 'Landlord payments',
      color: '#27c4a7',
      nodeIds: [],
    },
  ];
  const hidden = ['Landlord payments', 'Rent from Alice', txid, txid.slice(0, 8)];
  const renderToolbar = () =>
    render(
      <>
        <SelectionToolbar {...props} undoDescription="Label Rent from Alice" />
        <SelectionCheckbox id={`tx:${txid}`} label={txid} checked={false} onToggle={vi.fn()} />
      </>,
    );
  setPrivacyMode(true);
  const view = renderToolbar();
  fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
  expect(screen.getByRole('dialog', { name: 'Tag selected records' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Undo:/ })).toBeTruthy();
  expect(hidden.filter((value) => document.body.innerHTML.includes(value))).toEqual([]);

  view.unmount();
  setPrivacyMode(false);
  renderToolbar();
  fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tags' }));
  for (const value of hidden) expect(document.body.innerHTML).toContain(value);
});
