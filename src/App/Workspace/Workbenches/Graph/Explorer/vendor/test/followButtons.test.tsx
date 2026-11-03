// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TransactionGraphExplorer } from '../index';
import { makeTx, makeVin, makeVout } from './tx-factory';
import type { GraphExpansionFetcher, GraphTx } from '../../explorerContract';

const id = (c: string) => c.repeat(64);
const PARENT = id('p');
const ROOT = id('a');
const CHILD = id('b');

const txs = new Map<string, GraphTx>(
  [
    makeTx({ txid: PARENT, vout: [makeVout({ value: 90_000 })] }),
    makeTx({
      txid: ROOT,
      vin: [makeVin({ txid: PARENT, vout: 0 })],
      vout: [makeVout({ value: 50_000 })],
    }),
    makeTx({ txid: CHILD, vin: [makeVin({ txid: ROOT, vout: 0 })] }),
  ].map((tx) => [tx.txid, tx]),
);

/** A fetcher without a node: only `local` transactions can be read. */
function offlineFetcher(local: string[], spender?: string): GraphExpansionFetcher {
  const known = new Set([ROOT, ...local]);
  return {
    online: false,
    hasLocal: (txid) => known.has(txid),
    localSpender: (txid, vout) => (txid === ROOT && vout === 0 ? spender : undefined),
    getTransaction: vi.fn(async (txid: string) => {
      if (!known.has(txid))
        throw new Error('Connect to a matching Bitcoin backend to load this transaction.');
      return txs.get(txid)!;
    }),
    getTxOutspends: vi.fn(async () => [
      spender ? { spent: true, txid: spender, vin: 0 } : { spent: false, unknown: true },
    ]),
  };
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1000,
    bottom: 700,
    width: 1000,
    height: 700,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const node = (txid: string) => document.querySelector<SVGGElement>(`g[data-txid="${txid}"]`);

it('disables following coins offline when the next transaction needs the node, and says why', async () => {
  const fetcher = offlineFetcher([]);
  render(<TransactionGraphExplorer fetcher={fetcher} network="mainnet" rootTxids={[ROOT]} />);
  await waitFor(() => expect(node(ROOT)).not.toBeNull());
  const buttons = screen.getAllByRole('button', { name: 'Needs a connection to your node' });
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.querySelector('title')?.textContent).toBe('Needs a connection to your node');
  }
  await act(async () => {
    fireEvent.click(buttons[0]!);
  });
  expect(fetcher.getTransaction).toHaveBeenCalledTimes(1); // the root only
});

it('follows coins offline to transactions known locally', async () => {
  const fetcher = offlineFetcher([PARENT, CHILD], CHILD);
  render(<TransactionGraphExplorer fetcher={fetcher} network="mainnet" rootTxids={[ROOT]} />);
  await waitFor(() => expect(node(ROOT)).not.toBeNull());
  expect(screen.queryByRole('button', { name: 'Needs a connection to your node' })).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Follow these coins back' }));
  });
  await waitFor(() => expect(node(PARENT)).not.toBeNull());
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name: 'Follow these coins' }).at(-1)!);
  });
  await waitFor(() => expect(node(CHILD)).not.toBeNull());
});

it('shows a failed follow beside the box it started from', async () => {
  const fetcher: GraphExpansionFetcher = {
    getTransaction: vi.fn(async (txid: string) => {
      if (txid === ROOT) return txs.get(ROOT)!;
      throw new Error('Live Bitcoin data is unavailable.');
    }),
    getTxOutspends: vi.fn(async () => []),
  };
  render(<TransactionGraphExplorer fetcher={fetcher} network="mainnet" rootTxids={[ROOT]} />);
  await waitFor(() => expect(node(ROOT)).not.toBeNull());
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Follow these coins back' }));
  });
  const notice = await waitFor(() => {
    const found = document.querySelector('[data-testid="node-notice"]');
    expect(found).not.toBeNull();
    return found!;
  });
  expect(notice.textContent).toBe('Could not load: no node connection');
  // Beside the box, on the side that was followed
  const box = node(ROOT)!.querySelector('rect')!;
  const x = Number(/translate\(([-\d.]+)/.exec(notice.getAttribute('transform')!)![1]);
  expect(x).toBeLessThan(Number(box.getAttribute('x')));
});
