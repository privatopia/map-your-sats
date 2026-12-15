import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash, type TxInput, type TxOutput } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import { importLightningEntries } from '../Lightning/ledger';
import { enableLightningHashTransfers, lightningTransferState } from '../Lightning/transfers';
import { parseWorkspace } from '../Persistence';
import { createWorkspace } from '../createWorkspace';
import { outpointReference } from '../entityReferences';
import { roundTripMarker, saveRoundTrip, setRoundTripOptions } from '../Annotations/roundTrips';
import { saveCounterparty, setCounterpartySelection } from '../Counterparties/counterparties';
import { setCounterpartyRamp } from '../Counterparties/rampProfiles';
import { walletTransactionCounterpartySubject } from '../Counterparties/walletCounterpartySubjects';
import type { LightningEntry, LightningRecords } from '../Lightning/lightningRecords';
import type { Wallet } from '../Wallets/wallets';
import type { Workspace } from '../workspace';
import { withCurrentTaxSources } from '../Trades/currentTaxSources';
import { countTradeForTax, taxConfirmationBlock } from '../Trades/taxSources';
import { blackBoxes } from '../Trades/blackBoxes';
import {
  rankLinkCandidates,
  searchLightningLinkCandidates,
  searchLinkCandidates,
} from './bridgeCandidates';
import { lightningEntriesToExplain, planLightningPools } from './lightningPools';
import { computeProvenance, type ProvenanceResult } from './provenance';
import { provenanceSourceNames } from './provenanceLabels';
import { setProvenanceClass } from './provenanceTags';

const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const addressOf = (n: number) => {
  const bytes = new Uint8Array(20);
  bytes[0] = n & 0xff;
  bytes[1] = (n >> 8) & 0xff;
  bytes[2] = 12;
  return bitcoinAddress.toBech32(bytes, 0, 'bc');
};
const output = (n: number, address: number, btc: number): TxOutput => ({
  n,
  value: btc,
  scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(address))) },
});
const outside = (n: number, btc: number): TxInput => ({
  txid: id(900 + n),
  vout: 0,
  prevout: { value: btc, scriptPubKey: output(0, 300 + n, btc).scriptPubKey },
});
const spend = (n: number, vout = 0): TxInput => ({ txid: id(n), vout });
const BASE_TIME = 1_700_000_000;
const blockTime = (height: number) => BASE_TIME + height * 600;
const tx = (n: number, vin: TxInput[], vout: TxOutput[], height: number): Transaction => ({
  txid: id(n),
  vin,
  vout,
  status: { kind: 'confirmed', blockHeight: height, blocktime: blockTime(height) },
});
const out = (n: number, vout = 0) => outpointReference(id(n), vout);
/** ISO time of a block height, plus seconds. */
const at = (height: number, seconds = 0) =>
  new Date((blockTime(height) + seconds) * 1000).toISOString();

const HOT: Wallet = {
  id: uuid(1),
  name: 'Hot',
  key: '',
  color: '#336699',
  scriptType: 'p2wpkh',
  addresses: [1, 2, 3, 4, 5, 6, 7, 8].map((address, index) => ({
    address: addressOf(address),
    scripthash: addressToScriptHash(addressOf(address), 'mainnet'),
    path: `account/0/${index}`,
    branch: 0,
    index,
  })),
};
const COLORS = { kyc: '#5d83d4', noKyc: '#a4c977' };
const COINBASE = uuid(201);
const ALPHA = uuid(202);
const BETA = uuid(203);
const ROBOSATS = uuid(204);
const SHOP = uuid(205);
const GAMMA = uuid(206);
const TAG = uuid(301);
const LINK = uuid(401);
const ALPHA_DEPOSIT = 60;
const SWAP_ADDRESS = 70;
const HASH = 'ab'.repeat(32);

