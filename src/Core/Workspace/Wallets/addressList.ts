import { descriptorChecksum } from '../../Liquid/descriptorChecksum';
import { addressToScriptHash, isExtendedPublicKey, type Network } from '../../Bitcoin/index';
import { findPrivateMaterial, type PrivateMaterialKind } from './privateMaterial';

/**
 * Address-list wallets: a wallet made of addresses the user pastes, for wallets that only export
 * addresses (Muun, Bisq trade addresses, Electrum imported-address wallets). Accepted input: one
 * or more addresses per line (whitespace, comma or semicolon separated, `#` comments), Bitcoin
 * Core `addr(...)` descriptors (BIP-385, checksum checked when present, also inside
 * `importdescriptors` JSON), and the address CSV exports of Sparrow (`Index,Payment
 * Address,Derivation,Label`) and Specter (`Index,Address,Type,Label,Used,UTXO,Amount (BTC)`).
 *
 * Text holding private material is refused whole. Messages never repeat the input; rejected
 * entries are reported by line number only.
 */

/** Addresses per address-list wallet. */
export const MAX_ADDRESS_LIST_ADDRESSES = 10_000;
/** Longest text the parser reads: 10,000 CSV rows with labels fit. */
export const MAX_ADDRESS_LIST_TEXT = 2_000_000;
/** Rejected entries reported in detail; more are only counted. */
const MAX_REPORTED_REJECTIONS = 100;

export type AddressListFormat = 'plain' | 'descriptors' | 'sparrow-csv' | 'specter-csv' | 'csv';

export type AddressListRejection =
  /** Not an address on any network. */
  | 'invalid'
  /** A valid address of another network. */
  | 'other-network'
  /** An `addr(...)` descriptor with a wrong checksum. */
  | 'checksum'
  /** An extended public key: add it as a wallet instead. */
  | 'extended-key'
  /** A descriptor other than `addr(...)`. */
  | 'descriptor'
  /** Already in another address-list wallet (or the same one). */
  | 'known';

export const ADDRESS_LIST_REJECTION_MESSAGES: Record<AddressListRejection, string> = {
  invalid: 'not a Bitcoin address',
  'other-network': 'an address of another network',
  checksum: 'descriptor checksum does not match',
  'extended-key': 'an extended public key; add it as a wallet instead',
  descriptor: 'only addr(...) descriptors can be part of an address list',
  known: 'already in an address-list wallet',
};

export interface AddressListEntry {
  /** As the network encodes it; bech32 addresses in lowercase. */
  address: string;
  /** Electrum script hash of the address's locking script. */
  scripthash: string;
}

export interface ParsedAddressList {
  format: AddressListFormat;
  /** Valid addresses in input order, each once. */
  addresses: AddressListEntry[];
  /** Entries repeated in the input (counted once). */
  duplicates: number;
  /** Rejected entries by 1-based line number, the first 100. */
  rejected: { line: number; reason: AddressListRejection }[];
  /** All rejected entries, also past the first 100. */
  rejectedCount: number;
  /** A CSV label column was present. Labels are not imported here; BIP-329 import keeps them. */
  hadLabels: boolean;
}

export type AddressListErrorCode =
  | PrivateMaterialKind
  | 'too-long'
  | 'empty'
  | 'no-addresses'
  | 'too-many'
  | 'csv-no-address-column';

const MESSAGES: Record<AddressListErrorCode, string> = {
  'extended-private-key':
    'The address list was not added: the text contains an extended private key. Paste addresses only.',
  wif: 'The address list was not added: the text contains a private key. Paste addresses only.',
  seed: 'The address list was not added: the text contains a recovery phrase. Paste addresses only.',
  'raw-hex-key':
    'The address list was not added: the text contains a bare 64-character key. Paste addresses only.',
  'too-long': 'The address list was not added: the text is too long.',
  empty: 'Paste at least one address.',
  'no-addresses': 'The text contains no address of this network.',
  'too-many': `An address-list wallet holds at most ${MAX_ADDRESS_LIST_ADDRESSES.toLocaleString('en-US')} addresses.`,
  'csv-no-address-column': 'The CSV file has no column named Address or Payment Address.',
};

