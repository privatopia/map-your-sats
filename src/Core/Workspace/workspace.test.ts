import { describe, expect, it } from 'vitest';
import {
  LIGHTNING_ACCOUNT_ID,
  LIQUID_TEST_BLINDING_KEY,
  liquidLightningWorkspace,
} from '../../../tests/fixtures/liquidLightningWorkspace';
import { validateWorkspace, type Workspace } from './workspace';

const change = (edit: (workspace: Workspace) => void) => {
  const workspace = liquidLightningWorkspace();
  edit(workspace);
  return () => validateWorkspace(workspace);
};

describe('version 10 document', () => {
  it('accepts Liquid wallets, Liquid chain data and Lightning ledgers', () => {
    const workspace = liquidLightningWorkspace();
    expect(validateWorkspace(structuredClone(workspace))).toEqual(workspace);
  });

  it('keeps Liquid data to the Liquid network paired with the workspace', () => {
    expect(
      change((workspace) => {
        workspace.chainData.liquid!.network = 'liquidtestnet';
      }),
    ).toThrow('different network');
    expect(
      change((workspace) => {
        workspace.network = 'testnet4';
        workspace.wallets.definitions = [];
        delete workspace.chainData.liquid;
      }),
    ).toThrow();
  });

  it('rejects Liquid wallet records that do not match their descriptor or scripts', () => {
    const wallet = (workspace: Workspace) => workspace.wallets.liquid![0];
    expect(
      change((workspace) => {
        wallet(workspace).descriptor = wallet(workspace).descriptor.replace(
          LIQUID_TEST_BLINDING_KEY,
          LIQUID_TEST_BLINDING_KEY.toUpperCase(),
        );
      }),
    ).toThrow('saved form');
    expect(
      change((workspace) => {
        wallet(workspace).descriptor = wallet(workspace).descriptor.replace('slip77(', 'slip78(');
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        wallet(workspace).scriptType = 'elsh-wpkh';
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        wallet(workspace).addresses[1].scripthash = 'f'.repeat(64);
      }),
    ).toThrow('script hash');
    expect(
      change((workspace) => {
        wallet(workspace).addresses[1].index = 0;
      }),
    ).toThrow('duplicate');
  });

  it('keeps one ID space for Bitcoin and Liquid wallets', () => {
    expect(
      change((workspace) => {
        workspace.wallets.liquid!.push({ ...workspace.wallets.liquid![0] });
      }),
    ).toThrow('duplicate wallet IDs');
  });

  it('requires each Lightning ledger to name an account of the workspace', () => {
    expect(
      change((workspace) => {
        workspace.counterparties!.definitions = [];
        delete workspace.annotations.entities[`party:${LIGHTNING_ACCOUNT_ID}`];
      }),
    ).toThrow('Lightning ledger');
  });

  it('records a Liquid swap trade once and never together with a Bitcoin transaction', () => {
    expect(
      change((workspace) => {
        workspace.trades!.entries[0].txid = 'a'.repeat(64);
      }),
    ).toThrow();
    expect(
      change((workspace) => {
        workspace.trades!.entries.push({
          ...workspace.trades!.entries[0],
          id: '70000000-0000-4000-8000-000000000009',
        });
      }),
    ).toThrow('at most one trade');
  });
});
