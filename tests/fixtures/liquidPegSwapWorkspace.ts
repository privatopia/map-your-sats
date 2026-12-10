import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash } from '../../src/Core/Bitcoin';
import type { Transaction } from '../../src/Core/ChainData';
import type { LiquidTransaction } from '../../src/Core/ChainData/liquidTransaction';
import { EURX_ASSET_ID, LBTC_ASSET_ID } from '../../src/Core/Liquid/assets';
import {
  createFakeLiquidPrimitives,
  fakeCtDescriptorText,
} from '../../src/Core/Liquid/fakeLiquidPrimitives';
import { createWorkspace } from '../../src/Core/Workspace/createWorkspace';
import type { Workspace } from '../../src/Core/Workspace/workspace';
import { LIQUID_TEST_BLINDING_KEY, LIQUID_TEST_XPUB } from './liquidLightningWorkspace';

export const PEG_SWAP_BITCOIN_WALLET_ID = '72000000-0000-4000-8000-000000000001';
export const PEG_SWAP_LIQUID_WALLET_ID = '72000000-0000-4000-8000-000000000002';

const hash = (char: string) => char.repeat(64);
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 17;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const scriptOf = (n: number) => bytesToHex(bitcoinAddress.toOutputScript(addressOf(n)));

/** Bitcoin: an outside payment into the wallet, then the payment to the federation. */
export const PEG_FUNDING_TXID = hash('1');
export const PEG_PAYMENT_TXID = hash('2');
/** The Bitcoin output the Liquid peg-in claims. */
export const PEG_PAYMENT_OUTPUT = `out:${PEG_PAYMENT_TXID}:0`;
/** Liquid: the peg-in, a counterparty's earlier transaction and the swap into EURx. */
export const PEG_IN_TXID = hash('3');
export const SWAP_PARTNER_TXID = hash('4');
export const SWAP_TXID = hash('5');
/** L-BTC the peg-in credits, the swap gives (fee included) and keeps as change. */
export const PEG_IN_SATS = 49_990_000;
export const SWAP_CHANGE_SATS = 40_000_000;
export const SWAP_SENT_SATS = PEG_IN_SATS - SWAP_CHANGE_SATS;
/** EURx the swap receives: 5,400.00 EURx in base units. */
export const SWAP_EURX = 540_000_000_000;

const BITCOIN_TIME = 1_736_900_000;
const LIQUID_TIME = BITCOIN_TIME + 7_200;

/**
 * A mainnet workspace with one Bitcoin and one Liquid wallet. The Bitcoin wallet pays 0.5 BTC
 * to the federation; a Liquid peg-in claims exactly that output and credits the Liquid wallet,
 * which later swaps part of its L-BTC into EURx. No link is recorded and no trade exists, so
 * the peg-in is an exact suggestion and the swap a suggested sale. Scripts come from the fake
 * Liquid primitives; every value is synthetic.
 */
export function liquidPegSwapWorkspace(): Workspace {
  const workspace = createWorkspace('Liquid peg and swap', 'mainnet');
  const own = [1, 2].map((n) => addressOf(n));
  workspace.wallets.definitions = [
    {
      id: PEG_SWAP_BITCOIN_WALLET_ID,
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
  const bitcoin: Transaction[] = [
    {
      txid: PEG_FUNDING_TXID,
      vin: [
        {
          txid: hash('9'),
          vout: 0,
          prevout: { value: 1.001, scriptPubKey: { hex: scriptOf(90) } },
        },
      ],
      vout: [{ n: 0, value: 1, scriptPubKey: { hex: scriptOf(1) } }],
      status: { kind: 'confirmed', blockHeight: 880_000, blocktime: BITCOIN_TIME },
    },
    {
      txid: PEG_PAYMENT_TXID,
      vin: [{ txid: PEG_FUNDING_TXID, vout: 0 }],
      vout: [
        { n: 0, value: 0.5, scriptPubKey: { hex: scriptOf(70) } },
        { n: 1, value: 0.4999, scriptPubKey: { hex: scriptOf(2) } },
      ],
      status: { kind: 'confirmed', blockHeight: 880_001, blocktime: BITCOIN_TIME + 600 },
    },
  ];
  workspace.chainData.transactions = Object.fromEntries(bitcoin.map((tx) => [tx.txid, tx]));

  const primitives = createFakeLiquidPrimitives();
  const descriptor = primitives.parseCtDescriptor(
    fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY),
    'liquid',
  );
  const scripts = [0, 1, 2].map((index) => primitives.deriveScript(descriptor, 0, index));
  workspace.wallets.liquid = [
    {
      id: PEG_SWAP_LIQUID_WALLET_ID,
      name: 'Liquid savings',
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
      scannedAt: '2025-01-15T12:00:00.000Z',
      scanComplete: true,
      scanGap: 20,
      scanLimit: 200,
    },
  ];
  const lbtc = LBTC_ASSET_ID.liquid;
  const foreign = '0014' + 'ee'.repeat(20);
  const confirmed = (minutes: number) => ({
    kind: 'confirmed' as const,
    blockHeight: 3_000_000 + minutes,
    blocktime: LIQUID_TIME + minutes * 60,
  });
  const liquid: LiquidTransaction[] = [
    {
      txid: PEG_IN_TXID,
      vin: [{ txid: PEG_PAYMENT_TXID, vout: 0, pegin: { txid: PEG_PAYMENT_TXID, vout: 0 } }],
      vout: [
        {
          n: 0,
          kind: 'unblinded',
          scriptPubKey: scripts[0].scriptPubKey,
          asset: lbtc,
          amount: PEG_IN_SATS,
        },
        { n: 1, kind: 'fee', asset: lbtc, amount: 10_000 },
      ],
      status: confirmed(0),
    },
    {
      txid: SWAP_PARTNER_TXID,
      vin: [{ txid: hash('8'), vout: 0 }],
      vout: [
        { n: 0, kind: 'blinded', scriptPubKey: foreign },
        { n: 1, kind: 'fee', asset: lbtc, amount: 20 },
      ],
      status: confirmed(10),
    },
    {
      txid: SWAP_TXID,
      vin: [
        { txid: PEG_IN_TXID, vout: 0 },
        { txid: SWAP_PARTNER_TXID, vout: 0 },
      ],
      vout: [
        {
          n: 0,
          kind: 'unblinded',
          scriptPubKey: scripts[1].scriptPubKey,
          asset: EURX_ASSET_ID,
          amount: SWAP_EURX,
        },
        {
          n: 1,
          kind: 'unblinded',
          scriptPubKey: scripts[2].scriptPubKey,
          asset: lbtc,
          amount: SWAP_CHANGE_SATS,
        },
        { n: 2, kind: 'blinded', scriptPubKey: foreign },
        { n: 3, kind: 'fee', asset: lbtc, amount: 30 },
      ],
      status: confirmed(60),
    },
  ];
  const entry = (txid: string, minutes: number) => ({ tx_hash: txid, height: 3_000_000 + minutes });
  const history = (entries: { tx_hash: string; height: number }[]) => ({
    history: entries,
    truncated: false,
    scannedAt: '2025-01-15T12:00:00.000Z',
  });
  workspace.chainData.liquid = {
    network: 'liquid',
    transactions: Object.fromEntries(liquid.map((tx) => [tx.txid, tx])),
    histories: {
      [scripts[0].scripthash]: history([entry(PEG_IN_TXID, 0), entry(SWAP_TXID, 60)]),
      [scripts[1].scripthash]: history([entry(SWAP_TXID, 60)]),
      [scripts[2].scripthash]: history([entry(SWAP_TXID, 60)]),
    },
  };
  return workspace;
}
