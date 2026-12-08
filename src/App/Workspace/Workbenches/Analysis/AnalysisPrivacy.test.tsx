// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { short } from '../../../../Core/Formatting';
import { analysisTools } from '../../../../Core/Workspace/Analysis/analysis';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import { PUBLIC_ZPUB } from '../../../../../tests/fixtures/bitcoin';
import { setPrivacyMode } from '../../../privacyMode';
import { AnalysisWorkbenchView } from './AnalysisWorkbench';

const FUNDED = 'a'.repeat(64);
const PARENT = 'b'.repeat(64);
const AMOUNT = /\d[\d .]* (?:BTC|sats?)(?![/\w])/;

afterEach(() => {
  cleanup();
  setPrivacyMode(false);
  localStorage.clear();
});

function workspace() {
  const value = createWorkspace('Synthetic analysis fixture', 'mainnet');
  value.wallets.definitions = [
    {
      id: '30000000-0000-4000-8000-000000000001',
      name: 'Cold storage vault',
      key: PUBLIC_ZPUB,
      scriptType: 'p2wpkh',
      color: '#27c4a7',
      addresses: [],
    },
  ];
  value.chainData.transactions[FUNDED] = {
    txid: FUNDED,
    vin: [
      {
        txid: PARENT,
        vout: 0,
        prevout: { value: 0.0000514, scriptPubKey: { hex: '0014' + '11'.repeat(20) } },
      },
    ],
    vout: [{ n: 0, value: 0.00002, scriptPubKey: { hex: '0014' + '22'.repeat(20) } }],
    vsize: 110,
    status: { kind: 'confirmed', blockHeight: 812345, blocktime: 1_700_000_000 },
  };
  value.annotations.entities[`tx:${FUNDED}`] = {
    label: 'Rent from Alice',
    note: '',
    icon: '',
    bookmarked: false,
  };
  value.analysis.findings = analysisTools.find((tool) => tool.id === 'value-flow')!.run(value);
  return value;
}

const view = () =>
  render(
    <AnalysisWorkbenchView
      workspace={workspace()}
      active
      onFindings={() => {}}
      onRecovered={() => {}}
      onGraph={() => {}}
    />,
  );
const HIDDEN = [
  'Cold storage vault',
  'Rent from Alice',
  FUNDED,
  PARENT,
  short(FUNDED),
  short(PARENT),
  FUNDED.slice(0, 8),
  '812345',
];

it('hides finding amounts, identifiers, labels and wallet names in privacy mode', () => {
  setPrivacyMode(true);
  view();
  const html = document.body.innerHTML;
  expect(HIDDEN.filter((value) => html.includes(value))).toEqual([]);
  expect(html).not.toMatch(AMOUNT);
  expect(document.querySelector('[aria-label="Selected finding"]')).toBeTruthy();
  // Fee rates describe the transaction without revealing an amount.
  expect(html).toContain('sat/vB');
});

it('shows finding amounts, identifiers, labels and wallet names when privacy mode is off', () => {
  view();
  const html = document.body.innerHTML;
  for (const value of ['Cold storage vault', 'Rent from Alice', FUNDED, '812345'])
    expect(html).toContain(value);
  expect(html).toMatch(AMOUNT);
});
