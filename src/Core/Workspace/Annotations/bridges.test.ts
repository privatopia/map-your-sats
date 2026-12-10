import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { planEntityRemoval, removeWorkspaceEntity } from '../entityRemoval';
import { validateWorkspace } from '../workspace';
import {
  bridgeReferences,
  linkInflowToOutflows,
  unlinkInflow,
  validateBridges,
  type BridgeLink,
} from './bridges';

const txid = (char: string) => char.repeat(64);
const uuid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('bridge links', () => {
  it('links an inflow, joins links sharing an output and keeps separate swaps apart', () => {
    let workspace = createWorkspace('Links', 'mainnet');
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(1),
      inflowTransactionId: txid('a'),
      outflowOutputIds: [`out:${txid('b')}:0`],
      provider: 'boltz',
      note: 'Reverse swap',
    });
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(2),
      inflowTransactionId: txid('c'),
      outflowOutputIds: [`out:${txid('d')}:1`],
      provider: 'boltz',
    });
    expect(workspace.annotations.bridges).toHaveLength(2);
    // A second inflow from the first swap joins its link.
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(3),
      inflowTransactionId: txid('e'),
      outflowOutputIds: [`out:${txid('b')}:0`],
      provider: 'boltz',
    });
    expect(workspace.annotations.bridges).toEqual([
      {
        id: uuid(2),
        kind: 'link',
        outflowOutputIds: [`out:${txid('d')}:1`],
        inflowTransactionIds: [txid('c')],
        provider: 'boltz',
      },
      {
        id: uuid(1),
        kind: 'link',
        outflowOutputIds: [`out:${txid('b')}:0`],
        inflowTransactionIds: [txid('a'), txid('e')],
        provider: 'boltz',
        note: 'Reverse swap',
      },
    ]);
    workspace = unlinkInflow(workspace, txid('c'));
    workspace = unlinkInflow(workspace, txid('a'));
    workspace = unlinkInflow(workspace, txid('e'));
    expect('bridges' in workspace.annotations).toBe(false);
  });

  it('rejects overlapping, self-referencing and non-output links in a saved document', () => {
    const link = (overrides: object) =>
      ({
        id: uuid(1),
        kind: 'link',
        outflowOutputIds: [`out:${txid('b')}:0`],
        inflowTransactionIds: [txid('a')],
        provider: 'peg',
        ...overrides,
      }) as BridgeLink;
    expect(() =>
      validateBridges('mainnet', [
        link({}),
        link({ id: uuid(2), inflowTransactionIds: [txid('c')] }),
      ]),
    ).toThrow(/more than one/);
    expect(() => validateBridges('mainnet', [link({ inflowTransactionIds: [txid('b')] })])).toThrow(
      /itself/,
    );
    expect(() =>
      validateBridges('mainnet', [link({ outflowOutputIds: [`tx:${txid('b')}`] })]),
    ).toThrow();
    expect(() => validateBridges('mainnet', [link({ provider: 'bank' })])).toThrow();
    const workspace = createWorkspace('Saved links', 'mainnet');
    expect(
      validateWorkspace({ ...workspace, annotations: { entities: {}, bridges: [link({})] } }, false)
        .annotations.bridges,
    ).toHaveLength(1);
  });

  it('counts as an annotation of a removed transaction and goes with it', () => {
    let workspace = createWorkspace('Link removal', 'mainnet');
    const inflow = txid('a');
    workspace.chainData.transactions[inflow] = {
      txid: inflow,
      vin: [{ coinbase: '00' }],
      vout: [{ n: 0, value: 1, scriptPubKey: { hex: '0014' + '11'.repeat(20) } }],
    };
    workspace.view.graphNodeIds = [`tx:${inflow}`];
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(1),
      inflowTransactionId: inflow,
      outflowOutputIds: [`out:${txid('b')}:0`],
      provider: 'other',
    });
    expect(planEntityRemoval(workspace, `tx:${inflow}`)).toMatchObject({
      annotationCount: 1,
      requiresConfirmation: true,
    });
    expect('bridges' in removeWorkspaceEntity(workspace, `tx:${inflow}`).annotations).toBe(false);
  });

  it('links across Bitcoin and Liquid, keeping each side on its own chain', () => {
    const link = (overrides: Partial<BridgeLink>): BridgeLink => ({
      id: uuid(1),
      kind: 'link',
      outflowOutputIds: [`out:${txid('b')}:0`],
      inflowTransactionIds: [txid('a')],
      provider: 'peg',
      ...overrides,
    });
    // A Bitcoin link saves without chain fields, exactly as before version 10.
    expect(
      validateBridges('mainnet', [link({ outflowChain: 'bitcoin', inflowChain: 'bitcoin' })]),
    ).toEqual([link({})]);
    // A peg-in: a Bitcoin outflow and its Liquid inflow, even with the same txid.
    const pegIn = link({ inflowChain: 'liquid', inflowTransactionIds: [txid('b')] });
    expect(validateBridges('mainnet', [pegIn])).toEqual([pegIn]);
    expect(bridgeReferences(pegIn)).toEqual([`out:${txid('b')}:0`]);
    // The same txid on both chains is two different inflows.
    expect(
      validateBridges('mainnet', [
        link({ inflowChain: 'liquid' }),
        link({ id: uuid(2), outflowOutputIds: [`out:${txid('c')}:0`] }),
      ]),
    ).toHaveLength(2);
    expect(() =>
      validateBridges('mainnet', [
        link({ inflowChain: 'liquid' }),
        link({ id: uuid(2), inflowChain: 'liquid', outflowOutputIds: [`out:${txid('c')}:0`] }),
      ]),
    ).toThrow(/more than one/);
    expect(() =>
      validateBridges('mainnet', [
        link({ outflowChain: 'liquid', inflowChain: 'liquid', inflowTransactionIds: [txid('b')] }),
      ]),
    ).toThrow(/itself/);
    expect(() =>
      validateBridges('mainnet', [link({ inflowChain: 'ethereum' as 'liquid' })]),
    ).toThrow();
  });

  it('edits Liquid-side links without touching Bitcoin links of the same transaction', () => {
    let workspace = createWorkspace('Liquid links', 'mainnet');
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(1),
      inflowTransactionId: txid('a'),
      outflowOutputIds: [`out:${txid('b')}:0`],
      provider: 'peg',
      outflowChain: 'liquid',
    });
    workspace = linkInflowToOutflows(workspace, {
      id: uuid(2),
      inflowTransactionId: txid('a'),
      outflowOutputIds: [`out:${txid('c')}:0`],
      provider: 'sideswap',
      inflowChain: 'liquid',
    });
    expect(workspace.annotations.bridges).toEqual([
      expect.objectContaining({ id: uuid(1), outflowChain: 'liquid' }),
      expect.objectContaining({ id: uuid(2), inflowChain: 'liquid' }),
    ]);
    expect(workspace.annotations.bridges?.[0]).not.toHaveProperty('inflowChain');
    // A Bitcoin inflow cannot join a link whose inflows are on Liquid.
    expect(() =>
      linkInflowToOutflows(workspace, {
        id: uuid(3),
        inflowTransactionId: txid('d'),
        outflowOutputIds: [`out:${txid('c')}:0`],
        provider: 'sideswap',
      }),
    ).toThrow(/one chain/);
    workspace = unlinkInflow(workspace, txid('a'), 'liquid');
    expect(workspace.annotations.bridges).toEqual([expect.objectContaining({ id: uuid(1) })]);
    workspace = unlinkInflow(workspace, txid('a'));
    expect('bridges' in workspace.annotations).toBe(false);
  });
});