function sender(workspace: Workspace, party: string, name: string, txid: string) {
  const subject = walletTransactionCounterpartySubject(workspace, HOT, txid, 'received');
  const known = workspace.counterparties?.definitions.some((item) => item.id === party);
  return known
    ? setCounterpartySelection(workspace, party, subject!, 'all')
    : saveCounterparty(workspace, { id: party, name }, subject);
}

function recipient(workspace: Workspace, party: string, name: string, txid: string) {
  const subject = walletTransactionCounterpartySubject(workspace, HOT, txid, 'sent')!;
  const known = workspace.counterparties?.definitions.some((item) => item.id === party);
  const saved = known ? workspace : saveCounterparty(workspace, { id: party, name });
  return setCounterpartySelection(saved, party, subject, 'all');
}

const ownAccount = (workspace: Workspace, party: string, name: string) => {
  const known = workspace.counterparties?.definitions.some((item) => item.id === party);
  const saved = known ? workspace : saveCounterparty(workspace, { id: party, name });
  return setCounterpartyRamp(saved, party, { rampKind: 'own-account' }, COLORS);
};

const classify = (workspace: Workspace, ids: string[], kind: 'kyc' | 'noKyc') =>
  setProvenanceClass(workspace, ids, kind, COLORS);

const entry = (
  entryId: string,
  time: string,
  msat: number,
  extra: Partial<LightningEntry> = {},
): LightningEntry => ({
  id: entryId,
  time,
  msat,
  feeMsat: 0,
  kind: msat < 0 ? 'payment' : 'receipt',
  ...extra,
});

/**
 * Coinbase (KYC) pays the hot wallet at height 100; the coin is deposited into Lightning
 * account Alpha at 101. Lightning account Beta pays the wallet at 110: a withdrawal. Alpha and
 * Beta have ledgers; `lightning` adds the records under test.
 */
function scenario(lightning?: (records: LightningRecords) => LightningRecords): Workspace {
  let workspace = createWorkspace('Lightning provenance', 'mainnet');
  workspace.wallets.definitions = [HOT];
  workspace.chainData.transactions = Object.fromEntries(
    [
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
      tx(2, [spend(1)], [output(0, ALPHA_DEPOSIT, 0.99)], 101),
      tx(3, [outside(3, 0.6)], [output(0, 2, 0.5)], 110),
    ].map((t) => [t.txid, t]),
  );
  workspace = sender(workspace, COINBASE, 'Coinbase', id(1));
  workspace = classify(workspace, [`party:${COINBASE}`], 'kyc');
  workspace = recipient(workspace, ALPHA, 'Alpha', id(2));
  workspace = ownAccount(workspace, ALPHA, 'Alpha');
  workspace = sender(workspace, BETA, 'Beta', id(3));
  workspace = ownAccount(workspace, BETA, 'Beta');
  workspace = saveCounterparty(workspace, { id: ROBOSATS, name: 'RoboSats' });
  workspace = classify(workspace, [`party:${ROBOSATS}`], 'noKyc');
  workspace = saveCounterparty(workspace, { id: SHOP, name: 'Shop' });
  const records: LightningRecords = {
    ledgers: [
      { counterpartyId: ALPHA, entries: [] },
      { counterpartyId: BETA, entries: [] },
    ],
  };
  if (lightning) workspace.lightning = lightning(records);
  return workspace;
}

const withEntries = (
  records: LightningRecords,
  account: string,
  entries: LightningEntry[],
): LightningRecords => ({
  ...records,
  ledgers: records.ledgers.map((ledger) =>
    ledger.counterpartyId === account
      ? { ...ledger, entries: [...ledger.entries, ...entries] }
      : ledger,
  ),
});

/** Alpha pays Beta 0.5 BTC over Lightning at height 105, with or without a shared hash. */
const transfer =
  (hash = true) =>
  (records: LightningRecords) =>
    withEntries(
      withEntries(records, ALPHA, [
        entry('a:pay', at(105), -50_000_000_000, hash ? { paymentHash: HASH } : {}),
      ]),
      BETA,
      [entry('b:recv', at(105, 30), 50_000_000_000, hash ? { paymentHash: HASH } : {})],
    );

