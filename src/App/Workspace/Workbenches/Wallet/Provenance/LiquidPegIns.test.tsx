// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_IN_TXID,
  PEG_PAYMENT_OUTPUT,
} from '../../../../../../tests/fixtures/liquidPegSwapWorkspace';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import { suggestPegInLinks } from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { LiquidPegIns } from './LiquidPegIns';
import { paidSats } from './provenanceView';

afterEach(cleanup);

function renderPegIns(workspace: Workspace) {
  const updates: ((workspace: Workspace) => Workspace)[] = [];
  const notices: string[] = [];
  render(
    <LiquidPegIns
      editing={{
        workspace,
        result: computeProvenance(workspace),
        active: true,
        busy: false,
        onChange: (update) => updates.push(update),
        onNotice: (message) => notices.push(message),
        onOpenRecord: () => {},
      }}
    />,
  );
  return { updates, notices };
}

describe('Liquid peg-ins in Provenance', () => {
  it('links an exact peg-in on confirmation only, across chains, as one change', () => {
    const workspace = liquidPegSwapWorkspace();
    const { updates, notices } = renderPegIns(workspace);
    expect(screen.getByText('Exact')).toBeTruthy();
    expect(updates).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^Link peg-in/ }));
    expect(updates).toHaveLength(1);
    expect(notices).toHaveLength(1);
    const linked = updates[0](workspace);
    expect(linked.annotations.bridges).toEqual([
      expect.objectContaining({
        inflowTransactionIds: [PEG_IN_TXID],
        outflowOutputIds: [PEG_PAYMENT_OUTPUT],
        provider: 'peg',
        inflowChain: 'liquid',
      }),
    ]);
    // The peg-in now inherits provenance, so nothing is left to suggest; the original
    // workspace, the state Undo returns to, is untouched.
    expect(suggestPegInLinks(computeProvenance(linked))).toEqual([]);
    expect(workspace.annotations.bridges ?? []).toEqual([]);
  });

  it('shows nothing when no peg-in waits for a link', () => {
    const workspace = liquidPegSwapWorkspace();
    workspace.chainData.liquid = undefined;
    const { container } = render(
      <LiquidPegIns
        editing={{
          workspace,
          result: computeProvenance(workspace),
          active: true,
          busy: false,
          onChange: () => {},
          onNotice: () => {},
          onOpenRecord: () => {},
        }}
      />,
    );
    expect(container.textContent).toBe('');
  });
});

describe('payments with confidential outputs', () => {
  it('has no total when a Liquid output hides its amount, instead of counting it as zero', () => {
    expect(paidSats([{ valueSats: 1000 }, { valueSats: 0, payable: false }])).toBe(1000);
    expect(paidSats([{ valueSats: 1000 }, { valueSats: 0, valueUnknown: true }])).toBeUndefined();
  });
});
