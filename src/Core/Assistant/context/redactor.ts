import {
  ASSISTANT_REDACTED,
  isSecretKeyName,
  type AssistantNeverSentItem,
  type AssistantRedactionFinding,
  type AssistantRedactionResult,
  type AssistantRedactor,
} from '../redaction';
import { isRemoteTier, type AssistantTier } from '../vocabulary';
import type { Workspace } from '../../Workspace/workspace';
import {
  API_KEYS,
  BASE58_TOKEN,
  BECH32_ADDRESS,
  BECH32_SECRET,
  classifyBase58Token,
  DESCRIPTOR,
  EXTENDED_KEY_PREFIX,
  FILE_NAMES,
  LONG_HEX,
  SERVICE_URLS,
} from './identifiers';

/** A value the app knows is secret, such as a wallet's account key or the provider's API key. */
export interface AssistantKnownSecret {
  item: AssistantNeverSentItem;
  value: string;
}

/** Known secrets shorter than this are not searched for; they would match ordinary words. */
const MIN_KNOWN_SECRET_LENGTH = 4;

const KEY_NAME_ITEMS: readonly [RegExp, AssistantNeverSentItem][] = [
  [/descriptor/, 'descriptor'],
  [/blinding/, 'blinding-key'],
  [/[xyztuv]pub/, 'extended-public-key'],
  [/token|apikey|authorization|cookie|credential/, 'api-key'],
  [/url|endpoint/, 'service-url'],
  [/filename|filepath/, 'file-name'],
  [/workspacename/, 'workspace-name'],
];

/** The never-sent item a secret field name stands for; private material when unsure. */
function itemOfKeyName(name: string): AssistantNeverSentItem {
  const normalized = name.toLowerCase().replace(/[\s._-]/g, '');
  return KEY_NAME_ITEMS.find(([pattern]) => pattern.test(normalized))?.[1] ?? 'private-material';
}

/** A path segment from the packet's own structure; anything else is not repeated. */
const pathSegment = (key: string | number) =>
  typeof key === 'number' || /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key) ? String(key) : '*';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The known secrets of a workspace: account keys of Bitcoin wallets, Liquid descriptors and
 * the blinding and account keys inside them, and the workspace name.
 */
export function assistantWorkspaceSecrets(
  workspace: Pick<Workspace, 'name' | 'wallets'>,
): AssistantKnownSecret[] {
  const secrets: AssistantKnownSecret[] = [{ item: 'workspace-name', value: workspace.name }];
  for (const wallet of workspace.wallets.definitions)
    secrets.push({ item: 'extended-public-key', value: wallet.key });
  for (const wallet of workspace.wallets.liquid ?? []) {
    secrets.push({ item: 'descriptor', value: wallet.descriptor });
    for (const [hex] of wallet.descriptor.matchAll(/[0-9a-fA-F]{64}/g))
      secrets.push({ item: 'blinding-key', value: hex });
    for (const [key] of wallet.descriptor.matchAll(EXTENDED_KEY_PREFIX))
      secrets.push({ item: 'extended-public-key', value: key });
  }
  return secrets;
}

interface Detector {
  item: AssistantNeverSentItem;
  pattern: RegExp;
  /** Further check of a match; the match is removed when it returns an item. */
  check?: (match: string) => AssistantNeverSentItem | undefined;
}

/**
 * Detectors in the order they run. A descriptor goes before the keys inside it, URLs before
 * paths. Every replacement is `ASSISTANT_REDACTED`, which no detector matches.
 */
function detectors(tier: AssistantTier, known: readonly AssistantKnownSecret[]): Detector[] {
  const remote = isRemoteTier(tier);
  const list: Detector[] = known
    .filter(({ value }) => value.trim().length >= MIN_KNOWN_SECRET_LENGTH)
    .sort((a, b) => b.value.length - a.value.length)
    .map(({ item, value }) => ({ item, pattern: new RegExp(escapeRegExp(value.trim()), 'gi') }));
  list.push(
    { item: 'descriptor', pattern: DESCRIPTOR },
    ...SERVICE_URLS.map((pattern) => ({ item: 'service-url' as const, pattern })),
    {
      item: 'extended-public-key',
      pattern: EXTENDED_KEY_PREFIX,
      check: (match) => (/^[a-zA-Z]prv/.test(match) ? 'private-material' : 'extended-public-key'),
    },
    {
      item: 'private-material',
      pattern: BASE58_TOKEN,
      check: (match) => {
        const kind = classifyBase58Token(match);
        // The never-sent list has no item for on-chain identifiers, so an address left in
        // text on a remote tier is reported under the strictest one.
        if (kind === 'address') return remote ? 'private-material' : undefined;
        return kind;
      },
    },
    { item: 'private-material', pattern: BECH32_SECRET },
    ...API_KEYS.map((pattern) => ({ item: 'api-key' as const, pattern })),
    ...FILE_NAMES.map((pattern) => ({ item: 'file-name' as const, pattern })),
  );
  if (remote)
    list.push(
      // Placeholders stand for every txid and address on remote tiers, so a remaining one is
      // a leak; a bare hex run may equally be a raw or blinding key.
      { item: 'private-material', pattern: BECH32_ADDRESS },
      { item: 'private-material', pattern: LONG_HEX },
    );
  return list;
}

function redactText(
  text: string,
  list: readonly Detector[],
  path: string,
  findings: AssistantRedactionFinding[],
): string {
  let result = text;
  for (const { item, pattern, check } of list) {
    result = result.replace(pattern, (match) => {
      const found = check ? check(match) : item;
      if (!found) return match;
      findings.push({ item: found, path });
      return ASSISTANT_REDACTED;
    });
  }
  return result;
}

/**
 * The secret floor over a packet or message text. Fields named after secrets are blanked
 * whatever they hold; every string is searched for the workspace's known secrets and for the
 * shapes of keys, descriptors, URLs, file names and API keys. On remote tiers any remaining
 * txid, long hex run or address is removed as well. Pure; never throws on content.
 */
export function createAssistantRedactor(
  known: readonly AssistantKnownSecret[] = [],
): AssistantRedactor {
  return {
    redact<T>(value: T, tier: AssistantTier): AssistantRedactionResult<T> {
      const list = detectors(tier, known);
      const findings: AssistantRedactionFinding[] = [];
      // Objects on the current path only: a cycle is cut, a shared value is visited again.
      const ancestors = new Set<object>();
      const visit = (node: unknown, path: string[]): unknown => {
        if (typeof node === 'string') return redactText(node, list, path.join('.'), findings);
        if (!node || typeof node !== 'object') return node;
        if (ancestors.has(node)) return ASSISTANT_REDACTED;
        ancestors.add(node);
        let copy: unknown;
        if (Array.isArray(node))
          copy = node.map((entry, index) => visit(entry, [...path, pathSegment(index)]));
        else {
          const record: Record<string, unknown> = {};
          for (const [key, entry] of Object.entries(node)) {
            const childPath = [...path, pathSegment(key)];
            if (isSecretKeyName(key)) {
              if (entry !== undefined && entry !== null && entry !== '')
                findings.push({ item: itemOfKeyName(key), path: childPath.join('.') });
              record[key] = ASSISTANT_REDACTED;
            } else record[key] = visit(entry, childPath);
          }
          copy = record;
        }
        ancestors.delete(node);
        return copy;
      };
      return { value: visit(value, []) as T, findings };
    },
  };
}