const sources = (result: ProvenanceResult, outputId: string) => [
  ...(result.outputs.get(outputId)?.sourceIds ?? []),
];

/** Canonical text of a value: maps and sets keep their order, undefined stays visible. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === undefined) return '\u0000undefined';
    if (item instanceof Map) return { map: [...item] };
    if (item instanceof Set) return { set: [...item] };
    return item;
  });
}

const EUR_PER_BTC_CENTS = 5_000_000; // EUR 50,000
const withPrices = (workspace: Workspace): Workspace => ({
  ...workspace,
  view: {
    ...workspace.view,
    prices: {
      version: 1,
      series: [
        {
          currency: 'EUR',
          source: 'date-price',
          fetchedAt: '2024-01-01T00:00:00.000Z',
          points: [
            [blockTime(0), EUR_PER_BTC_CENTS],
            [blockTime(10_000), EUR_PER_BTC_CENTS],
          ],
        },
      ],
    },
  },
});

describe('tax confirmations on wallet transactions', () => {
  it('suspends a confirmation when a second wallet changes the amount derived from the transaction', () => {
    const w = scenario();
    const tradeId = uuid(550);
    w.chainData.transactions[id(1)] = tx(
      1,
      [outside(1, 1.1)],
      [output(0, 1, 1), output(1, 2, 0.09)],
      100,
    );
    const all = w.wallets;
    w.wallets = { ...all, definitions: [{ ...HOT, addresses: HOT.addresses.slice(0, 1) }] };
    w.trades = { entries: [{ id: tradeId, txid: id(1), kind: 'buy' }] };
    const confirmed = withCurrentTaxSources(countTradeForTax(w, tradeId));
    expect(confirmed.trades!.entries[0].source).toBe('tax-confirmed');
    const changed = withCurrentTaxSources({ ...confirmed, wallets: all });
    expect(changed.trades!.entries[0].source).toBeUndefined();
    const back = withCurrentTaxSources({ ...changed, wallets: w.wallets });
    expect(back.trades!.entries[0].source).toBe('tax-confirmed');
  });

  it('lets the user confirm a corrected manual amount after a mismatch', () => {
    const w = scenario();
    const tradeId = uuid(551);
    w.trades = { entries: [{ id: tradeId, txid: id(1), kind: 'buy', sats: 50000 }] };
    const invalid = withCurrentTaxSources(countTradeForTax(w, tradeId));
    const trade = invalid.trades!.entries[0];
    expect(trade.source).toBeUndefined();
    expect(taxConfirmationBlock(trade)).toBeUndefined();
    const corrected = { ...invalid, trades: { entries: [{ ...trade, sats: 100000000 }] } };
    expect(withCurrentTaxSources(corrected).trades!.entries[0].source).toBeUndefined();
    const confirmed = withCurrentTaxSources(countTradeForTax(corrected, tradeId));
    expect(confirmed.trades!.entries[0].source).toBe('tax-confirmed');
  });
});

describe('provenance without Lightning answers', () => {
  it('equals the result without Lightning records when ledgers hold no transfer or answer', () => {
    const plain = scenario();
    const withLedgers = scenario((records) =>
      withEntries(withEntries(records, ALPHA, [entry('a:pay', at(105), -50_000_000_000)]), BETA, [
        entry('b:recv', at(105, 30), 50_000_000_000),
      ]),
    );
    expect(canonical(computeProvenance(withLedgers))).toBe(canonical(computeProvenance(plain)));
  });

  it('leaves a withdrawal from an account nothing was paid into empty, as before', () => {
    const result = computeProvenance(scenario(transfer(false)));
    expect(sources(result, out(3))).toEqual([`party:${BETA}`]);
    expect(result.outputs.get(out(3))!.status).toBe('unknown');
    expect(result.bridges.get(id(3))!.emptyPoolIds).toEqual([BETA]);
    expect(result.lightning).toBeUndefined();
  });
});

describe('transfers between own accounts', () => {
  it('keeps v10 withdrawal provenance until review or new data on a participating ledger', () => {
    const original = scenario(transfer());
    // Parse the ledger migration independently of the synthetic wallet's derivation.
    const legacy = parseWorkspace({
      ...saveCounterparty(
        saveCounterparty(createWorkspace('Legacy', 'mainnet'), { id: ALPHA, name: 'Alpha' }),
        { id: BETA, name: 'Beta' },
      ),
      version: 10,
      lightning: original.lightning,
    });
    const workspace = { ...original, lightning: parseWorkspace(legacy).lightning };
    expect(lightningTransferState(workspace).pending).toHaveLength(1);
    const status = (w: Workspace) => computeProvenance(w).outputs.get(out(3))!.status;
    expect(status(workspace)).toBe('unknown');
    const duplicate = importLightningEntries(
      workspace,
      ALPHA,
      workspace.lightning!.ledgers[0].entries,
    );
    expect(status(duplicate.workspace)).toBe('unknown');
    const unrelated = importLightningEntries(workspace, SHOP, [entry('new', at(120), 123000)]);
    expect(status(unrelated.workspace)).toBe('unknown');
    const refreshed = importLightningEntries(workspace, ALPHA, [entry('new', at(120), 123000)]);
    expect(status(refreshed.workspace)).toBe('kyc');
    const reviewed = enableLightningHashTransfers(workspace);
    expect(status(reviewed)).toBe('kyc');
    expect(lightningTransferState(reviewed).pending).toEqual([]);
    expect(enableLightningHashTransfers(reviewed)).toBe(reviewed);
  });

  it('carries the paying account pool into the receiving one through a payment hash', () => {
    const result = computeProvenance(scenario(transfer()));
    expect(new Set(sources(result, out(3)))).toEqual(
      new Set([`party:${BETA}`, `party:${ALPHA}`, `party:${COINBASE}`]),
    );
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
    expect(result.bridges.get(id(3))!.emptyPoolIds).toEqual([]);
    expect(result.lightning!.transfers).toMatchObject([
      { derived: true, basis: 'payment-hash', fromAccountId: ALPHA, toAccountId: BETA },
    ]);
    expect(result.lightning!.entries.get(`${BETA}|b:recv`)).toMatchObject({
      role: 'transfer-in',
      status: 'kyc',
    });
    expect(result.sources.get(`party:${COINBASE}`)!.depositedOwnAccountIds).toEqual(
      [ALPHA, BETA].sort(),
    );
  });

  it('does not follow a payment-hash pair the user rejected', () => {
    const result = computeProvenance(
      scenario((records) => ({
        ...transfer()(records),
        transfers: [
          {
            id: uuid(501),
            from: { counterpartyId: ALPHA, entryId: 'a:pay' },
            to: { counterpartyId: BETA, entryId: 'b:recv' },
            basis: 'payment-hash',
            status: 'rejected',
          },
        ],
      })),
    );
    expect(sources(result, out(3))).toEqual([`party:${BETA}`]);
    expect(result.outputs.get(out(3))!.status).toBe('unknown');
  });

  it('follows a confirmed amount-and-time transfer without a hash', () => {
    const result = computeProvenance(
      scenario((records) => ({
        ...transfer(false)(records),
        transfers: [
          {
            id: uuid(502),
            from: { counterpartyId: ALPHA, entryId: 'a:pay' },
            to: { counterpartyId: BETA, entryId: 'b:recv' },
            basis: 'amount-time',
            status: 'confirmed',
          },
        ],
      })),
    );
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
    expect(result.lightning!.transfers).toMatchObject([
      { transferId: uuid(502), derived: false, basis: 'amount-time' },
    ]);
  });

  it('ignores a transfer received after the withdrawal', () => {
    const result = computeProvenance(
      scenario((records) =>
        withEntries(
          withEntries(records, ALPHA, [
            entry('a:pay', at(120), -50_000_000_000, { paymentHash: HASH }),
          ]),
          BETA,
          [entry('b:recv', at(120, 30), 50_000_000_000, { paymentHash: HASH })],
        ),
      ),
    );
    expect(sources(result, out(3))).toEqual([`party:${BETA}`]);
    expect(result.bridges.get(id(3))!.emptyPoolIds).toEqual([BETA]);
  });

  it('passes value along a chain of own accounts A -> C -> B and around a cycle', () => {
    let workspace = scenario();
    workspace = ownAccount(workspace, GAMMA, 'Gamma');
    workspace.lightning = {
      ledgers: [
        {
          counterpartyId: ALPHA,
          entries: [
            entry('a:1', at(104), -10_000_000_000, { paymentHash: 'a1'.repeat(32) }),
            entry('a:2', at(106, 60), 2_000_000_000, { paymentHash: 'a2'.repeat(32) }),
            entry('a:3', at(107), -1_000_000_000, { paymentHash: 'a3'.repeat(32) }),
          ],
        },
        {
          counterpartyId: GAMMA,
          entries: [
            entry('g:1', at(104, 30), 10_000_000_000, { paymentHash: 'a1'.repeat(32) }),
            entry('g:2', at(105), -9_000_000_000, { paymentHash: 'b1'.repeat(32) }),
          ],
        },
        {
          counterpartyId: BETA,
          entries: [
            entry('b:1', at(105, 30), 9_000_000_000, { paymentHash: 'b1'.repeat(32) }),
            entry('b:2', at(106), -2_000_000_000, { paymentHash: 'a2'.repeat(32) }),
            entry('b:3', at(107, 30), 1_000_000_000, { paymentHash: 'a3'.repeat(32) }),
          ],
        },
      ],
    };
    const result = computeProvenance(workspace);
    expect(new Set(sources(result, out(3)))).toEqual(
      new Set([`party:${BETA}`, `party:${GAMMA}`, `party:${ALPHA}`, `party:${COINBASE}`]),
    );
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
    expect(
      result.lightning!.transfers.map((edge) => [edge.fromAccountId, edge.toAccountId]),
    ).toEqual([
      [ALPHA, GAMMA],
      [GAMMA, BETA],
      [BETA, ALPHA],
      [ALPHA, BETA],
    ]);
  });

  it('mixes a KYC pool into the withdrawal of a noKYC account', () => {
    let workspace = scenario(transfer());
    workspace = classify(workspace, [`party:${BETA}`], 'noKyc');
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(3))!.status).toBe('mixed');
  });
});

describe('explained Lightning entries', () => {
  it('makes an explained receipt a source of the account', () => {
    const result = computeProvenance(
      scenario((records) => ({
        ...withEntries(records, BETA, [entry('b:robo', at(106), 20_000_000_000)]),
        explanations: [{ counterpartyId: BETA, entryId: 'b:robo', senderId: ROBOSATS }],
      })),
    );
    expect(new Set(sources(result, out(3)))).toEqual(
      new Set([`party:${BETA}`, `party:${ROBOSATS}`]),
    );
    expect(result.outputs.get(out(3))!.status).toBe('nokyc');
    expect(result.lightning!.entries.get(`${BETA}|b:robo`)).toMatchObject({
      role: 'explained-receipt',
      sourceIds: [`party:${ROBOSATS}`],
    });
    expect(result.lightning!.accounts.get(BETA)!.status).toBe('nokyc');
  });

  it('treats a sender that is an own account as a transfer from it', () => {
    const result = computeProvenance(
      scenario((records) => ({
        ...withEntries(records, BETA, [entry('b:own', at(106), 20_000_000_000)]),
        explanations: [{ counterpartyId: BETA, entryId: 'b:own', senderId: ALPHA }],
      })),
    );
    expect(sources(result, out(3))).toContain(`party:${COINBASE}`);
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
  });

  it('lets an explained payment reach its recipient, and one to an own account move value', () => {
    const result = computeProvenance(
      scenario((records) => ({
        ...withEntries(records, ALPHA, [
          entry('a:shop', at(106), -1_000_000_000),
          entry('a:beta', at(107), -2_000_000_000),
        ]),
        explanations: [
          { counterpartyId: ALPHA, entryId: 'a:shop', recipientId: SHOP },
          { counterpartyId: ALPHA, entryId: 'a:beta', recipientId: BETA },
        ],
      })),
    );
    expect(result.sources.get(`party:${COINBASE}`)!.reachedRecipientIds).toEqual([SHOP]);
    expect(result.recipients.get(SHOP)!.sourceIds).toContain(`party:${COINBASE}`);
    expect(result.lightning!.entries.get(`${ALPHA}|a:shop`)).toMatchObject({
      role: 'explained-payment',
      recipientIds: [SHOP],
      status: 'kyc',
    });
    expect(result.outputs.get(out(3))!.status).toBe('kyc');
  });

  it('lists unanswered receipts and payments and leaves out answered and transfer sides', () => {
    const workspace = scenario((records) => ({
      ...transfer()(
        withEntries(withEntries(records, BETA, [entry('b:robo', at(106), 20_000_000_000)]), ALPHA, [
          entry('a:open', at(108), -3_000_000_000),
        ]),
      ),
      explanations: [{ counterpartyId: BETA, entryId: 'b:robo', senderId: ROBOSATS }],
    }));
    const list = lightningEntriesToExplain(workspace);
    expect(
      [...list.entries.entries()].map(([account, items]) => [
        account,
        items.map((item) => item.entryId),
      ]),
    ).toEqual([[ALPHA, ['a:open']]]);
    expect(list.entries.get(ALPHA)![0]).toMatchObject({ direction: 'payment', sats: 3_000_000 });
  });
});

describe('small Lightning payments', () => {
  /** Beta receives 0.01 BTC from RoboSats (EUR 500) and `count` receipts of 10,000 sats
   * (EUR 5 each). */
  const smallScenario = (count: number, threshold: 0 | 100 = 100, prices = true) => {
    const workspace = scenario((records) => ({
      ...withEntries(records, BETA, [
        entry('b:robo', at(105), 1_000_000_000),
        ...Array.from({ length: count }, (_, index) =>
          entry(`b:small:${index}`, at(106, index), 10_000_000),
        ),
      ]),
      settings: { ignoreBelowEur: threshold },
      explanations: [{ counterpartyId: BETA, entryId: 'b:robo', senderId: ROBOSATS }],
    }));
    return prices ? withPrices(workspace) : workspace;
  };

  it('ignores small receipts below the guard: no source, no question', () => {
    const workspace = smallScenario(2);
    const result = computeProvenance(workspace);
    expect(new Set(sources(result, out(3)))).toEqual(
      new Set([`party:${BETA}`, `party:${ROBOSATS}`]),
    );
    expect(result.outputs.get(out(3))!.status).toBe('nokyc');
    expect(result.lightning!.accounts.get(BETA)!.smallPayments).toMatchObject({
      count: 2,
      receipts: 2,
      inSats: 20_000,
      guard: false,
    });
    expect(lightningEntriesToExplain(workspace).entries.size).toBe(0);
  });

  it('marks withdrawals once small receipts pass 5 % of what entered', () => {
    const result = computeProvenance(smallScenario(10));
    expect(sources(result, out(3))).toContain(`small:${BETA}`);
    expect(result.sources.get(`small:${BETA}`)!.kind).toBe('small-receipts');
    expect(result.outputs.get(out(3))!.status).toBe('nokyc+unknown');
    expect(result.lightning!.accounts.get(BETA)!.smallPayments!.guard).toBe(true);
    expect(provenanceSourceNames(sources(result, out(3)), result.sources)).toContain(
      'small Lightning receipts',
    );
  });

  it('shows the small payments and the class they leave on the black box', () => {
    const workspace = smallScenario(10);
    const result = computeProvenance(workspace);
    const box = blackBoxes(workspace, [], result).find((item) => item.counterpartyId === BETA)!;
    expect(box.smallPayments).toMatchObject({ count: 10, inSats: 100_000, guard: true });
    expect(box.status).toBe('nokyc+unknown');
    // Ignored entries still count in the balance: 1,000,000 + 10 x 10,000 sats in, 0.5 BTC out.
    expect(box.movements.filter((move) => move.kind === 'received-inside')).toHaveLength(11);
  });

  it('asks about every receipt when the threshold is off or no price is known', () => {
    for (const workspace of [smallScenario(10, 0), smallScenario(10, 100, false)]) {
      const result = computeProvenance(workspace);
      expect(sources(result, out(3))).not.toContain(`small:${BETA}`);
      expect(result.lightning!.accounts.get(BETA)!.smallPayments).toBeUndefined();
      expect(lightningEntriesToExplain(workspace).entries.get(BETA)).toHaveLength(10);
    }
    expect(lightningEntriesToExplain(smallScenario(1, 100, false)).missingPrices).toBe(true);
  });
});

