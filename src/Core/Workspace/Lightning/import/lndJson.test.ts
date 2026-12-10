// Synthetic `lncli` output in the shape of LND's lnrpc messages; no real node data.
import { describe, expect, it } from 'vitest';
import { lndJsonImporter } from './lndJson';
import { detectLightningImporter, findDuplicateEntries } from './registry';

const PAID = 'a1'.repeat(32);
const FAILED = 'a2'.repeat(32);
const INVOICE = 'b1'.repeat(32);
const REST_INVOICE = 'd4'.repeat(32);
const REST_INVOICE_BASE64 = '1NTU1NTU1NTU1NTU1NTU1NTU1NTU1NTU1NTU1NTU1NQ=';
const PREIMAGE = 'e5'.repeat(32);
const PEER = '02' + 'f7'.repeat(32);
const FUND_OWN = 'c1'.repeat(32);
const FUND_PEER = 'c2'.repeat(32);
const FUND_PUSHED = 'c3'.repeat(32);
const FUND_UNKNOWN = 'c4'.repeat(32);
const CLOSE_OWN = 'c5'.repeat(32);

const hop = { chan_id: '123', pub_key: PEER, amt_to_forward_msat: '1000000' };

const PAYMENTS = JSON.stringify({
  payments: [
    {
      payment_hash: PAID,
      value: '1000',
      creation_date: '1772359200',
      fee: '1',
      payment_preimage: PREIMAGE,
      value_sat: '1000',
      value_msat: '1000000',
      payment_request: 'lnbc1fakepaymentrequest',
      status: 'SUCCEEDED',
      fee_sat: '1',
      fee_msat: '1250',
      creation_time_ns: '1772359200000000000',
      htlcs: [
        {
          attempt_id: '1',
          status: 'FAILED',
          route: { hops: [hop] },
          attempt_time_ns: '1772359200000000000',
          resolve_time_ns: '1772359201000000000',
          preimage: '',
        },
        {
          attempt_id: '2',
          status: 'SUCCEEDED',
          route: { hops: [hop] },
          attempt_time_ns: '1772359202000000000',
          resolve_time_ns: '1772359205000000000',
          preimage: PREIMAGE,
        },
      ],
      payment_index: '7',
      failure_reason: 'FAILURE_REASON_NONE',
    },
    {
      payment_hash: FAILED,
      value_msat: '5000000',
      fee_msat: '0',
      status: 'FAILED',
      creation_time_ns: '1772359200000000000',
      htlcs: [],
    },
    { payment_hash: 'not-a-hash', value_msat: '1', status: 'SUCCEEDED' },
  ],
  first_index_offset: '1',
  last_index_offset: '9',
  total_num_payments: '3',
});

const INVOICES = JSON.stringify({
  invoices: [
    {
      memo: 'Tea  for two',
      r_preimage: PREIMAGE,
      r_hash: INVOICE,
      value: '2000',
      value_msat: '2000000',
      settled: true,
      creation_date: '1772359200',
      settle_date: '1772438400',
      payment_request: 'lnbc1fakeinvoice',
      route_hints: [{ hop_hints: [{ node_id: PEER, chan_id: '123' }] }],
      amt_paid_sat: '2000',
      amt_paid_msat: '2000000',
      state: 'SETTLED',
      payment_addr: 'f8'.repeat(32),
    },
    { memo: 'Never paid', r_hash: 'b2'.repeat(32), state: 'OPEN', settle_date: '0' },
    {
      memo: '',
      r_hash: REST_INVOICE_BASE64,
      amt_paid_sat: '300',
      settle_date: '1772438400',
      state: 'SETTLED',
    },
  ],
  last_index_offset: '3',
  first_index_offset: '1',
});

const CHANNELS = JSON.stringify({
  channels: [
    {
      active: true,
      remote_pubkey: PEER,
      channel_point: `${FUND_OWN}:0`,
      chan_id: '123',
      capacity: '1000000',
      local_balance: '980000',
      initiator: true,
      push_amount_sat: '10000',
      close_address: 'bc1qfakecloseaddress',
      peer_alias: 'synthetic-peer',
    },
    {
      remote_pubkey: PEER,
      channel_point: `${FUND_PEER}:1`,
      capacity: '500000',
      initiator: false,
      push_amount_sat: '0',
    },
    {
      remote_pubkey: PEER,
      channel_point: `${FUND_PUSHED}:0`,
      capacity: '500000',
      initiator: false,
      push_amount_sat: '5000',
    },
    {
      remote_pubkey: PEER,
      channel_point: `${FUND_UNKNOWN}:0`,
      capacity: '200000',
      initiator: true,
      push_amount_sat: '0',
    },
  ],
});

