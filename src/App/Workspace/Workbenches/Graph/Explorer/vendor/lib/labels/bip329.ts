// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Trimmed to the pieces graph label export needs: the record type, label truncation and the JSON
// Lines serializer. The parser, file IO and merge code are not vendored.

export type Bip329Type = 'tx' | 'addr' | 'pubkey' | 'input' | 'output' | 'xpub' | 'spscan';

export interface Bip329Record {
  type: Bip329Type;
  ref: string;
  label?: string;
  origin?: string;
  spendable?: boolean;
  [extra: string]: unknown;
}

/** BIP329's suggested maximum: longer labels are truncated. */
export const MAX_LABEL_LENGTH = 255;
/** Upstream's automatic labels start with this; they are not user labels. */
const AUTO_PREFIX = 'aie: ';
const AUTO_SEPARATOR = ' | ';

/** The user's part of a label: automatic parts are dropped. Empty when only automatic. */
export function userPart(label: string): string {
  if (label.startsWith(AUTO_PREFIX)) return '';
  const i = label.indexOf(AUTO_SEPARATOR + AUTO_PREFIX);
  return (i >= 0 ? label.slice(0, i) : label).trim();
}

/** First MAX_LABEL_LENGTH UTF-16 units, never splitting a surrogate pair. */
export function cut(s: string): string {
  const head = s.slice(0, MAX_LABEL_LENGTH);
  const last = head.charCodeAt(head.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? head.slice(0, -1) : head;
}

/** Serialize records as BIP329 JSON Lines (one object per line, `\n` after each). */
export function serializeBip329(records: readonly Bip329Record[]): string {
  return records.map((r) => JSON.stringify(r) + '\n').join('');
}
