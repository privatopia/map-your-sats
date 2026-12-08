// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { WorkspaceActivity, WorkspaceCounts, WorkspaceSaveStatus } from './WorkspaceStatus';

afterEach(() => {
  cleanup();
  setLocale('en');
});

it('follows the interface language in the status bar, including singular and plural counts', () => {
  const { container, rerender } = render(
    <footer>
      <WorkspaceCounts entities={0} transactions={1} />
      <WorkspaceSaveStatus failed={false} saving={false} saved={false} />
    </footer>,
  );
  expect(container.textContent).toContain('0 entities');
  expect(container.textContent).toContain('1 transaction');
  act(() => setLocale('de'));
  expect(container.textContent).toContain('0 Objekte');
  expect(container.textContent).toContain('1 Transaktion');
  expect(container.textContent).not.toContain('Transaktionen');
  expect(screen.getByText('Ungesicherte Änderungen')).toBeTruthy();
  rerender(
    <footer>
      <WorkspaceCounts entities={1} transactions={1234} />
      <WorkspaceSaveStatus failed={false} saving={false} saved />
    </footer>,
  );
  expect(container.textContent).toContain('1 Objekt');
  expect(container.textContent).toContain('1.234 Transaktionen');
  expect(container.textContent).not.toMatch(/entit|transaction|saved/i);
});

it('translates an active operation and wallet refresh progress with their values', () => {
  const { container, rerender } = render(<WorkspaceActivity message="Loading transaction…" />);
  expect(container.textContent).toBe('Loading transaction…');
  act(() => setLocale('de'));
  expect(container.textContent).not.toMatch(/loading|transaction/i);
  rerender(<WorkspaceActivity message="Savings: loading transactions 3/1234" />);
  expect(container.textContent).toContain('Savings');
  expect(container.textContent).toContain('3/1.234');
  expect(container.textContent).not.toMatch(/loading|transactions/i);
  rerender(<WorkspaceActivity message="Loading UTXO timestamps 2/5" />);
  expect(container.textContent).toContain('2/5');
  expect(container.textContent).not.toMatch(/loading|timestamps/i);
});