const CLOSED = JSON.stringify({
  channels: [
    {
      channel_point: `${FUND_OWN}:0`,
      chan_id: '123',
      chain_hash: '00'.repeat(32),
      closing_tx_hash: CLOSE_OWN,
      remote_pubkey: PEER,
      capacity: '1000000',
      close_height: 900000,
      settled_balance: '600000',
      time_locked_balance: '0',
      close_type: 'COOPERATIVE_CLOSE',
      open_initiator: 'INITIATOR_LOCAL',
      close_initiator: 'INITIATOR_REMOTE',
      resolutions: [],
    },
    {
      channel_point: `${'c6'.repeat(32)}:0`,
      closing_tx_hash: '00'.repeat(32),
      close_type: 'FUNDING_CANCELED',
      open_initiator: 'INITIATOR_LOCAL',
    },
    {
      channel_point: `${FUND_PEER}:1`,
      closing_tx_hash: 'c7'.repeat(32),
      settled_balance: '0',
      close_type: 'REMOTE_FORCE_CLOSE',
      open_initiator: 'INITIATOR_REMOTE',
    },
    {
      channel_point: `${'c8'.repeat(32)}:0`,
      closing_tx_hash: 'c9'.repeat(32),
      settled_balance: '1000',
      close_type: 'COOPERATIVE_CLOSE',
      open_initiator: 'INITIATOR_UNKNOWN',
    },
  ],
});

const BLOCK_TIMES: Record<string, string> = {
  [FUND_OWN]: '2026-02-01T00:00:00Z',
  [FUND_PUSHED]: '2026-02-02T00:00:00Z',
  [CLOSE_OWN]: '2026-03-10T00:00:00Z',
};
const options = { transactionTime: (txid: string) => BLOCK_TIMES[txid] };

