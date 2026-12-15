// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import type { BlackBox } from '../../../../../Core/Workspace/Trades/blackBoxes';
import { setLocale } from '../../../../i18n';
import { LightningNotices } from './LightningLedger';
import type { ProvenanceEditing } from './provenanceView';

afterEach(() => {
  cleanup();
  setLocale('en');
});

const box = (nodeWalletChangeSats?: number) =>
  ({
    counterpartyId: '50000000-0000-4000-8000-000000000001',
    name: 'Node',
    movements: [],
    checks: [],
    ...(nodeWalletChangeSats ? { nodeWalletChangeSats } : {}),
  }) as unknown as BlackBox;
const editing = {
  workspace: createWorkspace('Node', 'mainnet'),
  active: true,
  busy: false,
} as unknown as ProvenanceEditing;
const notices = (sats?: number) =>
  render(
    createElement(LightningNotices, {
      box: box(sats),
      editing,
      suggestions: { transactions: [], transfers: [] },
    }),
  ).container.textContent ?? '';

describe('change of channel opens kept in a Lightning account', () => {
  it('names the amount and suggests adding the node wallet', () => {
    const text = notices(4_990_000);
    expect(text).toMatch(/0\.04\s990\s000/);
    expect(text).toMatch(
      /of channel-opening change stays in this account\. Add your node's on-chain wallet as a Bitcoin wallet to track this change separately\./,
    );
  });

  it('says it in German', () => {
    setLocale('de');
    expect(notices(4_990_000)).toMatch(
      /Wechselgeld aus Kanaleröffnungen bleibt in diesem Konto\. Füge die On-Chain-Wallet deines Nodes/,
    );
  });

  it('stays away without such change', () => {
    expect(notices()).toBe('');
  });
});
