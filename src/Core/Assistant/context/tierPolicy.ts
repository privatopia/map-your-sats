import type { AssistantPrecision } from '../contextPacket';
import type { AssistantProviderConfig } from '../providerConfig';
import type { AssistantTier } from '../vocabulary';

/**
 * What a request may carry on each tier, and what it carries unless the user changes it for
 * that request. The packet schema enforces only the floor shared by every remote tier (no real
 * txids, addresses or full CSV rows); everything else in the tier table lives here.
 *
 * | Content                              | local | tee, end-to-end encrypted | cloud, and tee without |
 * | ------------------------------------ | ----- | ------------------------- | ---------------------- |
 * | Structure (counts, script types)     | yes   | yes                       | yes                    |
 * | Real txids and addresses             | yes   | placeholders              | placeholders           |
 * | Amounts and times                    | exact | exact                     | rounded, opt-in exact  |
 * | Labels, names, notes, tags           | yes   | opt-in per request        | opt-in per request     |
 * | CSV headers and three sample values  | yes   | yes                       | headers, opt-in samples|
 * | Full CSV rows                        | yes   | no                        | no                     |
 *
 * An enclave provider without end-to-end encryption receives the request in plain text at its
 * API, so its operator can read it: it gets the cloud column. The tier itself stays as declared.
 *
 * Labels stay opt-in even with end-to-end encryption: the encryption covers the request, but
 * the provider's own front end handles the answer, and an answer often repeats the labels and
 * notes it was given. Until answers are protected the same way, labels leave only when the
 * user turns them on for that request, as on the cloud.
 */
export type AssistantProviderPrivacy = Pick<AssistantProviderConfig, 'tier' | 'e2ee'>;

export interface AssistantTierPolicy {
  tier: AssistantTier;
  /** The operator can read what is sent: the cloud tier, or an enclave without end-to-end
   * encryption. The preview states it. */
  providerSeesContent: boolean;
  /** Real txids and addresses beside their placeholders, and full CSV rows. Local only. */
  localData: boolean;
  /** Labels, notes, tags, counterparty names and platforms. `opt-in`: only when the user turns
   * them on for this request. */
  labels: 'on' | 'opt-in';
  /** Precision used unless the user chooses another for this request. */
  precision: AssistantPrecision;
  /** CSV sample values and the values of the type column. */
  csvSamples: 'on' | 'opt-in';
  /** Whether "do not ask again" may skip the preview. Only on this device. */
  mayRememberConsent: boolean;
}

/** The policy for a provider. The tier is the declared one; it is never inferred. */
export function assistantTierPolicy(provider: AssistantProviderPrivacy): AssistantTierPolicy {
  if (provider.tier === 'local')
    return {
      tier: 'local',
      providerSeesContent: false,
      localData: true,
      labels: 'on',
      precision: { amounts: 'exact', times: 'exact' },
      csvSamples: 'on',
      mayRememberConsent: true,
    };
  if (provider.tier === 'tee' && provider.e2ee)
    return {
      tier: 'tee',
      providerSeesContent: false,
      localData: false,
      // Opt-in, not on: answers are not protected from the provider's front end (see above).
      labels: 'opt-in',
      precision: { amounts: 'exact', times: 'exact' },
      csvSamples: 'on',
      mayRememberConsent: false,
    };
  return {
    tier: provider.tier,
    providerSeesContent: true,
    localData: false,
    labels: 'opt-in',
    precision: { amounts: 'rounded', times: 'day' },
    csvSamples: 'opt-in',
    mayRememberConsent: false,
  };
}

/** What the user chose for one request. Absent means the tier's default. */
export interface AssistantContextChoices {
  labels?: boolean;
  amounts?: AssistantPrecision['amounts'];
  times?: AssistantPrecision['times'];
  csvSamples?: boolean;
  /** Full CSV rows; honoured on the local tier only. */
  csvRows?: boolean;
}

/** The choices a builder applies, after the tier's limits. */
export interface AssistantResolvedChoices {
  tier: AssistantTier;
  localData: boolean;
  labels: boolean;
  precision: AssistantPrecision;
  csvSamples: boolean;
  csvRows: boolean;
}

/** Applies the user's choices within what the tier allows. Local-only data stays local. */
export function resolveAssistantChoices(
  policy: AssistantTierPolicy,
  choices: AssistantContextChoices = {},
): AssistantResolvedChoices {
  return {
    tier: policy.tier,
    localData: policy.localData,
    labels: choices.labels ?? policy.labels === 'on',
    precision: {
      amounts: choices.amounts ?? policy.precision.amounts,
      times: choices.times ?? policy.precision.times,
    },
    csvSamples: choices.csvSamples ?? policy.csvSamples === 'on',
    csvRows: policy.localData && (choices.csvRows ?? true),
  };
}

/** A Unix time in seconds at the given precision: ISO 8601 in UTC, a day or a month. */
export function formatAssistantTime(
  seconds: number,
  precision: AssistantPrecision['times'],
): string {
  const iso = new Date(seconds * 1000).toISOString();
  return precision === 'exact'
    ? iso.replace(/\.\d{3}Z$/, 'Z')
    : iso.slice(0, precision === 'day' ? 10 : 7);
}