/** Coinbase pays the wallet at 100; the coin goes to a swap at 200 and comes back weeks later at
 * 3,000. */
function roundTripScenario(): Workspace {
  let workspace = createWorkspace('Round trip', 'mainnet');
  workspace.wallets.definitions = [HOT];
  workspace.chainData.transactions = Object.fromEntries(
    [
      tx(1, [outside(1, 1.1)], [output(0, 1, 1)], 100),
      tx(5, [spend(1)], [output(0, SWAP_ADDRESS, 0.99)], 200),
      tx(6, [outside(6, 1)], [output(0, 3, 0.8)], 3000),
    ].map((t) => [t.txid, t]),
  );
  workspace = sender(workspace, COINBASE, 'Coinbase', id(1));
  workspace = classify(workspace, [`party:${COINBASE}`], 'kyc');
  workspace.annotations.tags = [
    ...(workspace.annotations.tags ?? []),
    { id: TAG, name: 'Via Monero', color: '#9467bd', nodeIds: [] },
  ];
  return workspace;
}

describe('round trips', () => {
  it('inherits through Monero with a visible marker by default', () => {
    const workspace = saveRoundTrip(roundTripScenario(), {
      id: LINK,
      outflowOutputIds: [out(5)],
      inflowTransactionIds: [id(6)],
      medium: 'monero',
    });
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(6))!.status).toBe('kyc');
    expect(sources(result, out(6))).toContain(`party:${COINBASE}`);
    expect(result.bridges.get(id(6))).toMatchObject({ kind: 'link', medium: 'monero' });
    expect(roundTripMarker(workspace.annotations.bridges![0])).toBe('via Monero');
    expect(result.worklists.outflows).toEqual([]);
  });

  it('adds the chosen tag on top of what the inflow inherits', () => {
    const workspace = saveRoundTrip(roundTripScenario(), {
      id: LINK,
      outflowOutputIds: [out(5)],
      inflowTransactionIds: [id(6)],
      medium: 'monero',
      tagId: TAG,
    });
    const result = computeProvenance(workspace);
    expect(result.outputs.get(out(6))!.tags).toContain('Via Monero');
    expect(result.outputs.get(out(6))!.status).toBe('kyc');
    expect(result.bridges.get(id(6))!.tagId).toBe(TAG);
  });

  it('leaves the inflow fresh when the link does not inherit', () => {
    const workspace = setRoundTripOptions(
      saveRoundTrip(roundTripScenario(), {
        id: LINK,
        outflowOutputIds: [out(5)],
        inflowTransactionIds: [id(6)],
        medium: 'monero',
      }),
      LINK,
      { inherit: false },
    );
    const result = computeProvenance(workspace);
    expect(result.bridges.has(id(6))).toBe(false);
    expect(result.outputs.get(out(6))!.status).toBe('unknown');
    expect(result.worklists.inflows.map((row) => row.transactionId)).toContain(id(6));
    // The payment still needs no recipient: it went into the round trip.
    expect(result.worklists.outflows).toEqual([]);
    expect(
      result.transactions.get(id(5))!.externalOutputs.find((o) => o.outputId === out(5))!.bridged,
    ).toBe('link');
  });

  it('finds an outflow weeks before the inflow by search, which the 48-hour ranking misses', () => {
    const workspace = roundTripScenario();
    const result = computeProvenance(workspace);
    expect(rankLinkCandidates(result, workspace.chainData.transactions, id(6))).toEqual([]);
    const found = searchLinkCandidates(result, workspace.chainData.transactions, {
      text: id(5),
      beforeTransactionId: id(6),
    });
    expect(found.map((item) => item.outputId)).toEqual([out(5)]);
    expect(found[0]).toMatchObject({ valueSats: 99_000_000, time: blockTime(200), linked: false });
    expect(
      searchLinkCandidates(result, workspace.chainData.transactions, {
        minSats: 100_000_000,
      }),
    ).toEqual([]);
    expect(
      searchLinkCandidates(result, workspace.chainData.transactions, {
        from: blockTime(150),
        until: blockTime(250),
      }).map((item) => item.outputId),
    ).toEqual([out(5)]);
  });
});

