/**
 * What a P2P platform's settlement looks like from the user's wallets: the premium band, the
 * fees that change how much bitcoin arrives, how long after the fiat payment the bitcoin
 * arrives, on which rail, and the transaction shape it arrives in. The outside-payments match
 * engine (`matching.ts`) scores candidates against these profiles. Pure data, no lookups.
 *
 * Sources: the platforms' source code and help pages as summarised in the research of
 * 15 Dec 2026 (Bisq 1 c277a8a, Bisq 2 59a6312, RoboSats e2fbc39, Peach d257c85, Mostro 775c595,
 * LNp2pBot 6d91a79; HodlHodl from its FAQ). Code limits are wide; the premium bands below are
 * assumptions to be tuned on real cases, the code limits only bound them.
 */

export type PlatformId =
  'bisq-1' | 'bisq-easy' | 'robosats' | 'peach' | 'hodlhodl' | 'mostro' | 'lnp2pbot' | 'unknown';

/** How the bitcoin side of a trade settles. */
export type SettlementRail = 'bitcoin' | 'lightning' | 'liquid';

/** Percent of the trade, both ends inclusive. */
export interface PercentBand {
  min: number;
  max: number;
}

/**
 * A security deposit that travels with the trade amount: the Bisq 1 payout returns the buyer's
 * own deposit together with the bought bitcoin, and a Bisq 1 seller funds the escrow with the
 * trade amount plus the seller's deposit. Deposit = max(percent of the trade, `minSats`).
 */
export interface SecurityDeposit {
  /** Percent of the trade amount the platform allows; `defaultPercent` is the usual choice. */
  minPercent: number;
  defaultPercent: number;
  maxPercent: number;
  /** Floor in sats, applied when the percentage gives less. */
  minSats: number;
}

/** One way a platform settles a trade. A platform with several is scored against each. */
export interface SettlementVariant {
  id: string;
  rail: 'bitcoin' | 'lightning';
  /**
   * Fees that reduce the bitcoin a buyer receives (or raise what a seller sends), in percent of
   * the trade, mining fees included. They widen the band the implied premium is compared with.
   */
  feePercent: PercentBand;
  deposit?: SecurityDeposit;
}

/**
 * Evidence in the transaction shape. Every entry only ever adds support: a platform whose
 * payout can look like an ordinary payment (RoboSats on chain, Bisq Easy, Peach's newer
 * single-key escrow) must not lose points when the shape is missing.
 */
export interface ShapeEvidence {
  /** Paid from P2WSH inputs (a 2-of-2 escrow release; Peach batches several). */
  witnessScriptInput?: number;
  /** Paid from P2SH inputs (HodlHodl's 2-of-3 is P2SH-P2WSH, which a wallet's P2SH-P2WPKH
   * spend also looks like). */
  scriptHashInput?: number;
  /** Paid from a P2TR input (Peach's newer single-key escrow; ordinary wallets too). */
  taprootInput?: number;
  /** A sale funded an outside P2WSH or P2SH output (an escrow deposit). */
  escrowOutput?: number;
  /** A Lightning receipt or payment, for a platform that settles over Lightning. */
  lightning?: number;
}

export interface PlatformProfile {
  id: PlatformId;
  name: string;
  /**
   * Premium the buyer pays over the market price, in percent, before fees. A seller receives
   * the same premium.
   */
  premium: PercentBand;
  /**
   * Hours from the fiat payment to the bitcoin arriving (purchase). Negative allows a bank
   * statement that books the payment after the bitcoin arrived.
   */
  windowHours: PercentBand;
  variants: readonly SettlementVariant[];
  shape: ShapeEvidence;
}

const HOURS_PER_DAY = 24;

/** Bisq 1 security deposit [V: Restrictions.java]: 15 % default and floor, at most 50 %,
 * at least 0.0003 BTC. */
const BISQ_DEPOSIT: SecurityDeposit = {
  minPercent: 15,
  defaultPercent: 15,
  maxPercent: 50,
  minSats: 30_000,
};

/**
 * Profiles per platform. Windows: RoboSats and Mostro settle within the 24 h fiat window,
 * Peach releases within a day plus a possible batch delay, Bisq 1's longest trade period is
 * SEPA with 6 days, Bisq Easy's is 8 days on slow rails.
 */
