import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { LBTC_ASSET_ID, EURX_ASSET_ID } from '../../src/Core/Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../src/Core/Liquid/fakeLiquidPrimitives';

/** Public BIP32 test vector 1 master key; Liquid mainnet uses the xpub encoding. */
export const LIQUID_TEST_XPUB =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
/** Made-up SLIP-77 master blinding key; it blinds nothing real. */
export const LIQUID_TEST_BLINDING_KEY = '5a'.repeat(32);

export const LIQUID_WALLET_ID = '70000000-0000-4000-8000-000000000001';
export const LIGHTNING_ACCOUNT_ID = '70000000-0000-4000-8000-000000000002';
const hash = (char: string) => char.repeat(64);

/**
 * A version 10 workspace with a Liquid wallet (scripts from the fake primitives), Liquid
 * transactions with an unblinded own output and a blinded foreign one, a Lightning ledger,
 * a peg-out link from Liquid to Bitcoin and a trade recording a Liquid swap. Synthetic.
 */
export function liquidLightningWorkspace(): Workspace {
  const workspace = createWorkspace('Liquid and Lightning fixture', 'mainnet');
  workspace.id = '70000000-0000-4000-8000-000000000000';
  workspace.createdAt = '2026-12-01T10:00:00.000Z';
  const primitives = createFakeLiquidPrimitives();
  const descriptor = primitives.parseCtDescriptor(
    fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY),
    'liquid',
  );
  const scripts = [0, 1].flatMap((branch) =>
    [0, 1].map((index) => primitives.deriveScript(descriptor, branch as 0 | 1, index)),
  );
  workspace.wallets.liquid = [
    {
      id: LIQUID_WALLET_ID,
      name: 'Liquid wallet',
      color: '#17becf',
      descriptor: descriptor.text,
      scriptType: descriptor.scriptType,
      addresses: scripts.map(({ branch, index, scriptPubKey, scripthash, address }) => ({
        branch,
        index,
        scriptPubKey,
        scripthash,
        address,
      })),
      scannedAt: '2026-12-02T10:00:00.000Z',
      scanComplete: true,
      scanGap: 20,
    },
  ];
  const lbtc = LBTC_ASSET_ID.liquid;
  workspace.chainData.liquid = {
    network: 'liquid',
    transactions: {
      [hash('1')]: {
        txid: hash('1'),
        vin: [{ txid: hash('9'), vout: 0, pegin: { txid: hash('8'), vout: 1 } }],
        vout: [
          {
            n: 0,
            kind: 'unblinded',
            scriptPubKey: scripts[0].scriptPubKey,
            asset: lbtc,
            amount: 99_000,
          },
          { n: 1, kind: 'fee', asset: lbtc, amount: 1_000 },
        ],
        status: { kind: 'confirmed', blockHeight: 3_000_000, blocktime: 1733000000 },
      },
      [hash('2')]: {
        txid: hash('2'),
        vin: [{ txid: hash('1'), vout: 0 }],
        vout: [
          {
            n: 0,
            kind: 'unblinded',
            scriptPubKey: scripts[1].scriptPubKey,
            asset: EURX_ASSET_ID,
            amount: 5_000_000_000,
          },
          { n: 1, kind: 'blinded', scriptPubKey: '0014' + 'ee'.repeat(20) },
          { n: 2, kind: 'fee', asset: lbtc, amount: 30 },
        ],
        status: { kind: 'mempool', confirmations: 0 },
      },
    },
    histories: {
      [scripts[0].scripthash]: {
        history: [
          { tx_hash: hash('1'), height: 3_000_000 },
          { tx_hash: hash('2'), height: 0 },
        ],
        truncated: false,
        scannedAt: '2026-12-02T10:00:00.000Z',
      },
    },
  };
  workspace.counterparties = {
    definitions: [{ id: LIGHTNING_ACCOUNT_ID, rampKind: 'own-account', boxKind: 'lightning' }],
    links: [],
  };
  workspace.annotations.entities[`party:${LIGHTNING_ACCOUNT_ID}`] = {
    label: 'Phoenix',
    note: '',
    icon: '',
    bookmarked: false,
  };
  workspace.lightning = {
    ledgers: [
      {
        counterpartyId: LIGHTNING_ACCOUNT_ID,
        entries: [
          {
            id: 'phoenix:channel',
            time: '2026-12-01T12:00:00.000Z',
            msat: 200_000_000,
            feeMsat: 3_000_000,
            kind: 'channel-open',
            txid: hash('7'),
            source: 'phoenix-csv',
          },
          {
            id: 'phoenix:payment',
            time: '2026-12-02T12:00:00.000Z',
            msat: -1_500_000,
            feeMsat: 4_000,
            kind: 'payment',
            paymentHash: hash('c'),
            note: 'Coffee',
            source: 'phoenix-csv',
          },
        ],
      },
    ],
  };
  workspace.annotations.bridges = [
    {
      id: '70000000-0000-4000-8000-000000000003',
      kind: 'link',
      outflowOutputIds: [`out:${hash('2')}:1`],
      inflowTransactionIds: [hash('6')],
      provider: 'peg',
      outflowChain: 'liquid',
    },
  ];
  workspace.trades = {
    entries: [
      {
        id: '70000000-0000-4000-8000-000000000004',
        kind: 'sell',
        sats: 99_030,
        occurredAt: '2026-12-02T12:00:00.000Z',
        liquidTxid: hash('2'),
        fiatAmountSource: 'market-price',
        fiatAmount: 50,
        fiatCurrency: 'EUR',
      },
    ],
  };
  return workspace;
}
