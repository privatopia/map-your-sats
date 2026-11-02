import { expect, it } from 'vitest';
import { createWorkspace } from './createWorkspace';
import { planEntityRemoval, removeWorkspaceEntity } from './entityRemoval';
import { decideOwnWallet } from './Annotations/ownWallets';

it('removes entity data and its metadata without requiring a Graph projection', () => {
  const workspace = createWorkspace('Removal', 'mainnet');
  const removed = 'a'.repeat(64),
    kept = 'b'.repeat(64);
  workspace.chainData.transactions = {
    [removed]: {
      txid: removed,
      vin: [{ coinbase: '00' }],
      vout: [{ n: 0, value: 1, scriptPubKey: { hex: '51' } }],
    },
    [kept]: { txid: kept, vin: [{ coinbase: '00' }], vout: [] },
  };
  const note = { label: 'Keep', note: '', icon: '', bookmarked: false };
  workspace.annotations.entities = {
    [`tx:${removed}`]: { ...note, label: 'Remove' },
    [`tx:${kept}`]: note,
  };
  const before = JSON.stringify(workspace);
  expect(planEntityRemoval(workspace, `tx:${removed}`)).toMatchObject({
    removedTransactionIds: [removed],
    annotationCount: 1,
    requiresConfirmation: true,
  });
  expect(planEntityRemoval(workspace, `tx:${removed}`)).not.toHaveProperty('title');
  const next = removeWorkspaceEntity(workspace, `tx:${removed}`);
  expect(Object.keys(next.chainData.transactions)).toEqual([kept]);
  expect(next.annotations.entities).toEqual({ [`tx:${kept}`]: note });
  expect(next.chainData.transactions[kept]).toBe(workspace.chainData.transactions[kept]);
  expect(JSON.stringify(workspace)).toBe(before);
  expect(removeWorkspaceEntity(next, `tx:${removed}`)).toBe(next);
});

it('keeps automatic context that paid a confirmed unknown own wallet', () => {
  const address = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
  const parent = 'c'.repeat(64),
    child = 'd'.repeat(64);
  const workspace = createWorkspace('Removal', 'mainnet');
  workspace.chainData.transactions = {
    [parent]: {
      txid: parent,
      vin: [{ coinbase: '00' }],
      vout: [
        {
          n: 0,
          value: 1,
          scriptPubKey: { hex: '0014751e76e8199196d454941c45d1b3a323f1433bd6', address },
        },
      ],
    },
    [child]: { txid: child, vin: [{ txid: parent, vout: 0 }], vout: [] },
  };
  workspace.chainData.contextTransactionIds = [parent];
  expect(planEntityRemoval(workspace, `tx:${child}`)?.removedTransactionIds.sort()).toEqual([
    parent,
    child,
  ]);
  const decided = decideOwnWallet(workspace, { addresses: [address], status: 'confirmed' });
  expect(planEntityRemoval(decided, `tx:${child}`)?.removedTransactionIds).toEqual([child]);
  const next = removeWorkspaceEntity(decided, `tx:${child}`);
  expect(Object.keys(next.chainData.transactions)).toEqual([parent]);
  expect(next.annotations.ownWallets).toEqual(decided.annotations.ownWallets);
});
