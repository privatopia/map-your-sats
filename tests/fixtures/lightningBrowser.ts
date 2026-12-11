import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { withPublicTestKey } from './liquidBrowser';

export const PHOENIX_ACCOUNT_ID = '74000000-0000-4000-8000-000000000001';
export const LND_ACCOUNT_ID = '74000000-0000-4000-8000-000000000002';
const WALLET_ID = '74000000-0000-4000-8000-000000000003';

const hash = (pair: string) => pair.repeat(32);
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 23;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));

/** Outside payment into the wallet. */
const FUNDING_TXID = hash('a1');
/** The wallet pays Phoenix for a swap-in. */
export const SWAP_IN_TXID = hash('a2');
/** Phoenix closes its channel to the wallet. */
export const CLOSE_TXID = hash('a3');
/** The wallet funds an LND channel. */
export const LND_OPEN_TXID = hash('a4');

const TIME = 1_764_000_000; // 2025-11-24

/**
 * A mainnet workspace with one Bitcoin wallet and two Lightning accounts (Phoenix and an LND
 * node) without any Lightning history yet. The wallet's on-chain transactions are the ones the
 * synthetic Phoenix CSV and LND channel list below name. Every value is made up.
 */
export function lightningWorkspace(): Workspace {
  const workspace = createWorkspace('Lightning browser QA', 'mainnet');
  workspace.demo = false;
  const own = [1, 2].map((n) => addressOf(n));
  workspace.wallets.definitions = [
    {
      id: WALLET_ID,
      name: 'Savings',
      key: '',
      color: '#336699',
      scriptType: 'p2wpkh',
      addresses: own.map((address, index) => ({
        address,
        scripthash: addressToScriptHash(address, 'mainnet'),
        path: `account/0/${index}`,
        branch: 0,
        index,
      })),
    },
  ];
  const confirmed = (offset: number) => ({
    kind: 'confirmed' as const,
    blockHeight: 925_000 + offset,
    blocktime: TIME + offset * 3_600,
  });
  const transactions: Transaction[] = [
    {
      txid: FUNDING_TXID,
      vin: [
        {
          txid: hash('91'),
          vout: 0,
          prevout: { value: 1.001, scriptPubKey: { hex: scriptOf(90) } },
        },
      ],
      vout: [{ n: 0, value: 1, scriptPubKey: { hex: scriptOf(1) } }],
      status: confirmed(0),
    },
    {
      txid: SWAP_IN_TXID,
      vin: [{ txid: FUNDING_TXID, vout: 0 }],
      vout: [
        { n: 0, value: 0.3, scriptPubKey: { hex: scriptOf(80) } },
        { n: 1, value: 0.6999, scriptPubKey: { hex: scriptOf(2) } },
      ],
      status: confirmed(1),
    },
    {
      txid: LND_OPEN_TXID,
      vin: [{ txid: SWAP_IN_TXID, vout: 1 }],
      vout: [
        { n: 0, value: 0.05, scriptPubKey: { hex: scriptOf(81) } },
        { n: 1, value: 0.6498, scriptPubKey: { hex: scriptOf(1) } },
      ],
      status: confirmed(2),
    },
    {
      txid: CLOSE_TXID,
      vin: [
        {
          txid: hash('92'),
          vout: 0,
          prevout: { value: 0.1002, scriptPubKey: { hex: scriptOf(82) } },
        },
      ],
      vout: [{ n: 0, value: 0.1, scriptPubKey: { hex: scriptOf(2) } }],
      status: confirmed(48),
    },
  ];
  workspace.chainData.transactions = Object.fromEntries(transactions.map((tx) => [tx.txid, tx]));
  workspace.counterparties = {
    definitions: [
      { id: PHOENIX_ACCOUNT_ID, rampKind: 'own-account', boxKind: 'lightning' },
      { id: LND_ACCOUNT_ID, rampKind: 'own-account', boxKind: 'lightning' },
    ],
    links: [],
  };
  for (const [id, label] of [
    [PHOENIX_ACCOUNT_ID, 'Phoenix'],
    [LND_ACCOUNT_ID, 'LND node'],
  ])
    workspace.annotations.entities[`party:${id}`] = {
      label,
      note: '',
      icon: '',
      bookmarked: false,
    };
  return withPublicTestKey(workspace);
}

/** Phoenix CSV export (columns as Phoenix writes them), synthetic rows. */
export const PHOENIX_CSV = [
  'date,id,type,amount_msat,amount_fiat,fee_credit_msat,mining_fee_sat,mining_fee_fiat,service_fee_msat,service_fee_fiat,payment_hash,tx_id,confirmed_at,destination,description,payment_preimage',
  `2025-11-24T03:00:00Z,i1,swap_in,29800000000,,0,1000,,1000000,,,${SWAP_IN_TXID},,,,`,
  `2025-11-25T10:00:00Z,r1,lightning_received,50000000,30.00 EUR,0,0,,0,,${hash('b1')},,,,Invoice,${hash('e1')}`,
  `2025-11-25T12:00:00Z,s1,lightning_sent,-2001000,,0,0,,1000,,${hash('b2')},,,lnbc1fakeinvoice,Coffee,${hash('e2')}`,
  `2025-11-26T00:00:00Z,c1,channel_close,-10020000000,,0,200,,0,,,${CLOSE_TXID},,,,`,
].join('\n');

/** `lncli listchannels` output with one channel the wallet funded; synthetic. */
export const LND_CHANNELS_JSON = JSON.stringify(
  {
    channels: [
      {
        active: true,
        remote_pubkey: '02' + 'f7'.repeat(32),
        channel_point: `${LND_OPEN_TXID}:0`,
        chan_id: '1017000000000000001',
        capacity: '5000000',
        local_balance: '4990000',
        initiator: true,
        push_amount_sat: '0',
        peer_alias: 'synthetic-peer',
      },
    ],
  },
  null,
  2,
);
