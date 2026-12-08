// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import type { UnlockedWorkspace } from '../../Core/Workspace/Session/WorkspaceStore';
import { setPrivacyMode } from '../privacyMode';
import { WorkspaceHome } from './WorkspaceHome';

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
});

const open = { ...createWorkspace('Tax year investigation', 'mainnet') };
open.description = 'Exchange withdrawals from Kraken';
const NAMES = ['Tax year investigation', 'Exchange withdrawals from Kraken', 'Savings archive'];

function renderHome() {
  return render(
    <WorkspaceHome
      saved={[
        { id: open.id, publicName: 'Tax year investigation', savedAt: '2026-10-01T10:00:00Z' },
        {
          id: '50000000-0000-4000-8000-000000000002',
          publicName: 'Savings archive',
          savedAt: '2026-10-02T10:00:00Z',
        },
      ]}
      sessions={[{ data: open } as UnlockedWorkspace]}
      onCreate={vi.fn()}
      onOpenFile={vi.fn()}
      onActivate={vi.fn()}
      onUnlock={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
}

it('hides saved workspace names and descriptions in privacy mode and keeps their controls usable', () => {
  setPrivacyMode(true);
  renderHome();
  for (const name of NAMES) expect(document.body.innerHTML).not.toContain(name);
  expect(screen.getAllByText('Hidden value').length).toBeGreaterThanOrEqual(3);
  // Saving times stay visible, and each delete control still names a distinct workspace.
  expect(screen.getByRole('button', { name: 'Delete saved workspace 1' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Delete saved workspace 2' })).toBeTruthy();
});

it('shows saved workspace names when privacy mode is off', () => {
  renderHome();
  for (const name of NAMES) expect(document.body.innerHTML).toContain(name);
});