export const PLATFORM_PROFILES: Readonly<Record<PlatformId, PlatformProfile>> = Object.freeze({
  'bisq-1': {
    id: 'bisq-1',
    name: 'Bisq 1',
    premium: { min: -2, max: 12 },
    windowHours: { min: -12, max: 7 * HOURS_PER_DAY },
    // Trade and mining fees are paid in the deposit transaction, so the payout carries the
    // trade amount and the buyer's deposit almost to the sat.
    variants: [
      { id: 'escrow', rail: 'bitcoin', feePercent: { min: 0, max: 0.5 }, deposit: BISQ_DEPOSIT },
    ],
    shape: { witnessScriptInput: 1.5, escrowOutput: 1 },
  },
  'bisq-easy': {
    id: 'bisq-easy',
    name: 'Bisq Easy',
    premium: { min: 0, max: 15 },
    windowHours: { min: -12, max: 8 * HOURS_PER_DAY },
    // The seller pays from any wallet: the buyer gets the agreed amount.
    variants: [
      { id: 'on-chain', rail: 'bitcoin', feePercent: { min: 0, max: 0.5 } },
      { id: 'lightning', rail: 'lightning', feePercent: { min: 0, max: 0.5 } },
    ],
    shape: {},
  },
  robosats: {
    id: 'robosats',
    name: 'RoboSats',
    premium: { min: -2, max: 10 },
    windowHours: { min: -12, max: 26 },
    variants: [
      // Trade fee 0.025 to 0.175 % plus a routing budget.
      { id: 'lightning', rail: 'lightning', feePercent: { min: 0, max: 0.5 } },
      // On-chain payout: swap fee 0.8 to 10 % plus the mining fee, from an ordinary hot wallet.
      { id: 'on-chain', rail: 'bitcoin', feePercent: { min: 0.8, max: 11 } },
    ],
    shape: { lightning: 1 },
  },
  peach: {
    id: 'peach',
    name: 'Peach',
    premium: { min: 0, max: 12 },
    windowHours: { min: -12, max: 2 * HOURS_PER_DAY },
    // Buyer fee 2 % plus the mining fee of the release.
    variants: [{ id: 'escrow', rail: 'bitcoin', feePercent: { min: 2, max: 3 } }],
    // Older escrows are P2WSH 2-of-2, released alone or in a batch; newer ones are single-key
    // P2TR, which an ordinary wallet spend also looks like.
    shape: { witnessScriptInput: 1.5, taprootInput: 0.3, escrowOutput: 1 },
  },
  hodlhodl: {
    id: 'hodlhodl',
    name: 'HodlHodl',
    premium: { min: -2, max: 10 },
    windowHours: { min: -12, max: 3 * HOURS_PER_DAY },
    // 0.5 to 0.75 % per party, mining fee deducted at release.
    variants: [{ id: 'escrow', rail: 'bitcoin', feePercent: { min: 0.5, max: 1.5 } }],
    shape: { scriptHashInput: 0.5, escrowOutput: 0.5 },
  },
  mostro: {
    id: 'mostro',
    name: 'Mostro',
    premium: { min: -2, max: 10 },
    windowHours: { min: -12, max: 25 },
    variants: [{ id: 'lightning', rail: 'lightning', feePercent: { min: 0, max: 1 } }],
    shape: { lightning: 1 },
  },
  lnp2pbot: {
    id: 'lnp2pbot',
    name: 'LNp2pBot',
    premium: { min: -2, max: 10 },
    windowHours: { min: -12, max: 25 },
    variants: [{ id: 'lightning', rail: 'lightning', feePercent: { min: 0, max: 1 } }],
    shape: { lightning: 1 },
  },
  unknown: {
    id: 'unknown',
    name: 'Unknown platform',
    premium: { min: -5, max: 20 },
    windowHours: { min: -1 * HOURS_PER_DAY, max: 8 * HOURS_PER_DAY },
    variants: [
      { id: 'on-chain', rail: 'bitcoin', feePercent: { min: 0, max: 3 } },
      { id: 'lightning', rail: 'lightning', feePercent: { min: 0, max: 1 } },
    ],
    shape: { witnessScriptInput: 1 },
  },
} satisfies Record<PlatformId, PlatformProfile>);

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

const ALIASES: Readonly<Record<string, readonly PlatformId[]>> = {
  // "Bisq" alone (the name in `P2P_PLATFORMS`) can be either protocol: both are tried.
  bisq: ['bisq-1', 'bisq-easy'],
  bisq1: ['bisq-1'],
  bisqeasy: ['bisq-easy'],
  bisq2: ['bisq-easy'],
  bisq2easy: ['bisq-easy'],
  robosats: ['robosats'],
  peach: ['peach'],
  peachbitcoin: ['peach'],
  hodlhodl: ['hodlhodl'],
  mostro: ['mostro'],
  lnp2pbot: ['lnp2pbot'],
};

/**
 * The profiles a free-text platform name stands for, such as a counterparty's `platform`.
 * Unknown or missing names give the wide `unknown` profile. "Bisq" gives Bisq 1 and Bisq Easy.
 */
export function platformProfilesFor(platform: string | undefined): readonly PlatformProfile[] {
  const ids = platform ? ALIASES[normalize(platform)] : undefined;
  return (ids ?? ['unknown']).map((id) => PLATFORM_PROFILES[id]);
}

/**
 * The band the observed (effective) premium is compared with: the platform's premium plus
 * the fees that change the bitcoin amount. A buyer receives less bitcoin, so fees raise the
 * effective price; a seller sends more, so they lower it.
 */
export function effectivePremiumBand(
  profile: Pick<PlatformProfile, 'premium'>,
  variant: Pick<SettlementVariant, 'feePercent'>,
  direction: 'paid' | 'received',
): PercentBand {
  return direction === 'paid'
    ? {
        min: profile.premium.min + variant.feePercent.min,
        max: profile.premium.max + variant.feePercent.max,
      }
    : {
        min: profile.premium.min - variant.feePercent.max,
        max: profile.premium.max - variant.feePercent.min,
      };
}

/**
 * Hours from the fiat payment to the bitcoin moving. A purchase arrives after the payment; a
 * sale's bitcoin leaves into the escrow (or hold invoice) before the buyer pays, up to the
 * whole window earlier, and is released within a day of the payment.
 */
export function settlementWindowHours(
  profile: Pick<PlatformProfile, 'windowHours'>,
  direction: 'paid' | 'received',
): PercentBand {
  return direction === 'paid'
    ? profile.windowHours
    : { min: -(profile.windowHours.max + HOURS_PER_DAY), max: HOURS_PER_DAY };
}
