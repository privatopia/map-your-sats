import { canonicalAnnotationReference } from '../annotationReferences';
import type { Workspace } from '../workspace';
import {
  clampAnnotationText,
  MAX_ANNOTATION_LABEL_LENGTH,
  MAX_ANNOTATION_NOTE_LENGTH,
  type Annotation,
} from './annotations';
import { emptyAnnotation } from './emptyAnnotation';
import type { LabelChange } from './labels';

/**
 * Descriptions from imported files (exchange and Lightning exports, and later confirmed
 * outside-payment matches) offered as transaction labels and notes. Nothing here writes on its
 * own: `planImportedNotes` lists what a reviewed take-over would change, and
 * `applyImportedNotes` applies exactly that plan as one edit, so one Undo restores it.
 *
 * Rules: a description fills a transaction label only while the label is empty, and is added to
 * the note only when neither the label nor the note already holds it. A user label is never
 * changed. Technical text from exports (payment hashes, invoices, bare amounts, fee remarks,
 * bookkeeping tags, addresses, generated amount sentences and venue booking types such as
 * "Interest") is left out.
 */

/** Where an imported description comes from. */
export type ImportedDescriptionOrigin = 'trade' | 'lightning' | 'outside-payment';

export interface ImportedDescription {
  /** On-chain transaction the description belongs to. */
  txid: string;
  /** The description as stored by its importer; it is filtered before use. */
  text: string;
  origin: ImportedDescriptionOrigin;
  /** The trade, ledger entry or match the text was read from. */
  sourceId: string;
}

/** Booking types and venue remarks that describe the record, not the payment. Compared in
 * lower case without a final period. */
const TECHNICAL_TEXTS = new Set([
  'interest',
  'lightning',
  'on-chain',
  'onchain',
  'payment',
  'received',
  'receive',
  'sent',
  'send',
  'buy',
  'sell',
  'purchase',
  'sale',
  'deposit',
  'withdrawal',
  'withdraw',
  'fee',
  'fees',
  'network fee',
  'mining fee',
  'swap in',
  'swap out',
  'swap-in',
  'swap-out',
  'channel open',
  'channel close',
  'channel opening',
  'channel closing',
  'target order',
  'settlement amounts include the bitcoin.de fee',
  'rücküberweisung der einzahlung',
  'partnerprogramm',
  'welcome btc',
  'kickback',
  'staking',
  'reward',
  'rewards',
  'bonus',
  'cashback',
  // Core Lightning bookkeeper tags without an underscore.
  'invoice',
  'routed',
  'pushed',
  'anchor',
  'penalty',
]);

const HASH = /\b[0-9a-f]{64}\b/i;
/** A bech32 address; a part naming one is a venue's generated text, not a description. */
const ADDRESS = /\b(?:bc|tb|bcrt)1[02-9ac-hj-np-z]{20,}\b/i;
/** A venue's generated sentence that leads with a bitcoin amount, such as Coinbase's
 * `Sent 0.0015 BTC to …` or `Bought 0.002 BTC for €121.99 EUR`. */
