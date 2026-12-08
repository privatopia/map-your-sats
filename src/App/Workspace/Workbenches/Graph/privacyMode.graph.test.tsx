// @vitest-environment jsdom
import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceController } from '../../useWorkspace';
import type { Transaction } from '../../../../Core/ChainData';
import { createWorkspace } from '../../../../Core/Workspace/createWorkspace';
import {
  outpointReference,
  transactionReference,
} from '../../../../Core/Workspace/entityReferences';
import { short } from '../../../../Core/Formatting';
import { setPrivacyMode } from '../../../privacyMode';
import { installDomStubs } from '../../../../../tests/domStubs';
import type { GraphTx } from './Explorer/explorerContract';
import GraphExplorerView from './Explorer/GraphExplorerView';
import { NodeInspector } from './InspectorPanel/Inspector';
import { AddressHistoryView } from './Address/AddressHistoryView';
import EntityBrowser from './EntitiesPanel/EntityBrowser';
import { buildGraph } from '../../GraphState/graphEvidence';

installDomStubs();

// Synthetic identifiers and amounts with digits that appear nowhere else in the markup.
const TXID = 'deadbeef' + '13579bdf'.repeat(6) + '02468ace';
const FUNDING = 'c0ffee00' + '2468ace0'.repeat(6) + '1357bdf9';
const ADDRESS = bitcoinAddress.toBech32(new Uint8Array(20).fill(7), 0, 'bc');
const SOURCE = bitcoinAddress.toBech32(new Uint8Array(20).fill(9), 0, 'bc');
const SATS = 777_777_777;
const HEIGHT = 864_213;
const LABEL = 'Rent to Quokka';
const NOTE = 'Secret note Wombat';

const identifiers = [TXID, FUNDING, ADDRESS, SOURCE];
/** Every shortened form the Graph uses: heads, tails and `short()`. */
const forms = identifiers.flatMap((id) => [
  id,
  short(id),
  id.startsWith('bc1') ? id.slice(4, 12) : id.slice(0, 6),
  id.slice(-4),
]);
const secrets = [...forms, '777', String(HEIGHT), '864,213', LABEL, NOTE];

/**
 * The rendered markup, text and attributes alike, without what is not shown as text: `data-*`
 * attributes (renderer and test hooks such as `data-txid`), `value` attributes (an option's
 * submitted value) and text field contents, which privacy mode blurs with CSS instead.
 */
const markup = () =>
  document.body.innerHTML
    .replace(/ data-[\w-]+="[^"]*"/g, '')
    .replace(/ value="[^"]*"/g, '')
    .replace(/(<textarea[^>]*>)[^<]*/g, '$1');

const graphTx: GraphTx = {
  txid: TXID,
  version: 2,
  locktime: 0,
  size: 222,
  weight: 561,
  fee: 4_321,
  feeKnown: true,
  vin: [
    {
      txid: FUNDING,
      vout: 1,
      prevout: {
        scriptpubkey: '',
        scriptpubkey_asm: '',
        scriptpubkey_type: 'v0_p2wpkh',
        scriptpubkey_address: SOURCE,
        value: SATS + 4_321,
      },
      scriptsig: '',
      scriptsig_asm: '',
      is_coinbase: false,
      sequence: 0xfffffffd,
    },
  ],
  vout: [
    {
      scriptpubkey: '',
      scriptpubkey_asm: '',
      scriptpubkey_type: 'v0_p2wpkh',
      scriptpubkey_address: ADDRESS,
      value: SATS,
    },
  ],
  status: { confirmed: true, block_height: HEIGHT, block_time: 1_700_000_000 },
};

const transaction: Transaction = {
  txid: TXID,
  vin: [
    {
      txid: FUNDING,
      vout: 1,
      prevout: { value: (SATS + 4_321) / 1e8, scriptPubKey: { address: SOURCE, hex: '' } },
    },
  ],
  vout: [{ n: 0, value: SATS / 1e8, scriptPubKey: { address: ADDRESS, hex: '' } }],
  status: { kind: 'confirmed', blockHeight: HEIGHT, confirmations: 3 },
} as unknown as Transaction;

vi.mock('./Explorer/adapter/useExplorerDataSources', () => ({
  useExplorerDataSources: () => ({
    fetcher: {
      getTransaction: async () => graphTx,
      getTxOutspends: async () => [{ spent: false }],
    },
    styleProvider: {
      version: 1,
      nodeTitle: () => LABEL,
      // A named sender: Compact draws it as an endpoint card with its amount.
      endpoints: () => ({
        sources: [
          {
            id: 'sender',
            label: NOTE,
            named: true,
            status: 'kyc',
            color: '#2266aa',
            amountSats: SATS,
            unknown: false,
          },
        ],
        destinations: [],
      }),
    },
  }),
}));
vi.mock('./Explorer/flowRoots', () => ({
  flowRoots: () => ({ txids: [TXID], total: 1, source: 'selection' }),
}));
vi.mock('./Explorer/adapter/compactWorkspaceRecords', () => ({
  compactWorkspaceRecords: () => ({ nodes: [], links: [] }),
}));
vi.mock('../../useWorkspaceProvenance', () => ({ useWorkspaceProvenance: () => undefined }));
vi.mock('../../usePossibleOwnWallets', () => ({ usePossibleOwnWallets: () => undefined }));

const noop = () => {};

/** Opens the transaction box in Flow, which shows its sidebar. */
async function openTransaction() {
  const card = await waitFor(() => {
    const overlay = document.querySelector(`g[data-txid="${TXID}"] > rect[fill="transparent"]`);
    expect(overlay).toBeTruthy();
    return overlay!;
  });
  fireEvent.click(card);
  await waitFor(() => {
    expect(document.querySelector('.cgx-sidebar')).toBeTruthy();
    expect(document.querySelector('[data-record-kind="endpoint"]')).toBeTruthy();
  });
}

