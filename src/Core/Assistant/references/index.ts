// Reference texts the assistant reads by allowlisted name (adapted from Kassiber's
// `skills.rs`: references embedded at build time, read by name, never from disk). The content
// is Map Your Sats' own public documentation, not Kassiber's.
import { z } from 'zod';
import { defineAssistantTool, isPlainToolText } from '../tools/contracts';
import { CORE_TOOL_NAMES } from '../tools/coreToolNames';
import { ASSISTANT_TIERS } from '../vocabulary';
import { ASSISTANT_REFERENCE_SOURCES } from './sources';

/** Every reference name, in the order the index lists them. `index` is generated. */
export const ASSISTANT_REFERENCE_NAMES = [
  'index',
  'privacy',
  'faq',
  'provenance',
  'tax-methods',
] as const;
export type AssistantReferenceName = (typeof ASSISTANT_REFERENCE_NAMES)[number];

/** Upper bound of one reference's content, so one read cannot flood a turn. */
export const MAX_REFERENCE_CHARS = 16_000;

/** What each reference covers, as the index shows it. */
export const ASSISTANT_REFERENCE_DESCRIPTIONS: Readonly<Record<AssistantReferenceName, string>> = {
  index: 'This list.',
  privacy:
    'Privacy and threat model: what is stored where, what leaves the computer, who can see what, and the limits of the protection.',
  faq: 'Frequently asked questions: what the app is and is not, nodes, Lightning and Liquid, KYC classes, CoinJoins, exchange accounts, undo, passwords.',
  provenance:
    'How Provenance works: coin statuses, the worklists for inflows and outflows, accounts and swaps, coins, sources, possible own wallets.',
  'tax-methods': 'How the cost-basis methods work and what they mean for taxes.',
};

/** One reference as a tool returns it. */
export interface AssistantReference {
  name: AssistantReferenceName;
  content: string;
}

function sourceText(name: Exclude<AssistantReferenceName, 'index'>): string | null {
  const text: string | null = ASSISTANT_REFERENCE_SOURCES[name]();
  return text && text.trim() ? text : null;
}

/**
 * The names that can be read now: `index` and every reference with content. The empty
 * tax-methods slot is left out until its text exists, and so are the privacy and FAQ
 * documents until they describe the assistant (see `describesAssistant`).
 */
export function availableAssistantReferenceNames(): AssistantReferenceName[] {
  return ASSISTANT_REFERENCE_NAMES.filter((name) => name === 'index' || sourceText(name) !== null);
}

/** The generated index: one line per readable reference. */
export function assistantReferenceIndex(): string {
  const lines = availableAssistantReferenceNames().map(
    (name) => `- ${name}: ${ASSISTANT_REFERENCE_DESCRIPTIONS[name]}`,
  );
  return [
    'Map Your Sats reference texts. Read one by name for detail on how the app works.',
    'They describe the app, not this workspace: use the workspace tools for its facts.',
    ...lines,
  ].join('\n');
}

const isReferenceName = (name: unknown): name is AssistantReferenceName =>
  typeof name === 'string' && (ASSISTANT_REFERENCE_NAMES as readonly string[]).includes(name);

/**
 * One reference by allowlisted name, or `undefined` for any other name and for a slot without
 * text. Never reads a path: the name only selects embedded text.
 */
export function readAssistantReference(name: unknown): AssistantReference | undefined {
  if (!isReferenceName(name)) return undefined;
  const content = name === 'index' ? assistantReferenceIndex() : sourceText(name);
  if (content === null) return undefined;
  return { name, content };
}

/** Arguments of `read_reference`: one of the names readable when the catalogue is built. */
export function readReferenceParameters() {
  const names = availableAssistantReferenceNames();
  return z.strictObject({
    name: z
      .enum(names as [AssistantReferenceName, ...AssistantReferenceName[]])
      .describe('Reference name; "index" lists them.'),
  });
}

/** Catalogue name of the reference tool. */
export const READ_REFERENCE_TOOL = CORE_TOOL_NAMES.readReference;

/**
 * The reference tool (Kassiber's `read_skill_reference`). A local read with no workspace
 * data, offered on every tier. The executor runs it with `readAssistantReference(args.name)`;
 * the projection keeps the two fields by name.
 */
export function createReadReferenceTool() {
  return defineAssistantTool<{ name: AssistantReferenceName }, AssistantReference>({
    name: READ_REFERENCE_TOOL,
    area: 'core',
    description:
      'Read a Map Your Sats reference text about how the app works. Start with "index" to see the list. It describes the app, never this workspace.',
    parameters: readReferenceParameters(),
    kind: 'read',
    egresses: false,
    reversible: false,
    onceOnly: false,
    tiers: [...ASSISTANT_TIERS],
    summary: 'Read a reference text',
    describeCall: (args) => `Read the reference "${args.name}"`,
    project: (result) => ({ name: result.name, content: result.content }),
  });
}

/** Checks one reference text: plain, bounded, non-empty. Used by the tests. */
export const isValidAssistantReferenceText = (text: string): boolean =>
  text.trim().length > 0 && text.length <= MAX_REFERENCE_CHARS && isPlainToolText(text);
