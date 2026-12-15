import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import { addressToScriptHash, type Network } from '../../Bitcoin/index';
import { findPrivateMaterial, type PrivateMaterialKind } from './privateMaterial';
import {
  deriveMultisigAddresses,
  MultisigKeyError,
  multisigPolicyKey,
  normalizeCosignerKey,
  originMatchesKey,
  type MultisigPolicy,
} from './multisig';
import {
  MAX_MULTISIG_KEYS,
  MAX_SCAN_FLOOR,
  type KeyOrigin,
  type MultisigCosigner,
  type MultisigScriptType,
} from './wallets';

/**
 * One parser for the multisig wallet files people export: output descriptors (Sparrow, Keeper,
 * Nunchuk, Bitcoin Core), BSMS records (BIP-129) in the three path notations in use (`/**`,
 * Sparrow's `/<0;1>/*`, Nunchuk's `/*`), Coldcard and BlueWallet vault text, Caravan and Specter
 * JSON, and bare Electrum cosigner keys. Each ends in the same `MultisigPolicy`. Fingerprints and
 * origin paths are kept when they agree with their key and are never required.
 *
 * Text holding private material (extended private keys, WIF keys, seed phrases, bare 64-character
 * hex keys) is refused whole before anything is parsed. Error messages never repeat the input.
 */

export const MAX_MULTISIG_IMPORT_TEXT = 20_000;

export type MultisigImportFormat =
  'descriptor' | 'bsms' | 'coldcard' | 'caravan' | 'specter' | 'electrum-keys';

/** How the file wrote the cosigners' receive and change branches. */
export type MultisigPathNotation =
  /** BIP-389 `/<0;1>/*` (Sparrow, Keeper). */
  | 'multipath'
  /** BIP-129 `/**`. */
  | 'bip129'
  /** Nunchuk's `/*`, read as receive `/0/*` and change `/1/*`. */
  | 'any'
  /** A receive descriptor `/0/*`, with or without its change twin `/1/*`. */
  | 'receive-change'
  /** Implied by the format: Coldcard, BlueWallet, Caravan and Electrum derive `/0/*`, `/1/*`. */
  | 'implied';

export type MultisigImportNote =
  /** Nunchuk-style `/*` was read as branches 0 and 1. */
  | 'any-path-read-as-branches'
  /** Only the receive descriptor was given; change is the same with `/1/*`. */
  | 'change-implied'
  /** A key origin did not match its key and was left out. */
  | 'origin-dropped'
  /** A SLIP-132 key prefix named another script type than the descriptor; the descriptor won. */
  | 'prefix-ignored'
  /** The file starts at an address index above 0; every address up to it, and the gap after
   * it, is scanned. */
  | 'starting-index';

export const MULTISIG_IMPORT_NOTE_MESSAGES: Record<MultisigImportNote, string> = {
  'any-path-read-as-branches':
    'The keys end in /*. They were read as receive branch 0 and change branch 1; compare the first addresses with your wallet.',
  'change-implied':
    'Only the receive descriptor was given. Change addresses use the same keys with branch 1.',
  'origin-dropped':
    'A fingerprint or key path did not match its key and was left out. Addresses do not depend on it.',
  'prefix-ignored':
    'A key prefix names another script type than the descriptor. The descriptor was followed.',
  'starting-index':
    'The file starts at a later address. Every address up to it is checked, and the gap limit counts from there.',
};

/** Highest starting address index a file may state; the scan floor holds it and the gap after it. */
export const MAX_MULTISIG_STARTING_INDEX = MAX_SCAN_FLOOR - 1_000;

/** The scan floor of a wallet whose file starts at a later address: every address up to it and
 * the gap after it are checked on both branches, so a first payment there is found. */
export function startingIndexScanFloor(
  startingIndex: number | undefined,
  gap: number,
): { receive: number; change: number } | undefined {
  if (!startingIndex) return undefined;
  // Addresses 0 to the starting index, then a full gap of unused ones after it.
  const floor = Math.min(MAX_SCAN_FLOOR, startingIndex + 1 + Math.max(1, Math.floor(gap)));
  return { receive: floor, change: floor };
}

