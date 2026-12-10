/**
 * Shared names of the assistant: provider tiers, features, the categories of data a request
 * can carry, preview notices and attestation steps. This file imports nothing, so the
 * workspace document can later reuse it without an import cycle.
 */

/**
 * Where a request goes, from most to least private. `local` stays on this machine. `tee` is a
 * provider the user declares as running the model inside an attested enclave. `cloud` is every
 * other provider; it sees everything sent. A tier is always declared with the provider, never
 * inferred from its address, host or model name.
 */
export const ASSISTANT_TIERS = ['local', 'tee', 'cloud'] as const;
export type AssistantTier = (typeof ASSISTANT_TIERS)[number];

/** Whether data sent on this tier leaves the machine. */
export const isRemoteTier = (tier: AssistantTier): boolean => tier !== 'local';

/**
 * The four milestone-1 features. Each produces suggestions the user confirms; none writes.
 * - `label-suggestion`: counterparty, ramp kind or KYC class for a Provenance worklist question.
 * - `unknown-source`: plain explanation of what the app derived for one transaction.
 * - `import-mapping`: column mapping and type values for an unknown CSV export.
 * - `export-help`: which export fits a purpose, from a local description of the formats.
 */
export const ASSISTANT_FEATURES = [
  'label-suggestion',
  'unknown-source',
  'import-mapping',
  'export-help',
] as const;
export type AssistantFeature = (typeof ASSISTANT_FEATURES)[number];

/**
 * Categories of data a context packet can carry. They are derived from the packet
 * (`assistantPacketCategories`), never declared by its builder, and the preview, receipt and
 * audit log name them.
 */
export const ASSISTANT_DATA_CATEGORIES = [
  /** Counts, directions, script types, fee rates, confirmation state, wallet membership. */
  'transaction-structure',
  /** `T1`, `T1:0`, `A1`, `C1` standing in for transactions, outputs, addresses, counterparties. */
  'placeholders',
  /** Real transaction IDs. Local tier only. */
  'txids',
  /** Real addresses. Local tier only. */
  'addresses',
  'amounts-exact',
  'amounts-rounded',
  'times-exact',
  /** Times reduced to a day or a month. */
  'times-rounded',
  /** User labels, tags, notes, counterparty names and platforms. */
  'labels',
  /** What the app derived: co-spent inputs, possible own wallets, CoinJoin shape, gaps. */
  'derived-provenance',
  'csv-headers',
  /** Up to three sample values per column and the distinct values of the type column. */
  'csv-samples',
  /** Full CSV rows. Local tier only. */
  'csv-rows',
  /** The app's own description of its export formats; no workspace data. */
  'export-formats',
  /** Text the user typed for this request. */
  'user-question',
] as const;
export type AssistantDataCategory = (typeof ASSISTANT_DATA_CATEGORIES)[number];

/** Categories that never leave the machine, whatever the user chooses. */
export const ASSISTANT_LOCAL_ONLY_CATEGORIES: readonly AssistantDataCategory[] = [
  'txids',
  'addresses',
  'csv-rows',
];

/**
 * Facts the preview states before the user confirms. Wording belongs to the UI.
 * - `onchain-identifiable`: amounts and times of on-chain transactions can identify them.
 * - `labels-included`: labels, names or notes are part of this request.
 * - `amounts-rounded`, `times-rounded`: values were rounded for this tier.
 * - `headers-only`: CSV sample values were left out for this tier.
 * - `content-redacted`: the secret floor removed values before the preview.
 * - `privacy-mode-display-only`: privacy mode masks the screen, not what is sent.
 * - `provider-sees-content`: the provider can read everything sent (cloud tier, or an enclave
 *   provider without end-to-end encryption).
 */
export const ASSISTANT_NOTICES = [
  'onchain-identifiable',
  'labels-included',
  'amounts-rounded',
  'times-rounded',
  'headers-only',
  'content-redacted',
  'privacy-mode-display-only',
  'provider-sees-content',
] as const;
export type AssistantNotice = (typeof ASSISTANT_NOTICES)[number];

/**
 * How far an enclave provider's attestation was checked for a request, in order.
 * - `none`: not checked (local and cloud tiers, or the check was not run).
 * - `report-bound`: nonce fresh, request key bound to the attestation report, debug mode off.
 *   This alone does not prove a genuine enclave; the UI never calls it "verified".
 * - `signature-chain`: the hardware vendor's signature chain and GPU evidence checked.
 * - `measurement`: the measured software matched the provider's published source.
 */
export const ASSISTANT_ATTESTATION_STEPS = [
  'none',
  'report-bound',
  'signature-chain',
  'measurement',
] as const;
export type AssistantAttestationStep = (typeof ASSISTANT_ATTESTATION_STEPS)[number];
