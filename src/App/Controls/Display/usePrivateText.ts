import { useMemo } from 'react';
import type { UndoEntry } from '../../../Core/Workspace/Session/WorkspaceStore';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { PRIVATE_MASK, usePrivacyMode } from '../../privacyMode';
import { bitcoinWalletViews } from '../../../Core/Workspace/Wallets/walletKinds';

/**
 * Masks identifying values inside free text composed elsewhere, such as notices, progress messages
 * and undo descriptions, whose values are no longer separable from the sentence. Prefer masking the
 * value where it is rendered; use this only for text that arrives already assembled.
 *
 * Identifiers and amounts come before names in one alternation, so the leftmost match wins and a
 * name such as `BTC` cannot take the unit away from an amount and leave its digits visible.
 */
const IDENTIFIER_PATTERNS = [
  // Output descriptors as a whole, including key origins, derivation paths and checksum.
  String.raw`\b(?:sh|wsh|wpkh|pkh|tr|rawtr|combo|addr|raw|pk|multi|sortedmulti|multi_a|sortedmulti_a)\([^\s]*\)(?:#[0-9a-z]{8})?`,
  // Extended public keys, with an optional key origin and derivation suffix.
  String.raw`(?:\[[0-9a-fA-F]{8}(?:\/\d+['hH]?)*\])?\b[xyzXYZtuvUV]pub[1-9A-HJ-NP-Za-km-z]{100,}(?:\/(?:\d+|\*)['hH]?)*`,
  // Transaction IDs and outpoints, full or abbreviated by `short()`.
  String.raw`\b[0-9a-fA-F]{64}(?::\d+)?\b`,
  String.raw`\b[0-9A-Za-z]{6,}(?:\.\.\.|…)[0-9A-Za-z]{6,}(?::\d+)?`,
  // Bech32 and base58 addresses.
  String.raw`\b(?:bc|tb|bcrt)1[02-9ac-hj-np-z]{8,}\b`,
  String.raw`\b(?:BC|TB|BCRT)1[02-9AC-HJ-NP-Z]{8,}\b`,
  String.raw`\b[123mn][1-9A-HJ-NP-Za-km-z]{25,34}\b`,
  // Amounts: bitcoin, satoshis (not fee rates) and euros.
  String.raw`[+\-−]?\d[\d.,'    ]*\s?(?:BTC|sats?\b(?!\/)|EUR\b|€)`,
  String.raw`[+\-−]?(?:€|EUR)\s?\d[\d.,'   ]*`,
];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function identifyingPattern(names: Iterable<string>): RegExp {
  const sorted = [...new Set([...names].map((name) => name.trim()).filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  const alternatives = [...IDENTIFIER_PATTERNS];
  if (sorted.length)
    alternatives.push(
      `(?<![\\p{L}\\p{N}])(?:${sorted.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    );
  return new RegExp(alternatives.map((pattern) => `(?:${pattern})`).join('|'), 'gu');
}

/** Builds one masking function for a fixed set of names, reusable across many texts. */
export function identifyingTextMask(names: Iterable<string> = []): (text: string) => string {
  const pattern = identifyingPattern(names);
  // `replace` restarts a global pattern from the beginning on every call.
  return (text) => text.replace(pattern, PRIVATE_MASK);
}

export function maskIdentifyingText(text: string, names: Iterable<string> = []): string {
  return identifyingTextMask(names)(text);
}

/** User-entered names in a workspace that privacy mode hides wherever they appear in text. */
export function workspaceNames(workspace: Workspace | undefined): string[] {
  if (!workspace) return [];
  const names = [workspace.name];
  for (const wallet of bitcoinWalletViews(workspace.wallets)) names.push(wallet.name);
  for (const annotation of Object.values(workspace.annotations.entities))
    names.push(annotation.label);
  for (const tag of workspace.annotations.tags ?? []) names.push(tag.name);
  return names;
}

/** The undo and redo steps whose descriptions can name values that the current state lacks. */
interface UndoSteps {
  history: readonly UndoEntry[];
  redoHistory: readonly UndoEntry[];
}

/** Names per workspace snapshot; undo steps keep their snapshots, so each is read once. */
const namesBySnapshot = new WeakMap<Workspace, readonly string[]>();
function snapshotNames(workspace: Workspace): readonly string[] {
  let names = namesBySnapshot.get(workspace);
  if (!names) namesBySnapshot.set(workspace, (names = workspaceNames(workspace)));
  return names;
}

/** Names seen while one notice was shown, kept for as long as that notice object lives. */
const namesByNotice = new WeakMap<object, Set<string>>();

/**
 * Returns a function that masks identifying values in assembled text while privacy mode is on,
 * including the names entered in the given workspace. Given its undo steps, it also masks names
 * that only an undo or redo state still holds, such as a tag whose creation was undone while its
 * notice and Redo description still name it, even after further steps were undone.
 *
 * Given the notice being shown, it keeps masking every name seen while that notice was shown,
 * because a later edit clears Redo and drops the only state that still held an undone name.
 */
export function usePrivateText(
  workspace?: Workspace,
  steps?: UndoSteps,
  notice?: object,
): (text: string) => string {
  const on = usePrivacyMode();
  const history = steps?.history;
  const redoHistory = steps?.redoHistory;
  return useMemo(() => {
    if (!on && !notice) return unchanged;
    let names = stepNames(workspace, history, redoHistory);
    if (notice) {
      const seen = namesByNotice.get(notice) ?? new Set<string>();
      for (const name of names) seen.add(name);
      namesByNotice.set(notice, seen);
      names = seen;
    }
    return on ? identifyingTextMask(names) : unchanged;
  }, [on, workspace, history, redoHistory, notice]);
}

const unchanged = (text: string) => text;

/** The names of the current state and every undo and redo state, each snapshot read once. */
function stepNames(
  workspace: Workspace | undefined,
  history: readonly UndoEntry[] = [],
  redoHistory: readonly UndoEntry[] = [],
): Set<string> {
  const snapshots = new Set<Workspace>();
  if (workspace) snapshots.add(workspace);
  for (const entry of [...history, ...redoHistory]) snapshots.add(entry.workspace);
  const names = new Set<string>();
  for (const snapshot of snapshots) for (const name of snapshotNames(snapshot)) names.add(name);
  return names;
}