export interface MultisigImport {
  format: MultisigImportFormat;
  pathNotation: MultisigPathNotation;
  policy: MultisigPolicy;
  /** The wallet's name from the file, if it has one (at most 255 characters). */
  name?: string;
  /** The first receive address the file states (BSMS line 4); checked against the keys. */
  firstAddress?: string;
  /** Caravan's `startingAddressIndex` above 0: the wallet's first used address index. */
  startingIndex?: number;
  notes: MultisigImportNote[];
}

export type MultisigImportErrorCode =
  | PrivateMaterialKind
  | 'too-long'
  | 'empty'
  | 'unrecognized'
  | 'checksum'
  | 'script-unsupported'
  | 'key-invalid'
  | 'key-network'
  | 'key-duplicate'
  | 'path-missing'
  | 'path-unsupported'
  | 'path-mixed'
  | 'threshold'
  | 'too-many-keys'
  | 'descriptors-differ'
  | 'receive-missing'
  | 'bsms-version'
  | 'bsms-restrictions'
  | 'first-address-mismatch'
  | 'format-missing'
  | 'threshold-needed'
  | 'script-type-mixed'
  | 'network-mismatch'
  | 'quorum-mismatch'
  | 'starting-index-unsupported';

const MESSAGES: Record<MultisigImportErrorCode, string> = {
  'extended-private-key':
    'The multisig wallet was not added: the text contains an extended private key. Export the watch-only file with public keys only.',
  wif: 'The multisig wallet was not added: the text contains a private key. Export the watch-only file with public keys only.',
  seed: 'The multisig wallet was not added: the text contains a recovery phrase. Export the watch-only file with public keys only.',
  'raw-hex-key':
    'The multisig wallet was not added: the text contains a bare 64-character key. Export the watch-only file with extended public keys.',
  'too-long': 'The multisig wallet was not added: the text is too long for a wallet file.',
  empty: 'Paste a multisig descriptor or the contents of a multisig wallet file.',
  unrecognized:
    'This is not a multisig wallet file this app reads: a descriptor, BSMS, Coldcard or BlueWallet vault text, Caravan or Specter JSON.',
  checksum: 'The descriptor checksum does not match. Copy the descriptor again in full.',
  'script-unsupported':
    'Only wsh(sortedmulti), sh(wsh(sortedmulti)), sh(sortedmulti) and their multi forms are supported.',
  'key-invalid': 'Every cosigner must be an extended public key (xpub, Zpub and the like).',
  'key-network': 'A cosigner key belongs to another network than this workspace.',
  'key-duplicate': 'A multisig wallet lists the same key twice.',
  'path-missing': 'Every cosigner key needs its address path, such as /<0;1>/* or /**.',
  'path-unsupported':
    'A cosigner key uses an address path this app cannot follow. Supported: /<0;1>/*, /**, /*, /0/* and /1/*.',
  'path-mixed': 'The cosigner keys use different address paths.',
  threshold: 'The number of required signatures must be between 1 and the number of keys.',
  'too-many-keys': 'This script type holds fewer keys than the file lists.',
  'descriptors-differ': 'The descriptors in this text describe different wallets.',
  'receive-missing': 'The text holds a change descriptor but no receive descriptor.',
  'bsms-version': 'Only BSMS 1.0 records without encryption are supported.',
  'bsms-restrictions': 'The BSMS path restrictions are not /0/*,/1/* or No path restrictions.',
  'first-address-mismatch':
    'The first address in the file does not match the keys. The file may be damaged or for another network.',
  'format-missing':
    'The file does not say its script type (Format: P2WSH, P2SH-P2WSH or P2SH). Add the line or choose the type.',
  'threshold-needed':
    'These are cosigner keys without a policy. Enter how many signatures the wallet requires.',
  'script-type-mixed': 'The keys name different script types (for example Ypub and Zpub).',
  'network-mismatch': 'The file is for another network than this workspace.',
  'quorum-mismatch': 'The file lists another number of keys than its policy says.',
  'starting-index-unsupported': `The file's starting address index must be a whole number from 0 to ${MAX_MULTISIG_STARTING_INDEX.toLocaleString('en-US')}.`,
};

export class MultisigImportError extends Error {
  constructor(readonly code: MultisigImportErrorCode) {
    super(MESSAGES[code]);
    this.name = 'MultisigImportError';
  }
}