export class AddressListError extends Error {
  constructor(readonly code: AddressListErrorCode) {
    super(MESSAGES[code]);
    this.name = 'AddressListError';
  }
}

export interface AddressListOptions {
  /** Script hashes already in address-list wallets; such entries are rejected as `known`. */
  known?: ReadonlySet<string>;
  /** Addresses the target wallet may still take (default 10,000). */
  capacity?: number;
}

const OTHER_NETWORK: Record<Network, Network> = { mainnet: 'testnet4', testnet4: 'mainnet' };

/** Refuse text that holds a private key, extended private key or recovery phrase. */
export function assertAddressListIsPublic(text: string): void {
  if (typeof text !== 'string' || text.length > MAX_ADDRESS_LIST_TEXT)
    throw new AddressListError('too-long');
  const kind = findPrivateMaterial(text);
  if (kind) throw new AddressListError(kind);
}

/** Parse pasted addresses, `addr()` descriptors or an address CSV export. */
export function parseAddressList(
  text: string,
  network: Network,
  options: AddressListOptions = {},
): ParsedAddressList {
  assertAddressListIsPublic(text);
  const body = text.replace(/^﻿/, '');
  if (!body.trim()) throw new AddressListError('empty');
  const candidates = /^\s*[[{]/.test(body) ? jsonCandidates(body) : undefined;
  const read = candidates ? { format: 'descriptors' as const, candidates } : readCandidates(body);
  const capacity = Math.min(MAX_ADDRESS_LIST_ADDRESSES, options.capacity ?? Infinity);
  const seen = new Set<string>();
  const addresses: AddressListEntry[] = [];
  const rejected: ParsedAddressList['rejected'] = [];
  let rejectedCount = 0;
  let duplicates = 0;
  const reject = (line: number, reason: AddressListRejection) => {
    rejectedCount++;
    if (rejected.length < MAX_REPORTED_REJECTIONS) rejected.push({ line, reason });
  };
  for (const { line, token } of read.candidates) {
    const entry = readEntry(token, network);
    if ('reason' in entry) {
      reject(line, entry.reason);
      continue;
    }
    if (seen.has(entry.scripthash)) {
      duplicates++;
      continue;
    }
    seen.add(entry.scripthash);
    if (options.known?.has(entry.scripthash)) {
      reject(line, 'known');
      continue;
    }
    addresses.push(entry);
    if (addresses.length > capacity) throw new AddressListError('too-many');
  }
  if (!addresses.length) throw new AddressListError('no-addresses');
  return {
    format: read.format,
    addresses,
    duplicates,
    rejected,
    rejectedCount,
    hadLabels: ('hadLabels' in read && read.hadLabels) || false,
  };
}

interface Candidate {
  line: number;
  token: string;
}

function readEntry(
  token: string,
  network: Network,
): AddressListEntry | { reason: AddressListRejection } {
  let address = token;
  const descriptor = /^addr\(([^()]*)\)(?:#(.*))?$/.exec(token);
  if (descriptor) {
    if (
      descriptor[2] !== undefined &&
      descriptorChecksum(token.slice(0, token.indexOf('#'))) !== descriptor[2]
    )
      return { reason: 'checksum' };
    address = descriptor[1];
  } else if (/^[a-z]+\(/i.test(token)) return { reason: 'descriptor' };
  if (isExtendedPublicKey(address)) return { reason: 'extended-key' };
  if (/^(?:bc|tb|bcrt)1/i.test(address)) {
    // Bech32 is case-insensitive but never mixed-case; save it in lowercase.
    if (address !== address.toLowerCase() && address !== address.toUpperCase())
      return { reason: 'invalid' };
    address = address.toLowerCase();
  }
  try {
    return { address, scripthash: addressToScriptHash(address, network) };
  } catch {
    try {
      addressToScriptHash(address, OTHER_NETWORK[network]);
      return { reason: 'other-network' };
    } catch {
      return { reason: 'invalid' };
    }
  }
}

function readCandidates(body: string): {
  format: AddressListFormat;
  candidates: Candidate[];
  hadLabels?: boolean;
} {
  const lines = body.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim() && !line.trim().startsWith('#'));
  if (first >= 0) {
    const header = splitCsvLine(lines[first]).map((cell) => cell.trim().toLowerCase());
    const column = header.findIndex((cell) => cell === 'address' || cell === 'payment address');
    if (column >= 0 && header.length > 1) return readCsv(lines, first, header, column);
  }
  const candidates: Candidate[] = [];
  let descriptors = false;
  lines.forEach((raw, index) => {
    // `#` starts a comment at the line start or after whitespace; `addr(...)#checksum` keeps it.
    const line = raw.replace(/(?:^|\s)#.*$/, '').trim();
    if (!line) return;
    for (const token of line.split(/[\s,;]+/)) {
      if (!token) continue;
      if (/^[a-z]+\(/i.test(token)) descriptors = true;
      candidates.push({ line: index + 1, token: token.replace(/^["']|["']$/g, '') });
    }
  });
  return { format: descriptors ? 'descriptors' : 'plain', candidates };
}

function readCsv(
  lines: readonly string[],
  headerLine: number,
  header: readonly string[],
  column: number,
): { format: AddressListFormat; candidates: Candidate[]; hadLabels: boolean } {
  const format: AddressListFormat =
    header[column] === 'payment address' && header.includes('derivation')
      ? 'sparrow-csv'
      : header.includes('used') && header.includes('utxo')
        ? 'specter-csv'
        : 'csv';
  const delimiter = delimiterOf(lines[headerLine]);
  const candidates: Candidate[] = [];
  for (let index = headerLine + 1; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    const cell = splitCsvLine(lines[index], delimiter)[column]?.trim();
    if (cell) candidates.push({ line: index + 1, token: cell });
  }
  return { format, candidates, hadLabels: header.includes('label') };
}

function delimiterOf(line: string): string {
  const counts = [',', ';', '\t'].map((delimiter) => [delimiter, line.split(delimiter).length]);
  return counts.sort((a, b) => Number(b[1]) - Number(a[1]))[0][0] as string;
}

/** One CSV line with double-quoted fields (`""` escapes a quote). Address exports put no line
 * breaks inside fields. */
function splitCsvLine(line: string, delimiter = delimiterOf(line)): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const character = line[i];
    if (quoted) {
      if (character === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (character === '"') quoted = false;
      else cell += character;
    } else if (character === '"' && cell === '') quoted = true;
    else if (character === delimiter) {
      cells.push(cell);
      cell = '';
    } else cell += character;
  }
  cells.push(cell);
  return cells;
}

/** Bitcoin Core `listdescriptors` / `importdescriptors` JSON: every `desc` string. */
function jsonCandidates(body: string): Candidate[] | undefined {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return undefined;
  }
  const list = Array.isArray(data)
    ? data
    : data &&
        typeof data === 'object' &&
        Array.isArray((data as { descriptors?: unknown }).descriptors)
      ? (data as { descriptors: unknown[] }).descriptors
      : undefined;
  if (!list) return undefined;
  return list.flatMap((item, index) =>
    item && typeof item === 'object' && typeof (item as { desc?: unknown }).desc === 'string'
      ? [{ line: index + 1, token: (item as { desc: string }).desc.trim() }]
      : [],
  );
}

/** Addresses of `incoming` not yet in `existing`, appended in input order; the result keeps the
 * existing entries first. Fails when the list would exceed its budget. */
export function mergeAddressLists<T extends AddressListEntry>(
  existing: readonly T[],
  incoming: readonly AddressListEntry[],
): { addresses: (T | AddressListEntry)[]; added: number } {
  const known = new Set(existing.map((entry) => entry.scripthash));
  const added = incoming.filter((entry) => !known.has(entry.scripthash));
  if (existing.length + added.length > MAX_ADDRESS_LIST_ADDRESSES)
    throw new AddressListError('too-many');
  return { addresses: [...existing, ...added], added: added.length };
}