function flowController() {
  return {
    activeWorkspace: {
      id: 'w',
      network: 'mainnet',
      chainData: { transactions: { [TXID]: transaction } },
      wallets: { definitions: [] },
    },
    operation: {},
    shownWorkbench: 'graph',
    workbench: 'graph',
    viewOwner: 'w',
    edit: noop,
    setNotice: noop,
    tour: {},
    graph: {
      projection: { visibleGraph: { nodes: [] }, walletMatches: [] },
      flow: { showTransactions: noop },
      scanTargets: {},
      actions: {},
      panels: { left: {}, right: {}, toggleSidePanels: noop },
    },
    selection: {
      select: noop,
      selectedId: transactionReference(TXID),
      navigation: { index: 0, ids: [] },
      batch: { setMode: noop, mode: false, ids: [], has: () => false, toggle: noop },
    },
    provenance: { actions: { openSection: noop } },
    trades: {},
  } as unknown as WorkspaceController;
}

function workspaceFixture() {
  const workspace = createWorkspace('Synthetic privacy fixture', 'mainnet');
  workspace.chainData.transactions = { [TXID]: transaction };
  workspace.annotations.entities[transactionReference(TXID)] = {
    ...workspace.annotations.entities[transactionReference(TXID)],
    label: LABEL,
    note: NOTE,
    tags: [],
  } as never;
  return workspace;
}

/** Renders `ui`, checks the secrets are on screen with privacy mode off, then gone with it on. */
async function expectHiddenInPrivacyMode(
  ui: () => React.ReactElement,
  shown: string[],
  open?: () => Promise<void>,
) {
  const view = render(ui());
  await open?.();
  await waitFor(() => {
    for (const text of shown) expect(markup()).toContain(text);
  });
  act(() => setPrivacyMode(true));
  await waitFor(() => {
    const html = markup();
    for (const text of secrets) expect(html).not.toContain(text);
  });
  view.unmount();
  // Rendering fresh with privacy mode already on hides them too.
  render(ui());
  await open?.();
  await waitFor(() => {
    for (const text of shown) expect(markup()).not.toContain(text);
  });
  const html = markup();
  for (const text of secrets) expect(html).not.toContain(text);
}

describe('Graph in privacy mode', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    });
  });
  afterEach(() => {
    cleanup();
    // Tooltips and popovers render outside the test container.
    document.body.innerHTML = '';
    act(() => setPrivacyMode(false));
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('hides identifiers, amounts, heights and labels in Flow and its sidebar', async () => {
    await expectHiddenInPrivacyMode(
      () => <GraphExplorerView workspace={flowController()} />,
      // The open box's txid and amount, the sidebar's input and output addresses and the
      // sender's endpoint card.
      [TXID.slice(0, 8), '777', ADDRESS.slice(0, 8), SOURCE.slice(0, 8), NOTE],
      openTransaction,
    );
  });

  it('hides them in the Inspector', async () => {
    const workspace = workspaceFixture();
    const graph = buildGraph(workspace);
    const selected = {
      id: outpointReference(TXID, 0),
      kind: 'output' as const,
      label: short(TXID) + ':0',
      txid: TXID,
      vout: 0,
      address: ADDRESS,
      value: SATS,
    };
    workspace.annotations.entities[selected.id] = {
      ...workspace.annotations.entities[transactionReference(TXID)]!,
    };
    await expectHiddenInPrivacyMode(
      () => (
        <NodeInspector
          activeWorkspace={workspace}
          selected={selected}
          tx={transaction}
          graph={graph}
          busy={false}
          canLoadChainData={false}
          annotationKey="key"
          onSelectWallet={noop}
          onNotify={noop}
          onExpand={noop}
          onRefresh={noop}
          onRemove={noop}
          onSave={noop}
          graphNodeIds={[]}
          onSetHidden={noop}
        />
      ),
      [TXID, ADDRESS, LABEL, '777'],
    );
  });

  it('hides them in the address history', async () => {
    const workspace = workspaceFixture();
    await expectHiddenInPrivacyMode(
      () => (
        <AddressHistoryView
          panel={{
            workspace,
            selected: { id: 'addr:' + ADDRESS, kind: 'address', label: ADDRESS, address: ADDRESS },
            addressHistory: {
              address: ADDRESS,
              entries: [
                {
                  txid: TXID,
                  height: HEIGHT,
                  transaction,
                  receivedSats: SATS,
                  onGraph: true,
                },
              ],
              knownCount: 1,
              loadedCount: 1,
              unloadedCount: 0,
              complete: true,
              source: 'address history',
            } as never,
            onOpenAddressHistoryTransaction: noop,
          }}
        />
      ),
      [LABEL, '777', String(HEIGHT)],
    );
  });

  it('hides them in the entity list', async () => {
    const workspace = workspaceFixture();
    const nodes = buildGraph(workspace).nodes.map((node) =>
      node.id === transactionReference(TXID) ? { ...node, label: LABEL } : node,
    );
    await expectHiddenInPrivacyMode(
      () => (
        <EntityBrowser
          nodes={nodes}
          annotations={workspace.annotations.entities}
          transactions={workspace.chainData.transactions}
          workspace={workspace}
          filters={{}}
          onFiltersChange={noop}
          onResetFilters={noop}
          onSelect={noop}
          onRemoveNode={noop}
          onSetHidden={noop}
        />
      ),
      [TXID.slice(0, 8), LABEL, '777'],
    );
  });
});