export interface MultisigImportOptions {
  /** Signatures required, for formats that do not say (bare Electrum cosigner keys). */
  threshold?: number;
  /** Script type for formats that may leave it out (a Coldcard file without `Format:`). */
  scriptType?: MultisigScriptType;
}

/** Refuse text that holds a private key, extended private key or recovery phrase. */
export function assertMultisigImportIsPublic(text: string): void {
  if (typeof text !== 'string' || text.length > MAX_MULTISIG_IMPORT_TEXT)
    throw new MultisigImportError('too-long');
  const kind = findPrivateMaterial(text);
  if (kind) throw new MultisigImportError(kind);
}

/** Parse any supported multisig wallet text into a policy whose addresses can be derived. */
export function parseMultisigImport(
  text: string,
  network: Network,
  options: MultisigImportOptions = {},
): MultisigImport {
  assertMultisigImportIsPublic(text);
  const trimmed = text.replace(/^﻿/, '').trim();
  if (!trimmed) throw new MultisigImportError('empty');
  let result: MultisigImport;
  if (trimmed.startsWith('{')) result = parseJson(trimmed, network);
  else {
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim());
    if (/^BSMS\s/i.test(lines[0])) result = parseBsms(lines, network);
    else if (lines.some((line) => /^(policy|format|derivation)\s*:/i.test(line)))
      result = parseColdcard(lines, network, options);
    else if (/(?:sorted)?multi(?:_a)?\(|^\s*(?:tr|wpkh|pkh|sh|wsh)\(/m.test(trimmed))
      result = parseDescriptorText(lines, network);
    else result = parseElectrumKeys(lines, network, options);
  }
  checkFirstAddress(result, network);
  return result;
}

interface ParsedDescriptor {
  policy: MultisigPolicy;
  /** Receive, change or both, by the keys' suffix. */
  branches: 'both' | 'receive' | 'change';
  notation: MultisigPathNotation;
  notes: MultisigImportNote[];
}

const KEY_EXPRESSION =
  /^(?:\[([0-9a-fA-F]{8})((?:\/(?:0|[1-9][0-9]{0,9})['hH]?)*)\])?([1-9A-HJ-NP-Za-km-z]{100,120})(\/.*)?$/;

/** Parse one descriptor, its checksum verified when it has one. */
export function parseMultisigDescriptor(text: string, network: Network): ParsedDescriptor {
  let body = text.trim();
  const hash = body.indexOf('#');
  if (hash >= 0) {
    const checksum = body.slice(hash + 1);
    body = body.slice(0, hash);
    if (!/^[a-z0-9]{8}$/.test(checksum) || descriptorChecksum(body) !== checksum)
      throw new MultisigImportError('checksum');
  }
  if (/\s/.test(body)) throw new MultisigImportError('unrecognized');
  let scriptType: MultisigScriptType;
  let inner: string;
  let match: RegExpExecArray | null;
  if ((match = /^wsh\(((?:sorted)?multi\(.*\))\)$/.exec(body))) {
    scriptType = 'p2wsh';
    inner = match[1];
  } else if ((match = /^sh\(wsh\(((?:sorted)?multi\(.*\))\)\)$/.exec(body))) {
    scriptType = 'p2sh-p2wsh';
    inner = match[1];
  } else if ((match = /^sh\(((?:sorted)?multi\(.*\))\)$/.exec(body))) {
    scriptType = 'p2sh';
    inner = match[1];
  } else throw new MultisigImportError('script-unsupported');
  const multi = /^(sorted)?multi\(([^()]*)\)$/.exec(inner);
  if (!multi) throw new MultisigImportError('script-unsupported');
  const sorted = multi[1] === 'sorted';
  const [thresholdText, ...keyTexts] = multi[2].split(',');
  if (!/^[1-9][0-9]?$/.test(thresholdText)) throw new MultisigImportError('threshold');
  const notes = new Set<MultisigImportNote>();
  const suffixes = new Set<string>();
  const cosigners: MultisigCosigner[] = [];
  for (const keyText of keyTexts) {
    const key = KEY_EXPRESSION.exec(keyText);
    if (!key) throw new MultisigImportError('key-invalid');
    const [, fingerprint, path, encoded, suffix] = key;
    if (!suffix) throw new MultisigImportError('path-missing');
    suffixes.add(suffix);
    const cosigner = cosignerFrom(encoded, network, notes, scriptType, fingerprint, path);
    cosigners.push(cosigner);
  }
  if (suffixes.size > 1) throw new MultisigImportError('path-mixed');
  const suffix = [...suffixes][0];
  let branches: ParsedDescriptor['branches'];
  let notation: MultisigPathNotation;
  switch (suffix) {
    case '/<0;1>/*':
      branches = 'both';
      notation = 'multipath';
      break;
    case '/**':
      branches = 'both';
      notation = 'bip129';
      break;
    case '/*':
      branches = 'both';
      notation = 'any';
      notes.add('any-path-read-as-branches');
      break;
    case '/0/*':
      branches = 'receive';
      notation = 'receive-change';
      break;
    case '/1/*':
      branches = 'change';
      notation = 'receive-change';
      break;
    default:
      throw new MultisigImportError('path-unsupported');
  }
  const policy = checkedPolicy(
    { scriptType, threshold: Number(thresholdText), sorted, cosigners },
    network,
  );
  return { policy, branches, notation, notes: [...notes] };
}

function cosignerFrom(
  encoded: string,
  network: Network,
  notes: Set<MultisigImportNote>,
  scriptType: MultisigScriptType | undefined,
  fingerprint?: string,
  path?: string,
): MultisigCosigner & { impliedScriptType?: MultisigScriptType } {
  let normalized;
  try {
    normalized = normalizeCosignerKey(encoded, network);
  } catch (error) {
    if (error instanceof MultisigKeyError && /belongs to/.test(error.message))
      throw new MultisigImportError('key-network');
    throw new MultisigImportError('key-invalid');
  }
  if (scriptType && normalized.impliedScriptType && normalized.impliedScriptType !== scriptType)
    notes.add('prefix-ignored');
  let origin: KeyOrigin | undefined;
  if (fingerprint !== undefined) {
    origin = {
      fingerprint: fingerprint.toLowerCase(),
      path: (path ?? '').replace(/^\//, '').replace(/[hH]/g, "'"),
    };
    if (!originMatchesKey(origin, normalized)) {
      notes.add('origin-dropped');
      origin = undefined;
    }
  }
  return {
    key: normalized.key,
    ...(origin ? { origin } : {}),
    ...(normalized.impliedScriptType ? { impliedScriptType: normalized.impliedScriptType } : {}),
  };
}

/** Threshold, key count and duplicates, with the error codes of this module. */
function checkedPolicy(
  policy: Omit<MultisigPolicy, 'cosigners'> & {
    cosigners: (MultisigCosigner & { impliedScriptType?: MultisigScriptType })[];
  },
  network: Network,
): MultisigPolicy {
  const cosigners = policy.cosigners.map(({ key, origin }) => ({
    key,
    ...(origin ? { origin } : {}),
  }));
  if (cosigners.length < 1) throw new MultisigImportError('key-invalid');
  if (cosigners.length > MAX_MULTISIG_KEYS[policy.scriptType])
    throw new MultisigImportError('too-many-keys');
  if (
    !Number.isInteger(policy.threshold) ||
    policy.threshold < 1 ||
    policy.threshold > cosigners.length
  )
    throw new MultisigImportError('threshold');
  if (new Set(cosigners.map((cosigner) => cosigner.key)).size !== cosigners.length)
    throw new MultisigImportError('key-duplicate');
  const result: MultisigPolicy = {
    scriptType: policy.scriptType,
    threshold: policy.threshold,
    sorted: policy.sorted,
    cosigners,
  };
  // Derivation runs once here so that a key whose first child is invalid fails at import.
  try {
    deriveMultisigAddresses(result, network, 0, 0, 1);
  } catch {
    throw new MultisigImportError('key-invalid');
  }
  return result;
}

/** Several descriptors of one wallet (Sparrow writes multipath, receive and change) collapse
 * into one policy; descriptors of different wallets are refused. */
function combineDescriptors(parsed: readonly ParsedDescriptor[]): {
  policy: MultisigPolicy;
  notation: MultisigPathNotation;
  notes: MultisigImportNote[];
} {
  const identity = multisigPolicyKey(parsed[0].policy);
  if (parsed.some((item) => multisigPolicyKey(item.policy) !== identity))
    throw new MultisigImportError('descriptors-differ');
  const branches = new Set(parsed.map((item) => item.branches));
  const notes = new Set(parsed.flatMap((item) => item.notes));
  const both = parsed.find((item) => item.branches === 'both');
  if (!both && !branches.has('receive')) throw new MultisigImportError('receive-missing');
  if (!both && !branches.has('change')) notes.add('change-implied');
  // Keep the origins of the descriptor that has the most of them.
  const policy = [...parsed].sort(
    (a, b) =>
      b.policy.cosigners.filter((c) => c.origin).length -
      a.policy.cosigners.filter((c) => c.origin).length,
  )[0].policy;
  return { policy, notation: both?.notation ?? 'receive-change', notes: [...notes] };
}

const PATH_RESTRICTIONS = /^(?:\/0\/\*\s*,\s*\/1\/\*|\/0\/\*|no path restrictions)$/i;

function looksLikeAddress(line: string): boolean {
  return /^(?:bc1|tb1|bcrt1|[123mn])[0-9A-Za-z]{20,90}$/.test(line) && !/pub/.test(line);
}

function parseDescriptorText(lines: readonly string[], network: Network): MultisigImport {
  const descriptors: ParsedDescriptor[] = [];
  let firstAddress: string | undefined;
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    if (/multi(?:_a)?\(|^(?:tr|wpkh|pkh|sh|wsh)\(/.test(line))
      descriptors.push(parseMultisigDescriptor(line, network));
    else if (PATH_RESTRICTIONS.test(line)) continue;
    else if (looksLikeAddress(line) && firstAddress === undefined) firstAddress = line;
    else throw new MultisigImportError('unrecognized');
  }
  if (!descriptors.length) throw new MultisigImportError('unrecognized');
  const { policy, notation, notes } = combineDescriptors(descriptors);
  return {
    format: 'descriptor',
    pathNotation: notation,
    policy,
    ...(firstAddress ? { firstAddress } : {}),
    notes,
  };
}

/** BIP-129: `BSMS 1.0`, descriptor, path restrictions, first address. */
function parseBsms(lines: readonly string[], network: Network): MultisigImport {
  const content = lines.filter((line) => line.length > 0);
  if (content[0] !== 'BSMS 1.0' || content.length < 2 || content.length > 4)
    throw new MultisigImportError('bsms-version');
  const descriptor = parseMultisigDescriptor(content[1], network);
  if (descriptor.branches !== 'both' && descriptor.branches !== 'receive')
    throw new MultisigImportError('receive-missing');
  if (content[2] !== undefined && !PATH_RESTRICTIONS.test(content[2]))
    throw new MultisigImportError('bsms-restrictions');
  const notes = new Set(descriptor.notes);
  if (descriptor.branches === 'receive') notes.add('change-implied');
  if (content[3] !== undefined && !looksLikeAddress(content[3]))
    throw new MultisigImportError('unrecognized');
  return {
    format: 'bsms',
    pathNotation: descriptor.notation,
    policy: descriptor.policy,
    ...(content[3] ? { firstAddress: content[3] } : {}),
    notes: [...notes],
  };
}

const COLDCARD_FORMATS: Record<string, MultisigScriptType> = {
  P2WSH: 'p2wsh',
  'P2SH-P2WSH': 'p2sh-p2wsh',
  'P2WSH-P2SH': 'p2sh-p2wsh',
  P2SH: 'p2sh',
};

/** Coldcard multisig setup file; BlueWallet vault export uses the same text. */
function parseColdcard(
  lines: readonly string[],
  network: Network,
  options: MultisigImportOptions,
): MultisigImport {
  let name: string | undefined;
  let threshold: number | undefined;
  let total: number | undefined;
  let scriptType: MultisigScriptType | undefined;
  let derivation: string | undefined;
  const notes = new Set<MultisigImportNote>();
  const keys: { encoded: string; fingerprint: string; path?: string }[] = [];
  for (const line of lines) {
    if (!line) continue;
    const comment = /^#\s*derivation\s*:\s*(\S+)\s*$/i.exec(line);
    if (comment) {
      derivation = comment[1];
      continue;
    }
    if (line.startsWith('#')) continue;
    const field = /^([0-9A-Za-z][0-9A-Za-z ]*?)\s*:\s*(.*)$/.exec(line);
    if (!field) throw new MultisigImportError('unrecognized');
    const label = field[1].toLowerCase();
    const value = field[2].trim();
    if (/^[0-9a-f]{8}$/i.test(field[1])) {
      keys.push({ encoded: value, fingerprint: field[1].toLowerCase(), path: derivation });
      continue;
    }
    if (label === 'name') name = value.slice(0, 255) || undefined;
    else if (label === 'policy') {
      const policy = /^([0-9]{1,2})\s*(?:of|\/)\s*([0-9]{1,2})$/i.exec(value);
      if (!policy) throw new MultisigImportError('threshold');
      threshold = Number(policy[1]);
      total = Number(policy[2]);
    } else if (label === 'derivation') derivation = value;
    else if (label === 'format') {
      scriptType = COLDCARD_FORMATS[value.toUpperCase()];
      if (!scriptType) throw new MultisigImportError('script-unsupported');
    } else throw new MultisigImportError('unrecognized');
  }
  scriptType ??= options.scriptType;
  if (!scriptType) throw new MultisigImportError('format-missing');
  if (threshold === undefined) throw new MultisigImportError('threshold');
  if (!keys.length) throw new MultisigImportError('key-invalid');
  if (total !== undefined && total !== keys.length)
    throw new MultisigImportError('quorum-mismatch');
  const cosigners = keys.map((key) => {
    const path = key.path ? originPath(key.path) : undefined;
    return cosignerFrom(
      key.encoded,
      network,
      notes,
      scriptType,
      path === undefined ? undefined : key.fingerprint,
      path,
    );
  });
  return {
    format: 'coldcard',
    pathNotation: 'implied',
    policy: checkedPolicy({ scriptType, threshold, sorted: true, cosigners }, network),
    ...(name ? { name } : {}),
    notes: [...notes],
  };
}

/** `m/48h/0h/0h/2h` or `48'/0'/0'/2'` as `/48'/0'/0'/2'`; undefined when it is not a path. */
function originPath(text: string): string | undefined {
  const path = text.trim().replace(/^m(?=\/|$)/i, '');
  if (path === '') return '';
  if (!/^(?:\/(?:0|[1-9][0-9]{0,9})['hH]?)+$/.test(path)) return undefined;
  return path;
}

const CARAVAN_TYPES: Record<string, MultisigScriptType> = COLDCARD_FORMATS;

function parseJson(text: string, network: Network): MultisigImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new MultisigImportError('unrecognized');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new MultisigImportError('unrecognized');
  const record = data as Record<string, unknown>;
  if (Array.isArray(record.extendedPublicKeys)) return parseCaravan(record, network);
  if (typeof record.descriptor === 'string') {
    const descriptors = [record.descriptor];
    if (typeof record.change_descriptor === 'string') descriptors.push(record.change_descriptor);
    const parsed = descriptors.map((item) => parseMultisigDescriptor(item, network));
    const { policy, notation, notes } = combineDescriptors(parsed);
    const label =
      typeof record.label === 'string'
        ? record.label
        : typeof record.name === 'string'
          ? record.name
          : undefined;
    return {
      format: 'specter',
      pathNotation: notation,
      policy,
      ...(label?.trim() ? { name: label.trim().slice(0, 255) } : {}),
      notes,
    };
  }
  throw new MultisigImportError('unrecognized');
}

/** Caravan wallet configuration (`addressType`, `quorum`, `extendedPublicKeys`). */
function parseCaravan(record: Record<string, unknown>, network: Network): MultisigImport {
  const fileNetwork = typeof record.network === 'string' ? record.network.toLowerCase() : undefined;
  if (
    fileNetwork !== undefined &&
    (network === 'mainnet') !== (fileNetwork === 'mainnet' || fileNetwork === 'bitcoin')
  )
    throw new MultisigImportError('network-mismatch');
  const scriptType =
    typeof record.addressType === 'string'
      ? CARAVAN_TYPES[record.addressType.toUpperCase()]
      : undefined;
  if (!scriptType) throw new MultisigImportError('script-unsupported');
  const quorum = record.quorum as { requiredSigners?: unknown; totalSigners?: unknown } | undefined;
  const threshold = quorum?.requiredSigners;
  if (typeof threshold !== 'number') throw new MultisigImportError('threshold');
  const entries = record.extendedPublicKeys as unknown[];
  if (typeof quorum?.totalSigners === 'number' && quorum.totalSigners !== entries.length)
    throw new MultisigImportError('quorum-mismatch');
  const notes = new Set<MultisigImportNote>();
  const cosigners = entries.map((entry) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    if (typeof item.xpub !== 'string') throw new MultisigImportError('key-invalid');
    const fingerprint =
      typeof item.xfp === 'string' && /^[0-9a-f]{8}$/i.test(item.xfp) ? item.xfp : undefined;
    const path = typeof item.bip32Path === 'string' ? originPath(item.bip32Path) : undefined;
    return cosignerFrom(
      item.xpub.trim(),
      network,
      notes,
      scriptType,
      path === undefined ? undefined : fingerprint,
      path,
    );
  });
  const start = record.startingAddressIndex;
  if (
    start != null &&
    (typeof start !== 'number' ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start > MAX_MULTISIG_STARTING_INDEX)
  )
    throw new MultisigImportError('starting-index-unsupported');
  if (start) notes.add('starting-index');
  const name = typeof record.name === 'string' ? record.name.trim().slice(0, 255) : '';
  return {
    format: 'caravan',
    pathNotation: 'implied',
    policy: checkedPolicy({ scriptType, threshold, sorted: true, cosigners }, network),
    ...(name ? { name } : {}),
    ...(start ? { startingIndex: start } : {}),
    notes: [...notes],
  };
}

/**
 * Electrum has no multisig export; its wallet information lists each cosigner's master public
 * key. The prefix names the script type (`Zpub` P2WSH, `Ypub` P2SH-P2WSH, `xpub`/`tpub` P2SH)
 * and Electrum always sorts the keys. The threshold must be supplied.
 */
function parseElectrumKeys(
  lines: readonly string[],
  network: Network,
  options: MultisigImportOptions,
): MultisigImport {
  const tokens = lines
    .filter((line) => line && !line.startsWith('#'))
    .flatMap((line) => line.split(/[\s,]+/))
    .filter(Boolean);
  if (!tokens.length || tokens.some((token) => !/^[1-9A-HJ-NP-Za-km-z]{100,120}$/.test(token)))
    throw new MultisigImportError('unrecognized');
  const notes = new Set<MultisigImportNote>();
  const cosigners = tokens.map((token) => cosignerFrom(token, network, notes, undefined));
  const implied = new Set(cosigners.map((cosigner) => cosigner.impliedScriptType ?? 'p2sh'));
  if (implied.size > 1) throw new MultisigImportError('script-type-mixed');
  const scriptType = options.scriptType ?? [...implied][0];
  if (options.threshold === undefined) throw new MultisigImportError('threshold-needed');
  return {
    format: 'electrum-keys',
    pathNotation: 'implied',
    policy: checkedPolicy(
      { scriptType, threshold: options.threshold, sorted: true, cosigners },
      network,
    ),
    notes: [...notes],
  };
}

/** A stated first address must be the derived receive address 0, on this network. */
function checkFirstAddress(result: MultisigImport, network: Network): void {
  if (result.firstAddress === undefined) return;
  let given: string;
  try {
    given = addressToScriptHash(result.firstAddress, network);
  } catch {
    throw new MultisigImportError('first-address-mismatch');
  }
  if (deriveMultisigAddresses(result.policy, network, 0, 0, 1)[0].scripthash !== given)
    throw new MultisigImportError('first-address-mismatch');
}

/** The receive and change addresses to show next to a parsed file before it is added. */
export function multisigPreview(
  policy: MultisigPolicy,
  network: Network,
  count = 3,
): { receive: string[]; change: string[] } {
  return {
    receive: deriveMultisigAddresses(policy, network, 0, 0, count).map((item) => item.address),
    change: deriveMultisigAddresses(policy, network, 1, 0, count).map((item) => item.address),
  };
}