describe('Lightning sides of links', () => {
  it('lets a chain inflow inherit what a Lightning payment carried', () => {
    let workspace = scenario(transfer(false));
    workspace.chainData.transactions[id(6)] = tx(6, [outside(6, 1)], [output(0, 3, 0.45)], 300);
    workspace = saveRoundTrip(workspace, {
      id: LINK,
      outflowEntries: [{ counterpartyId: ALPHA, entryId: 'a:pay' }],
      inflowTransactionIds: [id(6)],
      medium: 'ecash',
    });
    const result = computeProvenance(workspace);
    expect(new Set(sources(result, out(6)))).toEqual(
      new Set([`party:${ALPHA}`, `party:${COINBASE}`]),
    );
    expect(result.outputs.get(out(6))!.status).toBe('kyc');
    expect(lightningEntriesToExplain(workspace).entries.get(ALPHA)).toBeUndefined();
  });

  it('brings a chain outflow into an account through a linked Lightning receipt', () => {
    let workspace = roundTripScenario();
    workspace.chainData.transactions[id(7)] = tx(7, [outside(7, 1)], [output(0, 4, 0.5)], 3100);
    workspace = sender(workspace, BETA, 'Beta', id(7));
    workspace = ownAccount(workspace, BETA, 'Beta');
    workspace.lightning = {
      ledgers: [{ counterpartyId: BETA, entries: [entry('b:back', at(2900), 90_000_000_000)] }],
    };
    workspace = saveRoundTrip(workspace, {
      id: LINK,
      outflowOutputIds: [out(5)],
      inflowEntries: [{ counterpartyId: BETA, entryId: 'b:back' }],
      medium: 'monero',
    });
    const result = computeProvenance(workspace);
    expect(sources(result, out(7))).toContain(`party:${COINBASE}`);
    expect(result.outputs.get(out(7))!.status).toBe('kyc');
    expect(result.lightning!.entries.get(`${BETA}|b:back`)).toMatchObject({
      role: 'linked-receipt',
      bridgeId: LINK,
    });
    expect(planLightningPools(workspace).answered.has(`${BETA}|b:back`)).toBe(true);
  });

  it('searches Lightning payments for the outgoing side', () => {
    const workspace = scenario(transfer(false));
    expect(
      searchLightningLinkCandidates(workspace, 'payment', { minSats: 1_000 }).map(
        (item) => item.entryId,
      ),
    ).toEqual(['a:pay']);
    expect(
      searchLightningLinkCandidates(workspace, 'receipt', {}).map((item) => item.entryId),
    ).toEqual(['b:recv']);
  });
});