describe('LND lncli JSON', () => {
  it('detects each command output', () => {
    for (const file of [PAYMENTS, INVOICES, CHANNELS, CLOSED])
      expect(detectLightningImporter(file)).toBe(lndJsonImporter);
  });

  it('books succeeded payments with their routing fee at settlement', () => {
    const result = lndJsonImporter.parse(PAYMENTS);
    expect(result.entries).toEqual([
      {
        id: 'lnd:payment:' + PAID,
        time: '2026-03-01T10:00:05.000Z',
        msat: -1_000_000,
        feeMsat: 1_250,
        kind: 'payment',
        paymentHash: PAID,
        source: 'lnd-json',
      },
    ]);
    expect(result.problems).toEqual([
      { row: 2, reason: expect.any(String), ignored: true },
      { row: 3, reason: expect.any(String) },
    ]);
  });

  it('books settled invoices with their memo, hex or base64 hashes', () => {
    const result = lndJsonImporter.parse(INVOICES);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.feeMsat, e.time, e.note])).toEqual([
      [
        'lnd:invoice:' + INVOICE,
        'receipt',
        2_000_000,
        0,
        '2026-03-02T08:00:00.000Z',
        'Tea for two',
      ],
      ['lnd:invoice:' + REST_INVOICE, 'receipt', 300_000, 0, '2026-03-02T08:00:00.000Z', undefined],
    ]);
    expect(result.rows).toEqual([1, 3]);
    expect(result.problems).toEqual([{ row: 2, reason: expect.any(String), ignored: true }]);
  });

  it('books channel funding and pushed amounts at the funding block time', () => {
    const result = lndJsonImporter.parse(CHANNELS, options);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat, e.txid, e.time])).toEqual([
      [
        `lnd:channel-open:${FUND_OWN}:0`,
        'channel-open',
        1_000_000_000,
        FUND_OWN,
        '2026-02-01T00:00:00.000Z',
      ],
      [`lnd:push:${FUND_OWN}:0`, 'payment', -10_000_000, FUND_OWN, '2026-02-01T00:00:00.000Z'],
      [`lnd:push:${FUND_PUSHED}:0`, 'receipt', 5_000_000, FUND_PUSHED, '2026-02-02T00:00:00.000Z'],
    ]);
    expect(result.problems).toEqual([
      { row: 2, reason: expect.any(String), ignored: true },
      { row: 4, reason: expect.any(String) },
    ]);
  });

  it('reports channels whose transaction time is unknown instead of dating them', () => {
    const result = lndJsonImporter.parse(CHANNELS);
    expect(result.entries).toEqual([]);
    expect(result.problems.filter((p) => !p.ignored).map((p) => p.row)).toEqual([1, 3, 4]);
  });

  it('books closed channels and finds their funding again after listchannels', () => {
    const open = lndJsonImporter.parse(CHANNELS, options);
    const closed = lndJsonImporter.parse(CLOSED, options);
    expect(closed.entries.map((e) => [e.id, e.kind, e.msat, e.txid])).toEqual([
      [`lnd:channel-open:${FUND_OWN}:0`, 'channel-open', 1_000_000_000, FUND_OWN],
      [`lnd:channel-close:${FUND_OWN}:0`, 'channel-close', -600_000_000, CLOSE_OWN],
    ]);
    expect(closed.problems).toEqual([
      { row: 2, reason: expect.any(String), ignored: true },
      { row: 3, reason: expect.any(String), ignored: true },
      { row: 4, reason: expect.any(String) },
    ]);
    expect(findDuplicateEntries(closed.entries, open.entries)).toEqual([true, false]);
  });

  it('books the time-locked balance alone after a local force close', () => {
    // LND writes the local balance into both fields and adds outgoing HTLCs to the time-locked one.
    const forceClosed = JSON.stringify({
      channels: [
        {
          channel_point: `${FUND_OWN}:0`,
          closing_tx_hash: CLOSE_OWN,
          capacity: '1000000',
          settled_balance: '600000',
          time_locked_balance: '625000',
          close_type: 'LOCAL_FORCE_CLOSE',
          open_initiator: 'INITIATOR_LOCAL',
        },
      ],
    });
    const result = lndJsonImporter.parse(forceClosed, options);
    expect(result.problems).toEqual([]);
    expect(result.entries.map((e) => [e.id, e.kind, e.msat])).toEqual([
      [`lnd:channel-open:${FUND_OWN}:0`, 'channel-open', 1_000_000_000],
      [`lnd:channel-close:${FUND_OWN}:0`, 'channel-close', -625_000_000],
    ]);
  });

  it('reports payment and invoice lists that leave earlier items out', () => {
    const later = (file: string) =>
      JSON.stringify({ ...JSON.parse(file), first_index_offset: '7' });
    for (const [file, flag] of [
      [PAYMENTS, '--max_payments'],
      [INVOICES, '--max_invoices'],
    ]) {
      expect(lndJsonImporter.parse(file).problems.filter((p) => p.row === 0)).toEqual([]);
      const result = lndJsonImporter.parse(later(file));
      expect(result.problems[0]).toEqual({ row: 0, reason: expect.stringContaining(flag) });
      // The items in the file are still read.
      expect(result.entries).toEqual(lndJsonImporter.parse(file).entries);
    }
    // A forward page of exactly the default 100 invoices may be cut at its end.
    const page = JSON.stringify({
      invoices: Array.from({ length: 100 }, (_, i) => ({
        r_hash: (i + 1).toString(16).padStart(64, '0'),
        amt_paid_msat: '1000',
        settle_date: '1772438400',
        state: 'SETTLED',
      })),
      first_index_offset: '1',
      last_index_offset: '100',
    });
    const result = lndJsonImporter.parse(page);
    expect(result.entries).toHaveLength(100);
    expect(result.problems).toEqual([
      { row: 0, reason: expect.stringContaining('--max_invoices') },
    ]);
  });

  it('round-trips the balance change of all four outputs to the exact millisatoshi', () => {
    const entries = [PAYMENTS, INVOICES, CHANNELS, CLOSED].flatMap(
      (file) => lndJsonImporter.parse(file, options).entries,
    );
    const unique = entries.filter(
      (entry, index) => !findDuplicateEntries([entry], entries.slice(0, index))[0],
    );
    const total = unique.reduce((sum, entry) => sum + entry.msat - entry.feeMsat, 0);
    // payment -1,000,000 - 1,250; invoices 2,000,000 + 300,000; opened 1,000,000,000;
    // pushed -10,000,000 and +5,000,000; closed -600,000,000.
    expect(total).toBe(396_298_750);
  });

  it('keeps no preimage, payment request, route, peer key or address from the output', () => {
    const serialized = JSON.stringify(
      [PAYMENTS, INVOICES, CHANNELS, CLOSED].map((file) => lndJsonImporter.parse(file, options)),
    );
    for (const secret of [
      PREIMAGE,
      PEER,
      'lnbc1fakepaymentrequest',
      'lnbc1fakeinvoice',
      'bc1qfakecloseaddress',
      'synthetic-peer',
      'f8'.repeat(32),
    ])
      expect(serialized).not.toContain(secret);
  });

  it('rejects files that are not lncli output', () => {
    expect(lndJsonImporter.parse('{"payments": [').problems).toEqual([
      { row: 0, reason: expect.any(String) },
    ]);
    expect(lndJsonImporter.parse('{"macaroon": "0201"}').problems).toEqual([
      { row: 0, reason: expect.any(String) },
    ]);
    expect(lndJsonImporter.detect('date,id,type,amount_msat')).toBe(false);
  });
});
