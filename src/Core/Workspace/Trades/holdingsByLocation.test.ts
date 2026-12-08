import { expect, it } from 'vitest';
import { PUBLIC_ZPUB } from '../../../../tests/fixtures/bitcoin';
import { recordBalanceCheck } from '../Counterparties/ownAccounts';
import { createWorkspace } from '../createWorkspace';
import { deriveAddresses } from '../Wallets/walletDerivation';
import { holdingsByLocation } from './holdingsByLocation';
import { buildTradeLedger } from './ledger';
import { createVenueAccount, saveTrade } from './tradeEdits';
import { venueAccountSummaries } from './venueAccounts';

const checked = '2025-05-04T10:00:00Z';
const observed = { txid: 'a'.repeat(64), vout: 0, valueSats: 1200, height: 800000 };

it('uses full venue activity including a booked BTC fee and applies a dated balance check', () => {
  const id = crypto.randomUUID();
  const counterpartyId = crypto.randomUUID();
  let w = createVenueAccount(createWorkspace('Synthetic venue', 'mainnet'), {
    id,
    counterpartyId,
    name: 'Venue',
    colors: { kyc: '#222222', noKyc: '#333333' },
  });
  const venue = () =>
    holdingsByLocation(
      w,
      venueAccountSummaries(w, buildTradeLedger(w, undefined).rows, undefined),
    )[0];
  expect(venue()).toMatchObject({ id, status: 'unavailable' });
  expect(venue()).not.toHaveProperty('sats');
  w = saveTrade(w, {
    id: crypto.randomUUID(),
    accountId: id,
    kind: 'buy',
    source: 'bitvavo',
    sats: 2000,
    feeCurrency: 'BTC',
    feeAmount: 50,
    occurredAt: '2025-01-01',
  });
  w = saveTrade(w, {
    id: crypto.randomUUID(),
    accountId: id,
    kind: 'withdrawal',
    sats: 500,
    occurredAt: '2025-01-02',
  });
  expect(venue()).toMatchObject({
    sats: 1450,
    status: 'recorded',
    asOf: '2025-01-02T00:00:00.000Z',
  });
  w = recordBalanceCheck(w, counterpartyId, { date: '2025-01-03', sats: 0 });
  expect(venue()).toMatchObject({ sats: 0, status: 'recorded', asOf: '2025-01-03T23:59:59.999Z' });
  w = saveTrade(w, {
    id: crypto.randomUUID(),
    accountId: id,
    kind: 'withdrawal',
    sats: 200,
    occurredAt: '2025-01-04',
  });
  expect(venue().status).toBe('partial');
  expect(venue()).not.toHaveProperty('sats');
});

it('shows saved wallet coins, shared ownership and partial coverage, and removes a known spend', () => {
  const w = createWorkspace('Synthetic wallets', 'mainnet');
  const addresses = deriveAddresses(PUBLIC_ZPUB, 'mainnet', 'p2wpkh', 0, 0, 2);
  const wallet = {
    id: crypto.randomUUID(),
    name: 'One',
    key: PUBLIC_ZPUB,
    scriptType: 'p2wpkh' as const,
    color: '#333333',
    scanComplete: true,
    addresses,
  };
  w.wallets.definitions = [wallet];
  w.annotations.ownWallets = [
    { id: addresses[0].address, status: 'confirmed', addresses: [addresses[0].address] },
  ];
  expect(holdingsByLocation(w, []).map((r) => r.status)).toEqual(['unavailable', 'unavailable']);
  w.chainData.addressUtxos = {
    [addresses[0].address]: { network: 'mainnet', checkedAt: checked, utxos: [observed] },
  };
  const balances = () => holdingsByLocation(w, []);
  expect(balances().map((r) => [r.sats, r.status, r.shared])).toEqual([
    [1200, 'partial', true],
    [1200, 'partial', true],
  ]);
  w.chainData.addressUtxos[addresses[1].address] = {
    network: 'mainnet',
    checkedAt: '2025-05-05T10:00:00Z',
    utxos: [],
  };
  expect(balances()[0]).toMatchObject({ status: 'recorded', asOf: checked, sats: 1200 });
  const txid = 'b'.repeat(64);
  w.chainData.transactions[txid] = {
    txid,
    vin: [{ txid: observed.txid, vout: 0 }],
    vout: [{ n: 0, value: 0, scriptPubKey: { hex: '6a' } }],
  };
  expect(balances().map((r) => [r.sats, r.status])).toEqual([
    [undefined, 'partial'],
    [undefined, 'partial'],
  ]);
  w.chainData.addressUtxos[addresses[0].address].utxos = [];
  expect(balances()[0]).toMatchObject({ status: 'recorded', sats: 0 });
});