const GENERATED_AMOUNT =
  /^(?:[Ss]ent|[Rr]eceived|[Bb]ought|[Ss]old|[Cc]onverted|[Ww]ithdrew|[Dd]eposited|[Pp]aid|[Ee]arned)\s+[-+]?\d[\d.,']*\s*(?:BTC|L-BTC|LBTC|m?sats?)\b/;
const INVOICE = /\b(?:lnbc|lntbs|lntb|lnbcrt|lnurl|lno|lni)[0-9a-z]{20,}\b/i;
/** A bare amount such as `12.34 EUR`, `EUR 12,34`, `-5 USD`, `€ 3.50` or `2100 sats`. */
const AMOUNT = [
  /^[-+]?\s*[€$£]?\s*\d[\d\s.,']*\s*(?:[A-Z]{3,5}|m?sats?|[€$£])?$/,
  /^(?:[A-Z]{3}|[€$£])\s*[-+]?\s*\d[\d\s.,']*$/,
];
/** Numbers, references and timestamps without words. */
const BARE_REFERENCE = /^[\d\s#:./_-]+$/;
/** A bookkeeping tag such as `channel_open` or `invoice_fee`. */
const SNAKE_TAG = /^[a-z]+(?:_[a-z]+)+$/;
/** A fee remark such as `Fee 1.20 CHF`. */
const FEE_REMARK = /^(?:network\s+|mining\s+|service\s+)?fees?\b/i;

function isTechnical(part: string): boolean {
  const key = part.toLowerCase().replace(/\.$/, '').trim();
  return (
    key.length < 2 ||
    TECHNICAL_TEXTS.has(key) ||
    HASH.test(part) ||
    INVOICE.test(part) ||
    ADDRESS.test(part) ||
    GENERATED_AMOUNT.test(part) ||
    /payment hash|preimage/i.test(part) ||
    AMOUNT.some((pattern) => pattern.test(part)) ||
    BARE_REFERENCE.test(part) ||
    SNAKE_TAG.test(key) ||
    FEE_REMARK.test(part)
  );
}

/** Whitespace collapsed, trimmed. */
const normal = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * The human description in an imported note, or undefined when only technical text remains.
 * Importers join several cells with ` · `; each part is judged on its own and duplicates go.
 */
export function importedDescriptionText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const piece of raw.split(/\s+·\s+|\r?\n/)) {
    const part = normal(piece);
    if (!part || isTechnical(part)) continue;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(part);
  }
  return kept.length ? kept.join(' · ') : undefined;
}

/**
 * Every imported description that names an on-chain transaction: trades linked to a txid and
 * Lightning ledger entries that name one (channel opens and closes, swaps, deposits and
 * withdrawals). `extra` carries descriptions of other records, such as confirmed outside-payment
 * matches, in the same shape. Technical-only texts are dropped here.
 */
export function collectImportedDescriptions(
  workspace: Workspace,
  extra: readonly ImportedDescription[] = [],
): ImportedDescription[] {
  const result: ImportedDescription[] = [];
  const add = (description: ImportedDescription) => {
    const text = importedDescriptionText(description.text);
    if (text) result.push({ ...description, text });
  };
  for (const trade of workspace.trades?.entries ?? [])
    if (trade.txid && trade.note)
      add({ txid: trade.txid, text: trade.note, origin: 'trade', sourceId: trade.id });
  for (const ledger of workspace.lightning?.ledgers ?? [])
    for (const entry of ledger.entries)
      if (entry.txid && entry.note)
        add({
          txid: entry.txid,
          text: entry.note,
          origin: 'lightning',
          sourceId: `${ledger.counterpartyId}:${entry.id}`,
        });
  for (const description of extra) add(description);
  return result;
}

export interface ImportedNotesIssue {
  id: string;
  reason: 'note-full';
}

export interface ImportedNotesPlan {
  /** The workspace the plan was made for; applying to any other is refused. */
  source: Workspace;
  next: Workspace;
  /** One entry per field written, in the shape of the label import review. */
  changes: LabelChange[];
  /** Transactions the plan writes to. */
  transactionCount: number;
  /** Descriptions per transaction reference, for the review. */
  sources: Record<string, ImportedDescriptionOrigin[]>;
  issues: ImportedNotesIssue[];
}

/** Whether `container` already holds `text`, ignoring case and runs of whitespace. */
function holds(container: string, text: string): boolean {
  return normal(container).toLowerCase().includes(normal(text).toLowerCase());
}

/** Plan the take-over of imported descriptions. Pure: the workspace is not changed. */
export function planImportedNotes(
  workspace: Workspace,
  extra: readonly ImportedDescription[] = [],
): ImportedNotesPlan {
  const grouped = new Map<string, { texts: string[]; origins: Set<ImportedDescriptionOrigin> }>();
  for (const description of collectImportedDescriptions(workspace, extra)) {
    let id: string;
    try {
      id = canonicalAnnotationReference(`tx:${description.txid}`, workspace.network);
    } catch {
      continue;
    }
    const group = grouped.get(id) ?? { texts: [], origins: new Set() };
    if (!group.texts.some((text) => text.toLowerCase() === description.text.toLowerCase()))
      group.texts.push(description.text);
    group.origins.add(description.origin);
    grouped.set(id, group);
  }
  const changes: LabelChange[] = [];
  const issues: ImportedNotesIssue[] = [];
  const sources: Record<string, ImportedDescriptionOrigin[]> = {};
  let entities: Record<string, Annotation> | undefined;
  for (const [id, group] of grouped) {
    const text = group.texts.join(' · ');
    const current = workspace.annotations.entities[id] ?? emptyAnnotation;
    let next: Annotation = current;
    if (!current.label.trim()) {
      const label = clampAnnotationText(text, MAX_ANNOTATION_LABEL_LENGTH).trim();
      changes.push({ id, target: 'label', before: current.label, after: label, original: text });
      next = { ...next, label };
    }
    // The note gets the text unless the label or the note already carries all of it.
    if (!holds(next.label, text) && !holds(current.note, text)) {
      const note = current.note ? `${current.note}\n${text}` : text;
      if (note.length > MAX_ANNOTATION_NOTE_LENGTH) issues.push({ id, reason: 'note-full' });
      else {
        changes.push({ id, target: 'note', before: current.note, after: note, original: text });
        next = { ...next, note };
      }
    }
    if (next === current) continue;
    entities ??= { ...workspace.annotations.entities };
    entities[id] = next;
    sources[id] = [...group.origins];
  }
  return {
    source: workspace,
    next: entities
      ? { ...workspace, annotations: { ...workspace.annotations, entities } }
      : workspace,
    changes,
    transactionCount: Object.keys(sources).length,
    sources,
    issues,
  };
}

/** Apply a reviewed plan as one edit. A plan made before the workspace changed is refused, so
 * the review always shows what is written. */
export function applyImportedNotes(workspace: Workspace, plan: ImportedNotesPlan): Workspace {
  if (
    workspace.id !== plan.source.id ||
    workspace.network !== plan.source.network ||
    workspace.annotations !== plan.source.annotations ||
    workspace.trades !== plan.source.trades ||
    workspace.lightning !== plan.source.lightning
  )
    throw new Error(
      'Workspace changed. Review the refreshed descriptions before taking them over.',
    );
  if (!plan.changes.length) return workspace;
  return { ...workspace, annotations: plan.next.annotations };
}
