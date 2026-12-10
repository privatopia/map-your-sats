// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  liquidPegSwapWorkspace,
  PEG_IN_TXID,
  PEG_PAYMENT_OUTPUT,
  SWAP_TXID,
} from '../../../../../../tests/fixtures/liquidPegSwapWorkspace';
import { LBTC_ASSET_ID } from '../../../../../Core/Liquid/assets';
import { computeProvenance } from '../../../../../Core/Workspace/Provenance/provenance';
import { suggestPegInLinks } from '../../../../../Core/Workspace/Provenance/bridgeCandidates';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import { LiquidPegIns } from './LiquidPegIns';
import { LinkToOutflow } from './ProvenanceLinkPicker';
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

describe('linking an inflow to a confidential Liquid payment', () => {
  it('offers the payment with its amount hidden, not as zero', () => {
    const workspace = liquidPegSwapWorkspace();
    const liquid = workspace.chainData.liquid!;
    const swap = liquid.transactions[SWAP_TXID];
    const change = swap.vout[1];
    const payment = 'c'.repeat(64);
    // The wallet's L-BTC change goes to two confidential outputs it cannot see.
    liquid.transactions[payment] = {
      txid: payment,
      vin: [{ txid: SWAP_TXID, vout: 1 }],
      vout: [
        { n: 0, kind: 'blinded', scriptPubKey: '0014' + 'dd'.repeat(20) },
        { n: 1, kind: 'blinded', scriptPubKey: '0014' + 'de'.repeat(20) },
        { n: 2, kind: 'fee', asset: LBTC_ASSET_ID.liquid, amount: 40 },
      ],
      status: { kind: 'confirmed', blockHeight: 3_000_120, blocktime: 1_736_914_400 },
    };
    const own = workspace.wallets.liquid![0].addresses.find(
      (address) => address.scriptPubKey === change.scriptPubKey,
    )!;
    liquid.histories![own.scripthash].history.push({ tx_hash: payment, height: 3_000_120 });
    // Two hours later bitcoin arrives in the Bitcoin wallet.
    const inflow = 'd'.repeat(64);
    const target = workspace.wallets.definitions[0].addresses[0].address;
    workspace.chainData.transactions[inflow] = {
      txid: inflow,
      vin: [
        {
          txid: 'e'.repeat(64),
          vout: 0,
          prevout: { value: 0.4, scriptPubKey: { hex: '0014' + 'ef'.repeat(20) } },
        },
      ],
      vout: [
        {
          n: 0,
          value: 0.39,
          scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(target)) },
        },
      ],
      status: { kind: 'confirmed', blockHeight: 880_020, blocktime: 1_736_921_600 },
    };
    render(
      <LinkToOutflow
        editing={{
          workspace,
          result: computeProvenance(workspace),
          active: true,
          busy: false,
          onChange: () => {},
          onNotice: () => {},
          onOpenRecord: () => {},
        }}
        transactionId={inflow}
        label="inflow"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Link inflow to an outflow' }));
    const dialog = screen.getByRole('dialog', { name: 'Link to outflow' });
    const hidden = within(dialog)
      .getAllByRole('checkbox')
      .filter((box) => box.getAttribute('aria-label')?.includes('cccc'));
    expect(hidden).toHaveLength(2);
    for (const box of hidden) {
      const row = box.closest('label') as HTMLElement;
      expect(within(row).getByText('Amount hidden')).toBeTruthy();
    }
  });
});
