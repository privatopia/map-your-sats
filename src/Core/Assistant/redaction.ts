import type { AssistantTier } from './vocabulary';

/**
 * The secret floor: what never leaves the app in an assistant request, on any tier, whatever
 * the user chooses (`onchain-identifier`: on any remote tier). The context builders do not select these items in the first place; the
 * redactor runs over the finished packet and the assembled messages as a second line.
 */
export const ASSISTANT_NEVER_SENT = [
  /** Extended public keys and account keys (xpub, ypub, zpub, tpub and their kin). */
  'extended-public-key',
  /** Output descriptors, Bitcoin and Liquid (CT) alike. */
  'descriptor',
  /** SLIP-77 master blinding keys and per-script blinding keys. */
  'blinding-key',
  /** Seeds, mnemonics, passphrases, private keys (xprv, WIF) and workspace passwords. */
  'private-material',
  /** API keys and tokens of the assistant provider or any other service. */
  'api-key',
  /** Backend, Core, Electrum, mempool and provider URLs. */
  'service-url',
  /** Names and paths of imported or exported files. */
  'file-name',
  /** The workspace name, which is public in the saved index and would link the request. */
  'workspace-name',
  /**
   * Real transaction IDs, outpoints and addresses, and hex runs that may be one. Sent only on
   * the local tier, as structured fields; on remote tiers placeholders stand in for them.
   */
  'onchain-identifier',
] as const;
export type AssistantNeverSentItem = (typeof ASSISTANT_NEVER_SENT)[number];

/**
 * Fragments of field names whose values are blanked wherever they occur, compared against the
 * name in lower case with `-`, `_`, `.` and spaces removed. A floor under everything that
 * leaves: matching a harmless field costs an answer, missing a secret costs the user.
 */
export const ASSISTANT_SECRET_KEY_FRAGMENTS: readonly string[] = [
  'descriptor',
  'blinding',
  'xpub',
  'ypub',
  'zpub',
  'tpub',
  'upub',
  'vpub',
  'xprv',
  'tprv',
  'privkey',
  'privatekey',
  'masterkey',
  'seed',
  'mnemonic',
  'passphrase',
  'password',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'wif',
  'url',
  'endpoint',
  'filename',
  'filepath',
  'workspacename',
];

const normalizeKeyName = (name: string) => name.toLowerCase().replace(/[\s._-]/g, '');

/** Whether a field of this name must be blanked before anything is sent. */
export function isSecretKeyName(name: string): boolean {
  const normalized = normalizeKeyName(name);
  return ASSISTANT_SECRET_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

/** What replaces a removed value in the preview and in what is sent. */
export const ASSISTANT_REDACTED = '[removed]';

/** One removed value. Never holds the value itself. */
export interface AssistantRedactionFinding {
  item: AssistantNeverSentItem;
  /** Field names and array indexes from the packet's own structure, such as
   * `context.transaction.outputs.2.label`; never text taken from user data. */
  path: string;
}

export interface AssistantRedactionResult<T> {
  /** A copy with every finding replaced by `ASSISTANT_REDACTED`. */
  value: T;
  findings: readonly AssistantRedactionFinding[];
}

/**
 * Removes never-sent values from a packet or from message text. Pure; it never throws on
 * content, never logs, and its findings never contain the removed value. Callers add the
 * `content-redacted` notice when findings are present. The tier is an input because what
 * counts as a leak can be stricter on remote tiers (a bare 64-character hex string is a
 * txid on the local tier and must have become a placeholder on the others).
 */
export interface AssistantRedactor {
  redact<T>(value: T, tier: AssistantTier): AssistantRedactionResult<T>;
}
