import { address as bitcoinAddress } from 'bitcoinjs-lib';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { addressToScriptHash } from '../../Bitcoin';
import type { Transaction } from '../../ChainData';
import { removeRoundTrip, saveRoundTrip } from '../Annotations/roundTrips';
import { createWorkspace } from '../createWorkspace';
import type {
  OutputProvenance,
  ProvenanceResult,
  TransactionProvenance,
} from '../Provenance/provenance';
import { computeProvenance } from '../Provenance/provenance';
import type { PricePoint, PriceSeries } from '../Trades/prices/priceSeries';
import type { Wallet } from '../Wallets/wallets';
import {
  checkDepositSplit,
  collectMatchCandidates,
  MATCH_SCORE,
  matchCandidateKey,
  matchFiatPayment,
  matchFiatPayments,
  type CandidateShape,
  type FiatPaymentInput,
  type MatchCandidate,
  type MatchCandidateRef,
  type MatchCandidateWorkspace,
} from './matching';
import {
  effectivePremiumBand,
  PLATFORM_PROFILES,
  platformProfilesFor,
  settlementWindowHours,
} from './platformProfiles';

// Synthetic data only: zero-padded txids, generated addresses, a flat price of EUR 50,000.
const id = (n: number) => n.toString(16).padStart(64, '0');
const uuid = (n: number) => `10000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const HOUR = 3_600_000;
const PAID_AT = Date.parse('2026-05-03T08:00:00Z');
const PRICE_CENTS = 5_000_000;

function flatSeries(currency: PriceSeries['currency'] = 'EUR'): PriceSeries {
  const points: PricePoint[] = [];
  const from = Date.parse('2026-04-20T00:00:00Z') / 1000;
  for (let hour = 0; hour < 30 * 24; hour++) points.push([from + hour * 3600, PRICE_CENTS]);
  return { currency, source: 'date-price', fetchedAt: '2026-05-21T00:00:00Z', points };
}
const PRICES = { prices: flatSeries() };

/** EUR 500 at EUR 50,000 buys exactly 1,000,000 sats. */
function payment(overrides: Partial<FiatPaymentInput> = {}): FiatPaymentInput {
  return {
    id: uuid(1),
    date: new Date(PAID_AT).toISOString(),
    amount: 500,
    currency: 'EUR',
    direction: 'paid',
    status: 'open',
    ...overrides,
  };
}

const NO_SHAPE: CandidateShape = {
  inputCount: 1,
  witnessScriptInputs: 0,
  scriptHashInputs: 0,
  taprootInputs: 0,
  unresolvedInputs: 0,
  outputCount: 2,
  escrowOutputs: 0,
};
const ESCROW_RELEASE: CandidateShape = { ...NO_SHAPE, witnessScriptInputs: 1 };

function candidate(
  n: number,
  sats: number,
  hours: number,
  overrides: Partial<MatchCandidate> & { kind?: MatchCandidateRef['kind'] } = {},
): MatchCandidate {
  const { kind = 'bitcoin', ...rest } = overrides;
  const ref: MatchCandidateRef =
    kind === 'lightning'
      ? { kind, counterpartyId: uuid(900), entryId: `entry-${n}` }
      : { kind, txid: id(n) };
  return {
    key: matchCandidateKey(ref),
    ref,
    direction: 'in',
    time: PAID_AT + hours * HOUR,
    sats,
    counterpartyIds: [],
    ...(kind === 'bitcoin' ? { shape: NO_SHAPE } : {}),
    ...rest,
  };
}

const factorIds = (match: { factors: readonly { id: string }[] }) =>
  match.factors.map((factor) => factor.id);

describe('platform profiles', () => {
  it('maps platform names, with plain Bisq trying both protocols', () => {
    expect(platformProfilesFor('Peach').map((p) => p.id)).toEqual(['peach']);
    expect(platformProfilesFor('Bisq').map((p) => p.id)).toEqual(['bisq-1', 'bisq-easy']);
    expect(platformProfilesFor('Bisq Easy').map((p) => p.id)).toEqual(['bisq-easy']);
    expect(platformProfilesFor('bisq 1').map((p) => p.id)).toEqual(['bisq-1']);
    expect(platformProfilesFor('Hodl Hodl').map((p) => p.id)).toEqual(['hodlhodl']);
    expect(platformProfilesFor(undefined).map((p) => p.id)).toEqual(['unknown']);
    expect(platformProfilesFor('Some shop').map((p) => p.id)).toEqual(['unknown']);
  });

  it('widens the premium band by fees and windows by platform', () => {
    const peach = PLATFORM_PROFILES.peach;
    expect(effectivePremiumBand(peach, peach.variants[0], 'paid')).toEqual({ min: 2, max: 15 });
    expect(effectivePremiumBand(peach, peach.variants[0], 'received')).toEqual({
      min: -3,
      max: 10,
    });
    expect(PLATFORM_PROFILES['bisq-easy'].windowHours.max).toBe(8 * 24);
    expect(PLATFORM_PROFILES['bisq-1'].windowHours.max).toBeGreaterThanOrEqual(6 * 24);
    expect(settlementWindowHours(peach, 'received')).toEqual({ min: -72, max: 24 });
    // No platform pays a buyer in L-BTC.
    for (const profile of Object.values(PLATFORM_PROFILES))
      expect(profile.variants.every((variant) => variant.rail !== ('liquid' as string))).toBe(true);
  });
});

describe('matchFiatPayment: scoring factors', () => {
  it('scores a Peach escrow release with every factor named', () => {
    const result = matchFiatPayment(
      payment({ platform: 'Peach' }),
      [candidate(1, 960_000, 6, { shape: ESCROW_RELEASE })],
      PRICES,
    );
    expect(result.status).toBe('scored');
    expect(result.price).toEqual({ cents: PRICE_CENTS, resolution: 'hourly' });
    expect(result.platforms).toEqual(['peach']);
    const [match] = result.candidates;
    expect(factorIds(match)).toEqual([
      'premium-inside',
      'in-window',
      'quick',
      'escrow-input',
      'round-amount',
      'only-candidate',
    ]);
    expect(match.logOdds).toBeCloseTo(-1 + 2.5 + 1 + 0.5 + 1.5 + 0.3 + 1);
    expect(match.score).toBeGreaterThan(0.99);
    expect(match.premiumPercent).toBeCloseTo(4.1667, 3);
    expect(match.band).toEqual({ min: 2, max: 15 });
    expect(match.marketSats).toBe(1_000_000);
    expect(match.tradeSats).toBe(960_000);
    expect(match.differenceSats).toBe(-40_000);
    expect(match.delayMs).toBe(6 * HOUR);
    expect(match.factors[0].label).toBe('Premium 4.2 %, inside the Peach band (2 to 15 %)');
    expect(match.factors[1].label).toBe('Arrived 6 h after the payment, inside the Peach window');
  });

  it('keeps the premium edges: inside, near, and excluded beyond the margin', () => {
    const peach = payment({ platform: 'Peach' });
    const at = (sats: number) => matchFiatPayment(peach, [candidate(1, sats, 6)], PRICES);
    // Exactly 2 % (the lower edge, Peach fee included).
    expect(factorIds(at(980_392).candidates[0])).toContain('premium-inside');
    // 15 % upper edge.
    expect(factorIds(at(869_566).candidates[0])).toContain('premium-inside');
    // -0.5 %: 2.5 points below the band, inside the 3-point margin.
    expect(factorIds(at(1_005_025).candidates[0])).toContain('premium-near');
    // -2 %: 4 points below the band.
    expect(at(1_020_408).candidates).toEqual([]);
    // 18.5 %: 3.5 points above.
    expect(at(843_882).candidates).toEqual([]);
  });

  it('keeps the arrival inside the platform window', () => {
    const peach = payment({ platform: 'Peach' });
    const at = (hours: number) => matchFiatPayment(peach, [candidate(1, 960_000, hours)], PRICES);
    expect(at(47).candidates).toHaveLength(1);
    expect(factorIds(at(47).candidates[0])).not.toContain('quick');
    expect(at(49).candidates).toEqual([]);
    expect(at(-11).candidates).toHaveLength(1);
    expect(at(-13).candidates).toEqual([]);
    // Bisq Easy allows a slow bank rail of up to 8 days.
    const easy = payment({ platform: 'Bisq Easy' });
    expect(matchFiatPayment(easy, [candidate(1, 980_000, 7 * 24)], PRICES).candidates).toHaveLength(
      1,
    );
    expect(matchFiatPayment(easy, [candidate(1, 980_000, 8 * 24 + 1)], PRICES).candidates).toEqual(
      [],
    );
  });

  it('subtracts the buyer security deposit a Bisq 1 payout returns', () => {
    // Trade 970,874 sats at a 3 % premium, plus the usual 15 % deposit.
    const result = matchFiatPayment(
      payment({ platform: 'Bisq 1' }),
      [candidate(1, 970_874 + 145_631, 30, { shape: ESCROW_RELEASE })],
      PRICES,
    );
    const [match] = result.candidates;
    expect(match.platform).toBe('bisq-1');
    expect(match.tradeSats).toBe(970_874);
    expect(match.depositSats).toBe(145_631);
    expect(match.premiumPercent).toBeCloseTo(3, 2);
    expect(factorIds(match)).toContain('premium-inside');
    expect(factorIds(match)).toContain('escrow-input');
    expect(factorIds(match)).not.toContain('deposit-unusual');
  });

  it('checks both Bisq deposit limits in whole sats and respects the minimum for small trades', () => {
    const check = (trade: number, deposit: number) => {
      const [match] = matchFiatPayment(
        payment({ platform: 'Bisq 1', amount: trade / 2000 }),
        [candidate(1, trade + deposit, 2)],
        PRICES,
      ).candidates;
      return checkDepositSplit(match, trade)?.depositFits;
    };
    expect(check(1_000_000, 149_999)).toBe(false);
    expect(check(1_000_000, 150_000)).toBe(true);
    expect(check(1_000_000, 500_000)).toBe(true);
    expect(check(1_000_000, 500_001)).toBe(false);
    expect(check(50_000, 30_000)).toBe(true);
    expect(check(50_000, 29_999)).toBe(false);
  });

  it('bounds a mixed seller’s unknown fee by the profile and never lowers the deposit floor', () => {
    const check = (total: number) => {
      const [match] = matchFiatPayment(
        payment({ platform: 'Bisq 1', direction: 'received' }),
        [candidate(1, total, 2, { direction: 'out' })],
        PRICES,
      ).candidates;
      return checkDepositSplit(match, 1_000_000, { transactionFeeSats: undefined });
    };
    expect(check(1_505_000)).toMatchObject({
      depositFits: true,
      minDepositSats: 500_000,
      maxDepositSats: 500_000,
    });
    expect(check(1_505_001)?.depositFits).toBe(false);
    expect(check(1_149_999)?.depositFits).toBe(false);
  });

  it('uses the price resolution and sale fees of the scored match for the typed premium', () => {
    const check = (direction: 'paid' | 'received', date?: string) => {
      const [match] = matchFiatPayment(
        payment({ platform: 'Bisq 1', direction, ...(date && { date }) }),
        [candidate(1, 1_116_000, 2, { direction: direction === 'paid' ? 'in' : 'out' })],
        PRICES,
      ).candidates;
      return (sats: number) => checkDepositSplit(match, sats)?.premiumFits;
    };
    // 15.21 % fits the buyer's 15.5 % ceiling, but exceeds the seller's 15 %.
    expect(check('paid')(868_000)).toBe(true);
    expect(check('received')(868_000)).toBe(false);
    // 16.28 % is only in range with the additional date-only margin.
    expect(check('paid')(860_000)).toBe(false);
    expect(check('paid', '2026-05-03')(860_000)).toBe(true);
  });

  it('assumes a larger Bisq 1 deposit only with a mark', () => {
    // A 3 % trade with a 30 % deposit: at the usual 15 % the premium would be -8.9 %. The
    // engine takes the deposit closest to the usual one that fits the band, here its -2 % edge.
    const result = matchFiatPayment(
      payment({ platform: 'Bisq 1' }),
      [candidate(1, 970_874 + 291_262, 30)],
      PRICES,
    );
    const [match] = result.candidates;
    expect(factorIds(match)).toEqual(expect.arrayContaining(['premium-inside', 'deposit-unusual']));
    expect(match.factors.find((factor) => factor.id === 'deposit-unusual')!.logOdds).toBe(
      MATCH_SCORE['deposit-unusual'],
    );
    expect(match.depositSats! + match.tradeSats).toBe(970_874 + 291_262);
    expect(match.premiumPercent).toBeCloseTo(-2, 6);
  });

  it('tries Bisq 1 and Bisq Easy for a plain "Bisq" payment', () => {
    const result = matchFiatPayment(
      payment({ platform: 'Bisq' }),
      [candidate(1, 970_874, 30)],
      PRICES,
    );
    expect(result.platforms).toEqual(['bisq-1', 'bisq-easy']);
    expect(result.candidates[0].platform).toBe('bisq-easy');
    expect(result.candidates[0].depositSats).toBeUndefined();
    expect(result.candidates[0].premiumPercent).toBeCloseTo(3, 2);
  });

  it('prefers a Lightning receipt for RoboSats and never counts a plain on-chain payout against', () => {
    const result = matchFiatPayment(
      payment({ platform: 'RoboSats' }),
      [candidate(1, 998_004, 2, { kind: 'lightning' }), candidate(2, 998_004, 2)],
      PRICES,
    );
    const [first, second] = result.candidates;
    expect(first.candidate.ref.kind).toBe('lightning');
    expect(first.variant).toBe('lightning');
    expect(factorIds(first)).toContain('lightning-rail');
    expect(second.variant).toBe('on-chain');
    expect(
      second.factors.filter((factor) => factor.logOdds < 0).map((factor) => factor.id),
    ).toEqual(['several-candidates']);
    expect(first.logOdds - second.logOdds).toBeCloseTo(PLATFORM_PROFILES.robosats.shape.lightning!);
  });

  it('accepts a RoboSats on-chain payout reduced by its swap fee', () => {
    // 15 % effective premium: past the RoboSats premium and its margin, inside only because
    // the on-chain band adds the swap and mining fee.
    const result = matchFiatPayment(
      payment({ platform: 'RoboSats' }),
      [candidate(1, 869_566, 2)],
      PRICES,
    );
    expect(result.candidates[0].variant).toBe('on-chain');
    expect(factorIds(result.candidates[0])).toContain('premium-inside');
  });

  it('marks a rail the platform does not use', () => {
    const result = matchFiatPayment(
      payment({ platform: 'Peach' }),
      [candidate(1, 960_000, 6, { kind: 'lightning' })],
      PRICES,
    );
    expect(factorIds(result.candidates[0])).toContain('rail-unusual');
    expect(factorIds(result.candidates[0])).not.toContain('lightning-rail');
  });

  it('keeps an L-BTC inflow as a low-prior candidate only', () => {
    const result = matchFiatPayment(
      payment({ platform: 'Peach' }),
      [candidate(1, 960_000, 6, { kind: 'liquid' }), candidate(2, 960_000, 6)],
      PRICES,
    );
    const [first, second] = result.candidates;
    expect(first.candidate.ref.kind).toBe('bitcoin');
    expect(second.candidate.ref.kind).toBe('liquid');
    expect(factorIds(second)).toContain('liquid');
    expect(first.logOdds - second.logOdds).toBeCloseTo(-MATCH_SCORE.liquid);
  });

  it('shares the weight between several candidates and lists at most five', () => {
    const candidates = [1, 2, 3, 4, 5, 6, 7].map((n) => candidate(n, 960_000, n));
    const result = matchFiatPayment(payment({ platform: 'Peach' }), candidates, PRICES);
    expect(result.candidateCount).toBe(7);
    expect(result.candidates).toHaveLength(5);
    const several = result.candidates[0].factors.find(
      (factor) => factor.id === 'several-candidates',
    )!;
    expect(several.logOdds).toBeCloseTo(-Math.min(Math.log(7), MATCH_SCORE.maxSharePenalty));
    // Equal scores: the quickest arrival first.
    expect(result.candidates.map((match) => match.candidate.key)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `btc:${id(n)}`),
    );
  });

  it('marks one inflow that two payments compete for', () => {
    const first = payment({ id: uuid(1), platform: 'Peach' });
    const second = payment({
      id: uuid(2),
      platform: 'Peach',
      date: new Date(PAID_AT + HOUR).toISOString(),
    });
    const [a, b] = matchFiatPayments([first, second], [candidate(1, 960_000, 6)], PRICES);
    expect(a.candidates[0].competingPaymentIds).toEqual([uuid(2)]);
    expect(b.candidates[0].competingPaymentIds).toEqual([uuid(1)]);
    const contested = a.candidates[0].factors.find((factor) => factor.id === 'contested')!;
    expect(contested.logOdds).toBeCloseTo(-Math.log(2));
    const alone = matchFiatPayment(first, [candidate(1, 960_000, 6)], PRICES);
    expect(alone.candidates[0].logOdds - a.candidates[0].logOdds).toBeCloseTo(Math.log(2));
  });

  it('leaves out rejected candidates and those with another sender', () => {
    const rejected = matchFiatPayment(
      payment({ platform: 'Peach', rejectedCandidates: [`btc:${id(1)}`] }),
      [candidate(1, 960_000, 6)],
      PRICES,
    );
    expect(rejected.candidates).toEqual([]);
    const assigned = candidate(1, 960_000, 6, { counterpartyIds: [uuid(5)] });
    expect(matchFiatPayment(payment(), [assigned], PRICES).candidates).toHaveLength(1);
    expect(
      matchFiatPayment(payment({ counterpartyId: uuid(6) }), [assigned], PRICES).candidates,
    ).toEqual([]);
    const several = { ...assigned, counterpartyIds: [uuid(6), uuid(5)] };
    expect(
      matchFiatPayment(payment({ counterpartyId: uuid(5) }), [several], PRICES).candidates,
    ).toHaveLength(1);
    const same = matchFiatPayment(payment({ counterpartyId: uuid(5) }), [assigned], PRICES);
    expect(factorIds(same.candidates[0])).toContain('same-counterparty');
  });

  it('takes the platform from the payment counterparty', () => {
    const result = matchFiatPayment(payment({ counterpartyId: uuid(7) }), [], {
      ...PRICES,
      counterparties: [{ id: uuid(7), platform: 'RoboSats' }],
    });
    expect(result.platforms).toEqual(['robosats']);
  });

  it('matches a sale with outgoing bitcoin sent before the fiat arrived', () => {
    const result = matchFiatPayment(
      payment({ direction: 'received' }),
      [
        candidate(1, 990_000, -48, { direction: 'out', shape: { ...NO_SHAPE, escrowOutputs: 1 } }),
        candidate(2, 990_000, -48),
      ],
      PRICES,
    );
    expect(result.candidates).toHaveLength(1);
    const [match] = result.candidates;
    expect(match.candidate.direction).toBe('out');
    expect(match.premiumPercent).toBeCloseTo(1.0101, 3);
    expect(match.platform).toBe('unknown');
    expect(match.band).toEqual({ min: -8, max: 20 });
    expect(match.factors[1].label).toBe(
      'Sent 2 days before the payment, inside the Unknown platform window',
    );
  });

  it('reads a date-only payment as its whole day, with a wider premium margin', () => {
    // -1.25 %: 3.25 points below the Peach band.
    const arrival = Date.parse('2026-05-04T08:00:00Z');
    const late = candidate(1, 1_012_658, (arrival - PAID_AT) / HOUR);
    const dated = matchFiatPayment(
      payment({ platform: 'Peach', date: '2026-05-03' }),
      [late],
      PRICES,
    );
    expect(dated.candidates).toHaveLength(1);
    expect(factorIds(dated.candidates[0])).toContain('premium-near');
    // From the start of 3 May in Berlin (22:00 UTC the day before).
    expect(dated.candidates[0].delayMs).toBe(arrival - Date.parse('2026-05-02T22:00:00Z'));
    expect(dated.candidates[0].factors[1].label).toBe(
      'Arrived 1 day after the payment day, inside the Peach window',
    );
    const timed = matchFiatPayment(
      payment({ platform: 'Peach', date: '2026-05-03T12:00:00+02:00' }),
      [late],
      PRICES,
    );
    expect(timed.candidates).toEqual([]);
  });

  it('says "no price" instead of guessing, and scores nothing', () => {
    const one = [candidate(1, 960_000, 6)];
    expect(matchFiatPayment(payment(), one, { prices: undefined })).toMatchObject({
      status: 'no-price',
      noPrice: 'no-series',
      candidates: [],
    });
    expect(matchFiatPayment(payment(), one, { prices: [flatSeries('USD')] })).toMatchObject({
      status: 'no-price',
      noPrice: 'no-series',
    });
    expect(matchFiatPayment(payment({ date: '2026-01-03T08:00:00Z' }), one, PRICES)).toMatchObject({
      status: 'no-price',
      noPrice: 'not-covered',
      candidates: [],
    });
    expect(
      matchFiatPayment(payment({ currency: 'USD' }), one, {
        prices: [flatSeries(), flatSeries('USD')],
      }).status,
    ).toBe('scored');
  });

  it('lists nothing for a matched or dismissed payment', () => {
    const one = [candidate(1, 960_000, 6)];
    expect(matchFiatPayment(payment({ status: 'matched' }), one, PRICES).status).toBe('closed');
    expect(matchFiatPayment(payment({ status: 'dismissed' }), one, PRICES).candidates).toEqual([]);
    expect(matchFiatPayment(payment({ date: 'yesterday' }), one, PRICES).status).toBe('invalid');
  });
});

// ---- Candidates from a workspace ---------------------------------------------------------------

function transactionProvenance(
  txid: string,
  kind: TransactionProvenance['kind'],
  extra: Partial<TransactionProvenance> = {},
): TransactionProvenance {
  return {
    transactionId: txid,
    kind,
    mempool: false,
    coinbase: false,
    inputWalletIds: [],
    outputWalletIds: [],
    ownInputIds: [],
    ownOutputIds: [],
    foreignInputIds: [],
    unknownInputCount: 0,
    externalOutputs: [],
    senderSourceIds: [],
    assignedSenderIds: [],
    recipientIds: [],
    likelyCoinJoin: false,
    incomplete: false,
    ...extra,
  };
}

function ownOutput(txid: string, vout: number, valueSats: number): [string, OutputProvenance] {
  const outputId = `out:${txid}:${vout}`;
  return [
    outputId,
    {
      outputId,
      transactionId: txid,
      vout,
      walletIds: [uuid(1)],
      valueSats,
      sourceIds: [],
      tags: [],
      status: 'unknown',
      kyc: false,
      noKyc: false,
      unclassified: true,
      incomplete: false,
    },
  ];
}

const confirmedAt = (seconds: number) => ({
  kind: 'confirmed' as const,
  blockHeight: 100,
  blocktime: seconds,
});

describe('collectMatchCandidates', () => {
  const at = Math.floor(PAID_AT / 1000);
  const txs: Record<string, Transaction> = Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((n) => [
      id(n),
      { txid: id(n), vin: [], vout: [], status: confirmedAt(at + n * 60) },
    ]),
  );
  const liquidTxs = Object.fromEntries(
    [11, 12, 13].map((n) => [
      id(n),
      { txid: id(n), vin: [], vout: [], status: confirmedAt(at + n * 60) },
    ]),
  );
  const workspace: MatchCandidateWorkspace = {
    network: 'mainnet',
    chainData: { transactions: txs, liquid: { network: 'liquid', transactions: liquidTxs } },
    trades: { entries: [{ id: uuid(50), txid: id(2) }] },
    lightning: {
      ledgers: [
        {
          counterpartyId: uuid(60),
          entries: [
            {
              id: 'r1',
              time: '2026-05-03T09:00:00Z',
              msat: 950_000_400,
              feeMsat: 0,
              kind: 'receipt',
            },
            {
              id: 'p1',
              time: '2026-05-03T10:00:00Z',
              msat: -20_000_000,
              feeMsat: 1_000,
              kind: 'payment',
            },
            // A transfer between own accounts: never a candidate.
            {
              id: 'p2',
              time: '2026-05-03T11:00:00Z',
              msat: -5_000_000,
              feeMsat: 0,
              kind: 'payment',
              paymentHash: 'a'.repeat(64),
            },
            {
              id: 'o1',
              time: '2026-05-03T12:00:00Z',
              msat: 3_000_000,
              feeMsat: 0,
              kind: 'channel-close',
            },
          ],
        },
        {
          counterpartyId: uuid(61),
          entries: [
            {
              id: 'r2',
              time: '2026-05-03T11:00:01Z',
              msat: 5_000_000,
              feeMsat: 0,
              kind: 'receipt',
              paymentHash: 'a'.repeat(64),
            },
          ],
        },
      ],
    },
  };
  const outputs = new Map([
    ownOutput(id(1), 0, 960_000),
    ownOutput(id(2), 0, 500_000),
    ownOutput(id(3), 0, 400_000),
    ownOutput(id(4), 0, 300_000),
    ownOutput(id(11), 0, 200_000),
    ownOutput(id(12), 0, 100_000),
  ]);
  const transactions = new Map<string, TransactionProvenance>([
    [id(1), transactionProvenance(id(1), 'inflow', { ownOutputIds: [`out:${id(1)}:0`] })],
    // Recorded by a trade already.
    [id(2), transactionProvenance(id(2), 'inflow', { ownOutputIds: [`out:${id(2)}:0`] })],
    // Inherited through an own account.
    [id(3), transactionProvenance(id(3), 'inflow', { ownOutputIds: [`out:${id(3)}:0`] })],
    // A CoinJoin.
    [
      id(4),
      transactionProvenance(id(4), 'inflow', {
        ownOutputIds: [`out:${id(4)}:0`],
        likelyCoinJoin: true,
      }),
    ],
    [
      id(5),
      transactionProvenance(id(5), 'outflow', {
        externalOutputs: [
          {
            outputId: `out:${id(5)}:0`,
            vout: 0,
            valueSats: 700_000,
            payable: true,
            recipientIds: [uuid(70)],
          },
          // Into an own account: stays the user's.
          {
            outputId: `out:${id(5)}:1`,
            vout: 1,
            valueSats: 50_000,
            payable: true,
            recipientIds: [],
            bridged: 'own-account',
          },
        ],
        recipientIds: [uuid(70)],
      }),
    ],
    // Only into an own account.
    [
      id(6),
      transactionProvenance(id(6), 'outflow', {
        externalOutputs: [
          {
            outputId: `out:${id(6)}:0`,
            vout: 0,
            valueSats: 50_000,
            payable: true,
            recipientIds: [],
            bridged: 'own-account',
          },
        ],
      }),
    ],
    // L-BTC inflow with a visible amount.
    [
      id(11),
      transactionProvenance(id(11), 'inflow', {
        chain: 'liquid',
        ownOutputIds: [`out:${id(11)}:0`],
      }),
    ],
    // L-BTC inflow that also holds a hidden amount.
    [
      id(12),
      transactionProvenance(id(12), 'inflow', {
        chain: 'liquid',
        ownOutputIds: [`out:${id(12)}:0`],
        unknownOwnOutputCount: 1,
      }),
    ],
    // L-BTC outflow with a hidden amount.
    [
      id(13),
      transactionProvenance(id(13), 'outflow', {
        chain: 'liquid',
        externalOutputs: [
          {
            outputId: `out:${id(13)}:0`,
            vout: 0,
            valueSats: 0,
            payable: true,
            recipientIds: [],
            valueUnknown: true,
          },
        ],
      }),
    ],
    // No time known.
    [id(99), transactionProvenance(id(99), 'inflow', { ownOutputIds: [`out:${id(1)}:0`] })],
  ]);
  const provenance = {
    transactions,
    outputs,
    bridges: new Map([[id(3), {}]]),
  } as unknown as Pick<ProvenanceResult, 'transactions' | 'outputs' | 'bridges'>;

  it('lists inflows, outflows and Lightning entries that could be a trade', () => {
    const candidates = collectMatchCandidates(workspace, provenance);
    expect(candidates.map((c) => [c.key, c.direction, c.sats])).toEqual([
      [`btc:${id(1)}`, 'in', 960_000],
      [`btc:${id(5)}`, 'out', 700_000],
      [`liquid:${id(11)}`, 'in', 200_000],
      [`ln:${uuid(60)}:r1`, 'in', 950_000],
      [`ln:${uuid(60)}:p1`, 'out', 20_000],
    ]);
    const outflow = candidates.find((c) => c.key === `btc:${id(5)}`)!;
    expect(outflow.counterpartyIds).toEqual([uuid(70)]);
    expect(candidates[0].time).toBe((at + 60) * 1000);
  });

  it('never lists a hidden Liquid amount', () => {
    const keys = collectMatchCandidates(workspace, provenance).map((c) => c.key);
    expect(keys).not.toContain(`liquid:${id(12)}`);
    expect(keys).not.toContain(`liquid:${id(13)}`);
  });

  it('excludes both Lightning legs until their round trip is removed', () => {
    const linked = saveRoundTrip(
      { ...workspace, annotations: {} },
      {
        id: uuid(80),
        medium: 'ecash',
        outflowEntries: [{ counterpartyId: uuid(60), entryId: 'p1' }],
        inflowEntries: [{ counterpartyId: uuid(60), entryId: 'r1' }],
      },
    );
    const lightningKeys = (current: MatchCandidateWorkspace) =>
      collectMatchCandidates(current, provenance)
        .filter((entry) => entry.ref.kind === 'lightning')
        .map((entry) => entry.key);
    expect(lightningKeys(linked)).toEqual([]);
    expect(lightningKeys(removeRoundTrip(linked, uuid(80)))).toEqual([
      `ln:${uuid(60)}:r1`,
      `ln:${uuid(60)}:p1`,
    ]);
  });

  it('leaves out a Lightning entry a trade records', () => {
    const withTrade = {
      ...workspace,
      trades: {
        entries: [
          { id: uuid(51), lightningEntry: { counterpartyId: uuid(60), entryId: 'r1' } },
        ] as unknown as NonNullable<MatchCandidateWorkspace['trades']>['entries'],
      },
    };
    const keys = collectMatchCandidates(withTrade, provenance).map((c) => c.key);
    expect(keys).not.toContain(`ln:${uuid(60)}:r1`);
    expect(keys).toContain(`btc:${id(2)}`);
  });

  it('leaves out every Lightning entry of a transfer in force, also against an exchange', () => {
    const [own, other] = workspace.lightning!.ledgers;
    const withTransfers: MatchCandidateWorkspace = {
      ...workspace,
      trades: {
        entries: [
          ...workspace.trades!.entries,
          // A Strike Lightning withdrawal paying r1 under the same payment hash.
          {
            id: uuid(52),
            kind: 'withdrawal',
            sats: 950_000,
            occurredAt: '2026-05-03T08:59:50Z',
            paymentHash: 'b'.repeat(64),
          },
        ],
      },
      lightning: {
        ledgers: [
          {
            ...own,
            entries: own.entries.map((entry) =>
              entry.id === 'r1' ? { ...entry, paymentHash: 'b'.repeat(64) } : entry,
            ),
          },
          {
            ...other,
            entries: [
              ...other.entries,
              {
                id: 'r3',
                time: '2026-05-03T10:00:05Z',
                msat: 20_000_000,
                feeMsat: 0,
                kind: 'receipt',
              },
            ],
          },
        ],
        // p1 -> r3, confirmed by hand.
        transfers: [
          {
            id: uuid(53),
            from: { counterpartyId: uuid(60), entryId: 'p1' },
            to: { counterpartyId: uuid(61), entryId: 'r3' },
            basis: 'manual',
            status: 'confirmed',
          },
        ],
      },
    };
    const keys = collectMatchCandidates(withTransfers, provenance).map((c) => c.key);
    for (const key of [`ln:${uuid(60)}:r1`, `ln:${uuid(60)}:p1`, `ln:${uuid(61)}:r3`])
      expect(keys).not.toContain(key);
    expect(keys).toContain(`btc:${id(1)}`);
  });

  it('leaves out confirmed Lightning transfers of every basis and applies the entry answers', () => {
    const [first, second] = workspace.lightning!.ledgers;
    const entry = (id: string, msat: number, kind: 'receipt' | 'payment') => ({
      id,
      time: '2026-05-03T13:00:00Z',
      msat,
      feeMsat: 0,
      kind,
    });
    const answered = {
      ...workspace,
      counterparties: {
        definitions: [
          { id: uuid(62), rampKind: 'own-account' },
          { id: uuid(63), rampKind: 'person' },
        ],
      },
      lightning: {
        ledgers: [
          first,
          {
            ...second,
            entries: [
              ...second.entries,
              entry('r3', 20_000_000, 'receipt'),
              entry('r4', 40_000_000, 'receipt'),
              entry('r5', 998_004_000, 'receipt'),
              entry('p4', -30_000_000, 'payment'),
            ],
          },
        ],
        // A transfer between own accounts picked by hand: no payment hash.
        transfers: [
          {
            id: uuid(80),
            from: { counterpartyId: uuid(60), entryId: 'p1' },
            to: { counterpartyId: uuid(61), entryId: 'r3' },
            basis: 'manual',
            status: 'confirmed',
          },
        ],
        explanations: [
          { counterpartyId: uuid(61), entryId: 'r4', senderId: uuid(62) },
          { counterpartyId: uuid(61), entryId: 'r5', senderId: uuid(63) },
          { counterpartyId: uuid(61), entryId: 'p4', sentToSomeoneElse: false },
        ],
      },
    } as unknown as MatchCandidateWorkspace;
    const lightning = collectMatchCandidates(answered, provenance).filter(
      (c) => c.ref.kind === 'lightning',
    );
    expect(lightning.map((c) => [c.key, c.counterpartyIds])).toEqual([
      [`ln:${uuid(60)}:r1`, []],
      [`ln:${uuid(61)}:r5`, [uuid(63)]],
    ]);
    // A named sender only rules out a different named counterparty.
    const r5 = lightning[1];
    const robo = { platform: 'RoboSats' };
    expect(matchFiatPayment(payment(robo), [r5], PRICES).candidates).toHaveLength(1);
    expect(
      matchFiatPayment(payment({ ...robo, counterpartyId: uuid(64) }), [r5], PRICES).candidates,
    ).toEqual([]);
    expect(
      matchFiatPayment(payment({ ...robo, counterpartyId: uuid(63) }), [r5], PRICES).candidates,
    ).toHaveLength(1);
  });

  it('leaves out a transaction an imported trade reported, linked or not', () => {
    const withImport = {
      ...workspace,
      trades: {
        entries: [
          // An imported Bisq buy (payout) and sale (deposit), not linked yet.
          { id: uuid(52), kind: 'buy', sats: 960_000, reportedTxid: id(1), source: 'bisq' },
          { id: uuid(53), kind: 'sell', sats: 700_000, reportedTxid: id(5), source: 'bisq' },
        ] as unknown as NonNullable<MatchCandidateWorkspace['trades']>['entries'],
      },
    };
    const keys = collectMatchCandidates(withImport, provenance).map((c) => c.key);
    expect(keys).not.toContain(`btc:${id(1)}`);
    expect(keys).not.toContain(`btc:${id(5)}`);
    expect(keys).toContain(`btc:${id(2)}`);
  });

  it('takes a Bisq 1 deposit transaction as a sale at what the user put in', () => {
    const escrowHex = `0020${'cd'.repeat(32)}`;
    const deposit: Transaction = {
      txid: id(20),
      vin: [],
      vout: [
        { n: 0, value: 0.0145, scriptPubKey: { hex: escrowHex } },
        { n: 1, value: 0.001, scriptPubKey: { hex: `0014${'11'.repeat(20)}` } },
      ],
      status: confirmedAt(at - 3600),
    };
    const own: [string, OutputProvenance][] = [
      ownOutput(id(19), 0, 1_400_000),
      ownOutput(id(20), 1, 100_000),
    ];
    const mixed = transactionProvenance(id(20), 'mixed', {
      ownInputIds: [own[0][0]],
      ownOutputIds: [own[1][0]],
      foreignInputIds: [`out:${id(18)}:0`],
      externalOutputs: [
        {
          outputId: `out:${id(20)}:0`,
          vout: 0,
          valueSats: 1_450_000,
          payable: true,
          recipientIds: [],
        },
      ],
    });
    // The same shape without an escrow output: a payjoin, not a candidate.
    const payjoin = transactionProvenance(id(21), 'mixed', {
      ownInputIds: [own[0][0]],
      externalOutputs: [
        {
          outputId: `out:${id(21)}:0`,
          vout: 0,
          valueSats: 500_000,
          payable: true,
          recipientIds: [],
        },
      ],
    });
    const chain: MatchCandidateWorkspace = {
      network: 'mainnet',
      chainData: {
        transactions: {
          [id(20)]: deposit,
          [id(21)]: {
            txid: id(21),
            vin: [],
            vout: [{ n: 0, value: 0.005, scriptPubKey: { hex: `0014${'22'.repeat(20)}` } }],
            status: confirmedAt(at - 3600),
          },
        },
      },
    };
    const candidates = collectMatchCandidates(chain, {
      transactions: new Map([
        [id(20), mixed],
        [id(21), payjoin],
      ]),
      outputs: new Map(own),
      bridges: new Map(),
    } as unknown as Pick<ProvenanceResult, 'transactions' | 'outputs' | 'bridges'>);
    expect(candidates.map((c) => [c.key, c.direction, c.sats])).toEqual([
      [`btc:${id(20)}`, 'out', 1_300_000],
    ]);
    expect(candidates[0].shape?.escrowOutputs).toBe(1);
    // 1,300,000 sats in: a 1,130,435-sat trade plus the usual 15 % seller deposit. Sold for
    // EUR 600 (1,200,000 sats at market) that is a 6.2 % premium.
    const sale = matchFiatPayment(
      payment({ direction: 'received', platform: 'Bisq 1', amount: 600 }),
      candidates,
      PRICES,
    );
    const [match] = sale.candidates;
    expect(match.depositSats).toBe(169_565);
    expect(match.premiumPercent).toBeCloseTo(6.15, 1);
    expect(factorIds(match)).toEqual(expect.arrayContaining(['premium-inside', 'escrow-output']));
  });

  it('names only the recipients of the outputs it counts', () => {
    const candidates = collectMatchCandidates(
      { network: 'mainnet', chainData: { transactions: txs } },
      {
        transactions: new Map([
          [
            id(7),
            transactionProvenance(id(7), 'outflow', {
              externalOutputs: [
                {
                  outputId: `out:${id(7)}:0`,
                  vout: 0,
                  valueSats: 1_000_000,
                  payable: true,
                  recipientIds: [],
                },
                {
                  outputId: `out:${id(7)}:1`,
                  vout: 1,
                  valueSats: 5_000_000,
                  payable: true,
                  recipientIds: [uuid(80)],
                  bridged: 'own-account',
                },
              ],
              recipientIds: [uuid(80)],
            }),
          ],
        ]),
        outputs: new Map(),
        bridges: new Map(),
      } as unknown as Pick<ProvenanceResult, 'transactions' | 'outputs' | 'bridges'>,
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].counterpartyIds).toEqual([]);
    expect(candidates[0].sats).toBe(1_000_000);
  });

  it('reads the escrow shape from a computed provenance', () => {
    const addressOf = (n: number) => {
      const bytes = new Uint8Array(20);
      bytes[0] = n;
      bytes[2] = 7;
      return bitcoinAddress.toBech32(bytes, 0, 'bc');
    };
    const wallet: Wallet = {
      id: uuid(1),
      name: 'Savings',
      key: '',
      color: '#336699',
      scriptType: 'p2wpkh',
      addresses: [
        {
          address: addressOf(1),
          scripthash: addressToScriptHash(addressOf(1), 'mainnet'),
          path: 'account/0/0',
          branch: 0,
          index: 0,
        },
      ],
    };
    const release: Transaction = {
      txid: id(1),
      vin: [
        {
          txid: id(900),
          vout: 0,
          prevout: { value: 0.0101, scriptPubKey: { hex: `0020${'ab'.repeat(32)}` } },
        },
      ],
      vout: [
        {
          n: 0,
          value: 0.01,
          scriptPubKey: { hex: bytesToHex(bitcoinAddress.toOutputScript(addressOf(1))) },
        },
      ],
      status: confirmedAt(at + 3600),
    };
    const real = createWorkspace('Matching', 'mainnet');
    real.wallets.definitions = [wallet];
    real.chainData.transactions = { [release.txid]: release };
    const candidates = collectMatchCandidates(real, computeProvenance(real));
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      key: `btc:${id(1)}`,
      direction: 'in',
      sats: 1_000_000,
      time: (at + 3600) * 1000,
      shape: { inputCount: 1, witnessScriptInputs: 1, unresolvedInputs: 0, outputCount: 1 },
    });
    // Read as a Bisq 1 payout, the usual deposit leaves a 15 % premium: near the band only.
    const bisq = matchFiatPayment(payment({ platform: 'Bisq 1' }), candidates, PRICES);
    expect(bisq.candidates[0].depositSats).toBe(130_435);
    expect(bisq.candidates[0].premiumPercent).toBeCloseTo(15, 5);
    expect(factorIds(bisq.candidates[0])).toEqual(
      expect.arrayContaining(['premium-near', 'escrow-input']),
    );
    const easy = matchFiatPayment(payment({ platform: 'Bisq Easy' }), candidates, PRICES);
    expect(easy.candidates[0].premiumPercent).toBeCloseTo(0, 5);
  });
});
