// The texts the assistant may read, embedded at build time from Map Your Sats' own public
// documentation. Nothing is read from disk or the network at run time, and a model can only
// name a reference, never a path. Editing these documents changes what the assistant reads.
import faqDocument from '../../../../docs/faq.md?raw';
import privacyDocument from '../../../../docs/privacy.md?raw';
import userGuideDocument from '../../../../docs/user-guide.md?raw';

/**
 * Tax method text: an intentionally empty slot.
 *
 * The wording that explains cost-basis methods and their tax effect is written and approved
 * by the project owner; it is not derived from code, other documents or another product.
 * While this is `null`, the `tax-methods` reference is not offered and reading it is refused.
 */
export const TAX_METHODS_TEXT: string | null = null;

/** Thrown when a document no longer has a section a reference is cut from. */
export class AssistantReferenceSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantReferenceSourceError';
  }
}

/**
 * One level-2 section of a Markdown document, from its heading up to the next level-2
 * heading. Throws when the heading is missing, so a renamed section fails the tests instead
 * of silently emptying the reference.
 */
export function markdownSection(document: string, heading: string): string {
  const lines = document.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.indexOf(`## ${heading}`);
  if (start < 0) throw new AssistantReferenceSourceError(`Section "${heading}" is missing.`);
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith('## ')) end += 1;
  return lines.slice(start, end).join('\n').trim();
}

const normalized = (document: string): string => document.replace(/\r\n?/g, '\n').trim();

/** Words a section about the assistant must use, one per tier, case ignored. */
export const ASSISTANT_TIER_WORDS = ['local', 'TEE', 'cloud'] as const;

/**
 * Whether a document describes the assistant: it has a level-2 section whose heading names
 * the assistant and whose text names every tier. The privacy and FAQ documents answer "what
 * leaves my computer"; until they cover the assistant, the assistant would read an answer
 * that leaves out its own chat, so they are not offered.
 */
export function describesAssistant(document: string): boolean {
  const headings = normalized(document)
    .split('\n')
    .filter((line) => line.startsWith('## ') && /assistant/i.test(line))
    .map((line) => line.slice(3));
  return headings.some((heading) => {
    const section = markdownSection(document, heading).toLowerCase();
    return ASSISTANT_TIER_WORDS.every((word) => section.includes(word.toLowerCase()));
  });
}

/** A whole document, or `null` while it does not describe the assistant. */
const documentAboutAssistant = (document: string): string | null =>
  describesAssistant(document) ? normalized(document) : null;

/** Source text of each documentation reference, read lazily so a missing section is caught. */
export const ASSISTANT_REFERENCE_SOURCES = {
  privacy: () => documentAboutAssistant(privacyDocument),
  faq: () => documentAboutAssistant(faqDocument),
  provenance: () => markdownSection(userGuideDocument, 'Provenance'),
  'tax-methods': () => TAX_METHODS_TEXT,
} as const satisfies Record<string, () => string | null>;
