// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { provenancePerformanceWorkspace } from '../../../../../../tests/fixtures/provenance-performance';
import { workspaceProvenance } from '../../../useWorkspaceProvenance';
import { workspacePossibleOwnWallets } from '../../../usePossibleOwnWallets';
import { ProvenanceWorkbenchView } from './ProvenanceWorkbench';

afterEach(cleanup);

it('renders 30 wallets and 5,000 transactions in pages without recomputing for view changes', () => {
  const workspace = provenancePerformanceWorkspace(5000);
  const started = performance.now();
  const result = workspaceProvenance(workspace);
  const derived = performance.now();
  const possible = workspacePossibleOwnWallets(workspace);
  const detected = performance.now();
  render(
    createElement(ProvenanceWorkbenchView, {
      workspace,
      shown: true,
      active: true,
      busy: false,
      onChange: () => {},
      onNotice: () => {},
      onOpenRecord: () => {},
      onAddWallet: () => {},
    }),
  );
  const overview = performance.now();
  const tabs = within(screen.getByRole('navigation', { name: 'Provenance sections' }));
  fireEvent.click(tabs.getByRole('button', { name: /^Inflows to label/ }));
  const rendered = performance.now();
  expect(detected - derived).toBeLessThan(1000);
  expect(result.worklists.inflows.length).toBeGreaterThan(50);
  expect(screen.getAllByRole('listitem')).toHaveLength(50);
  expect(screen.getByRole('button', { name: /^Show more/ })).toBeDefined();
  const [coinsTab, sourcesTab] = [/^Coins/, /^Sources/].map((name) =>
    tabs.getByRole('button', { name }),
  );
  const switched = performance.now();
  fireEvent.click(coinsTab);
  const coins = performance.now();
  fireEvent.click(sourcesTab);
  const sources = performance.now();
  console.info(
    `Provenance view: derive ${(derived - started).toFixed(0)} ms, possible own wallets ${(detected - derived).toFixed(0)} ms, overview ${(overview - detected).toFixed(0)} ms, inflows ${(rendered - overview).toFixed(0)} ms, coins ${(coins - switched).toFixed(0)} ms, sources ${(sources - coins).toFixed(0)} ms (${result.worklists.inflows.length} inflows, ${result.worklists.outflows.length} outflows, ${result.coins.length} coins, ${result.sources.size} sources)`,
  );
  expect(screen.getAllByRole('listitem').length).toBeLessThanOrEqual(50);

  // Camera, selection and other view changes keep the derived result.
  const moved = { ...workspace, view: { ...workspace.view, selectionId: 'tx:'.padEnd(67, 'a') } };
  expect(workspaceProvenance(moved)).toBe(result);
  expect(workspacePossibleOwnWallets(moved)).toBe(possible);
});
