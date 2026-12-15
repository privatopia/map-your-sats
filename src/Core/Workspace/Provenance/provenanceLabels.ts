import { MAX_ANNOTATION_LABEL_LENGTH } from '../Annotations/annotations';
import { MAX_LABEL_RECORDS } from '../Annotations/labelRecords';
import type {
  OutputProvenance,
  ProvenanceResult,
  ProvenanceSource,
  ProvenanceStatus,
} from './provenance';

/** Short status names shared by the Provenance view, graph legend and exported labels. */
export const PROVENANCE_STATUS_NAMES: Record<ProvenanceStatus, string> = {
  kyc: 'KYC',
  nokyc: 'noKYC',
  mixed: 'MIXED',
  'kyc+unknown': 'KYC +unknown',
  'nokyc+unknown': 'noKYC +unknown',
  unknown: 'UNKNOWN',
};

const MISSING_DATA_NAME = 'missing data';

/** Named sources first; pseudo-sources are summarized so the label stays readable. */
export function provenanceSourceNames(
  sourceIds: readonly string[],
  sources: ReadonlyMap<string, ProvenanceSource>,
): string[] {
  const names: string[] = [];
  let unlabeled = 0;
  let outside = false;
  let small = false;
  let missing = false;
  for (const id of sourceIds) {
    const source = sources.get(id);
    if (!source) continue;
    if (source.kind === 'counterparty' || source.kind === 'label') names.push(source.name);
    else if (source.kind === 'unlabeled-inflow') unlabeled++;
    else if (source.kind === 'outside-inputs') outside = true;
    else if (source.kind === 'small-receipts') small = true;
    else missing = true;
  }
  if (unlabeled) names.push(`${unlabeled} unlabelled inflow${unlabeled === 1 ? '' : 's'}`);
  if (outside) names.push('outside inputs');
  if (small) names.push('small Lightning receipts');
  if (missing) names.push(MISSING_DATA_NAME);
  return names;
}

/** Status an exported label states: with missing upstream data a KYC or noKYC coin may carry
 * more than it shows, so it is marked `+unknown`. */
const labelStatus = (
  output: Pick<OutputProvenance, 'status'> & { incomplete?: boolean },
): ProvenanceStatus => {
  if (!output.incomplete) return output.status;
  if (output.status === 'kyc') return 'kyc+unknown';
  if (output.status === 'nokyc') return 'nokyc+unknown';
  return output.status;
};

/** `[MIXED] Coinbase, Joe`, shortened to the BIP329 label length with a `+N more` suffix.
 * An incomplete output is marked `+unknown` and names missing data. */
export function inheritedLabelText(
  output: Pick<OutputProvenance, 'status' | 'sourceIds'> & { incomplete?: boolean },
  sources: ReadonlyMap<string, ProvenanceSource>,
  limit = MAX_ANNOTATION_LABEL_LENGTH,
): string {
  const prefix = `[${PROVENANCE_STATUS_NAMES[labelStatus(output)]}]`;
  const names = provenanceSourceNames(output.sourceIds, sources);
  if (output.incomplete && !names.includes(MISSING_DATA_NAME)) names.push(MISSING_DATA_NAME);
  const full = names.length ? `${prefix} ${names.join(', ')}` : prefix;
  if (full.length <= limit) return full;
  let text = prefix;
  for (let index = 0; index < names.length; index++) {
    const rest = names.length - index - 1;
    const next = `${text}${index ? ', ' : ' '}${names[index]}`;
    const suffix = rest ? ` +${rest} more` : '';
    if (next.length + suffix.length > limit) {
      const remaining = names.length - index;
      return `${text} +${remaining} more`.slice(0, limit);
    }
    text = next;
  }
  return text.slice(0, limit);
}

export interface InheritedLabelExport {
  /** BIP329 JSONL with one `output` record per derived wallet output. */
  content: string;
  recordCount: number;
  /** Outputs left out because the file reached the label record limit. */
  omitted: number;
}

/**
 * Inherited provenance as BIP329 output labels, for coin control in another wallet. Current
 * coins come first so they survive the record limit. Workspace labels are never changed.
 * BIP329 labels Bitcoin references only, so Liquid outputs are left out: a Liquid
 * `txid:vout` would name nothing in a Bitcoin wallet and would only disclose Liquid activity.
 */
export function exportInheritedLabels(
  result: Pick<ProvenanceResult, 'outputs' | 'coins' | 'sources'>,
  limit = MAX_LABEL_RECORDS,
): InheritedLabelExport {
  const ordered: OutputProvenance[] = [];
  const seen = new Set<string>();
  for (const coin of result.coins) {
    const output = result.outputs.get(coin.outputId);
    if (!output || output.chain === 'liquid') continue;
    ordered.push(output);
    seen.add(output.outputId);
  }
  for (const output of result.outputs.values())
    if (!seen.has(output.outputId) && output.chain !== 'liquid') ordered.push(output);
  const lines = ordered.slice(0, limit).map((output) =>
    JSON.stringify({
      type: 'output',
      ref: `${output.transactionId}:${output.vout}`,
      label: inheritedLabelText(output, result.sources),
    }),
  );
  return {
    content: lines.join('\n'),
    recordCount: lines.length,
    omitted: Math.max(0, ordered.length - limit),
  };
}
