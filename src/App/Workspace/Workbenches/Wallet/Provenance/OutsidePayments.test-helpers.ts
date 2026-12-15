import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../../../../Core/Bitcoin';
import type { Transaction } from '../../../../../Core/ChainData';
import { saveCounterparty } from '../../../../../Core/Workspace/Counterparties/counterparties';
import { createWorkspace } from '../../../../../Core/Workspace/createWorkspace';
import type { FiatPayment } from '../../../../../Core/Workspace/FiatPayments/fiatPayments';
import type {
  PricePoint,
  PriceSeries,
} from '../../../../../Core/Workspace/Trades/prices/priceSeries';
import type { Wallet } from '../../../../../Core/Workspace/Wallets/wallets';
import type { Workspace } from '../../../../../Core/Workspace/workspace';

// Synthetic data only: zero-padded txids, generated addresses and a flat price of EUR 50,000.

export const txid = (n: number) => n.toString(16).padStart(64, '0');
export const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n;
  bytes[2] = 7;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const out = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const external = (n: number, btc: number): TxInput => ({
  txid: txid(1000 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: out(0, 200 + n, btc).scriptPubKey },
});

/** 2023-11-15T10:00:00Z, when the payment was made. */
export const PAID_AT = Date.parse('2023-11-15T10:00:00Z');
/** The inflow arrives two hours later. */
export const ARRIVED_AT = PAID_AT + 2 * 3_600_000;
export const INFLOW = txid(1);
export const SELLER_ID = uuid(1);
export const PAYMENT_ID = uuid(2);
export const SECOND_PAYMENT_ID = uuid(3);
const PRICE_CENTS = 5_000_000;

const WALLET: Wallet = {
  id: uuid(10),
  name: 'Savings',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};

export function flatEurSeries(): PriceSeries {
  const points: PricePoint[] = [];
  const from = Math.floor((PAID_AT - 10 * 86_400_000) / 1000);
  for (let hour = 0; hour < 20 * 24; hour++) points.push([from + hour * 3600, PRICE_CENTS]);
  return { currency: 'EUR', source: 'date-price', fetchedAt: '2023-12-01T00:00:00Z', points };
}

/**
 * A wallet that received 980,000 sats two hours after an open EUR 500 payment to the RoboSats
 * seller (a premium of about 2 %), with a local EUR price series.
 */
export function outsidePaymentsWorkspace(
  payments: readonly Partial<FiatPayment>[] = [{}],
): Workspace {
  let workspace = createWorkspace('Outside payments', 'mainnet');
  workspace.wallets.definitions = [WALLET];
  const inflow: Transaction = {
    txid: INFLOW,
    vin: [external(1, 0.0099)],
    vout: [out(0, 1, 0.0098)],
    status: { kind: 'confirmed', blockHeight: 818_000, blocktime: ARRIVED_AT / 1000 },
  };
  workspace.chainData.transactions[INFLOW] = inflow;
  workspace = saveCounterparty(workspace, { id: SELLER_ID, name: 'RoboSats seller' });
  workspace.view = { ...workspace.view, prices: { version: 1, series: [flatEurSeries()] } };
  workspace.trades = {
    entries: [],
    fiatPayments: payments.map((overrides, index) => ({
      id: index === 0 ? PAYMENT_ID : uuid(2 + index),
      date: new Date(PAID_AT).toISOString(),
      amount: 500,
      currency: 'EUR',
      direction: 'paid',
      platform: 'RoboSats',
      counterpartyId: SELLER_ID,
      source: 'manual',
      status: 'open',
      ...overrides,
    })),
  };
  return workspace;
}
