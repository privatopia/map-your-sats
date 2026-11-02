// Saved import templates: a column mapping (or a venue importer), value maps and entity links,
// stored in the encrypted workspace under `trades.importTemplates` and found again by the
// fingerprint of a file's header row.

import { z } from 'zod';
import { normalizeHeader } from './csv';
import { AMOUNT_UNITS, KIND_CHOICES, type ColumnMapping } from './mapped';

/** Version of a stored template. A template written by a newer version is left out on load. */
export const IMPORT_TEMPLATE_VERSION = 1 as const;
export const MAX_IMPORT_TEMPLATES = 50;
const MAX_VALUES = 500;

export interface TradeImportTemplate {
  version: typeof IMPORT_TEMPLATE_VERSION;
  id: string;
  name: string;
  /** `headerFingerprint` of the file the template was saved for. */
  fingerprint: string;
  /** Normalized header row, to confirm a fingerprint match. */
  headers: string[];
  /** A venue importer by id, or the user's column mapping. */
  format: { importer: string } | { mapping: ColumnMapping };
  links?: ImportLinks;
  /** Venue account or wallet the rows were added to. */
  targetId?: string;
  updatedAt: string;
}

// Ramp kinds and payment account types are listed here rather than imported: the trade records
// schema loads this module, and importing the counterparty or trade records back would make a
// cycle. `tradeRecords.ts` uses the payment types from here; a test keeps the ramp kinds
// equal to `RAMP_KINDS`.
export const IMPORT_RAMP_KINDS = [
  'exchange',
  'broker',
  'p2p-cash',
  'p2p-online',
  'atm',
  'mining',
  'employer',
  'gift',
  'merchant',
  'person',
  'own-account',
  'swap-service',
] as const;
export const IMPORT_PAYMENT_TYPES = ['cash', 'bank', 'card', 'other'] as const;
type ImportRampKind = (typeof IMPORT_RAMP_KINDS)[number];
type ImportPaymentType = (typeof IMPORT_PAYMENT_TYPES)[number];

export type CounterpartyLink =
  | { to: 'existing'; id: string }
  | { to: 'new'; name: string; rampKind?: ImportRampKind }
  | { to: 'ignore' };

export type PaymentAccountLink =
  | { to: 'existing'; id: string }
  | { to: 'new'; name: string; type: ImportPaymentType }
  | { to: 'ignore' };

export type AccountLink =
  | { to: 'wallet'; id: string }
  | { to: 'venue'; id: string }
  | { to: 'new'; name: string }
  | { to: 'ignore' };

/**
 * How each distinct value of a linked column maps, keyed by `valueKey(value)`. The empty key
 * stands for rows without a value, which is every row of a venue export.
 */
export interface ImportLinks {
  counterparty?: Record<string, CounterpartyLink>;
  paymentAccount?: Record<string, PaymentAccountLink>;
  account?: Record<string, AccountLink>;
}
const FIATS = ['EUR', 'USD', 'CHF', 'GBP'] as const;
const KINDS = ['buy', 'sell', 'withdrawal', 'deposit', 'fee'] as const;
const columnName = z.string().max(200);
const valueKey = z.string().max(200);
const uuid = z.uuid().transform((id) => id.toLowerCase());
const name = z.string().trim().min(1).max(100);

const mappingSchema: z.ZodType<ColumnMapping> = z.object({
  date: columnName,
  btc: columnName,
  kind: columnName.optional(),
  kindValues: z
    .record(valueKey, z.enum(KIND_CHOICES))
    .refine((values) => Object.keys(values).length <= MAX_VALUES)
    .optional(),
  fixedKind: z.enum([...KINDS, 'sign']).optional(),
  fiat: columnName.optional(),
  currency: columnName.optional(),
  fixedCurrency: z.enum(FIATS).optional(),
  fee: columnName.optional(),
  feeCurrency: columnName.optional(),
  fixedFeeCurrency: z.enum([...FIATS, 'BTC']).optional(),
  reference: columnName.optional(),
  txid: columnName.optional(),
  address: columnName.optional(),
  note: columnName.optional(),
  counterparty: columnName.optional(),
  paymentAccount: columnName.optional(),
  account: columnName.optional(),
  premium: columnName.optional(),
  decimal: z.enum(['.', ',', 'auto']),
  unit: z.enum(AMOUNT_UNITS).optional(),
  sign: z.enum(['outflow', 'ignore']).optional(),
  dateOrder: z.enum(['ymd', 'dmy', 'mdy']).optional(),
  monthFirst: z.boolean().optional(),
  timeZone: z.string().min(1).max(64).optional(),
});

const linkMap = <T extends z.ZodType>(link: T) =>
  z
    .record(valueKey, link)
    .refine((values) => Object.keys(values).length <= MAX_VALUES)
    .optional();

const linksSchema: z.ZodType<ImportLinks> = z.object({
  counterparty: linkMap(
    z.discriminatedUnion('to', [
      z.object({ to: z.literal('existing'), id: uuid }),
      z.object({ to: z.literal('new'), name, rampKind: z.enum(IMPORT_RAMP_KINDS).optional() }),
      z.object({ to: z.literal('ignore') }),
    ]),
  ),
  paymentAccount: linkMap(
    z.discriminatedUnion('to', [
      z.object({ to: z.literal('existing'), id: uuid }),
      z.object({ to: z.literal('new'), name, type: z.enum(IMPORT_PAYMENT_TYPES) }),
      z.object({ to: z.literal('ignore') }),
    ]),
  ),
  account: linkMap(
    z.discriminatedUnion('to', [
      z.object({ to: z.literal('wallet'), id: uuid }),
      z.object({ to: z.literal('venue'), id: uuid }),
      z.object({ to: z.literal('new'), name }),
      z.object({ to: z.literal('ignore') }),
    ]),
  ),
});

const templateSchema: z.ZodType<TradeImportTemplate> = z.object({
  version: z.literal(IMPORT_TEMPLATE_VERSION),
  id: uuid,
  name,
  fingerprint: z.string().regex(/^h1:[0-9a-f]{8}:\d{1,3}$/),
  headers: z.array(z.string().max(200)).min(1).max(200),
  format: z.union([
    z.object({ importer: z.string().min(1).max(60) }),
    z.object({ mapping: mappingSchema }),
  ]),
  links: linksSchema.optional(),
  targetId: uuid.optional(),
  updatedAt: z.iso.datetime({ offset: true }),
});

/** A template saved by a later version: its shape is unknown here, so it is not loaded. */
const isNewerTemplate = (entry: unknown) =>
  !!entry &&
  typeof entry === 'object' &&
  typeof (entry as { version?: unknown }).version === 'number' &&
  (entry as { version: number }).version > IMPORT_TEMPLATE_VERSION;

/** Stored templates: version 1 entries are validated, entries of a newer version left out. */
export const importTemplatesSchema = z.preprocess(
  (list) => (Array.isArray(list) ? list.filter((entry) => !isNewerTemplate(entry)) : list),
  z.array(templateSchema).max(MAX_IMPORT_TEMPLATES),
) as unknown as z.ZodType<TradeImportTemplate[]>;

/** Cross-record rules: unique template IDs and one template per header row. */
export function validateImportTemplates(templates: readonly TradeImportTemplate[]): void {
  const ids = new Set<string>();
  const prints = new Set<string>();
  for (const template of templates) {
    if (ids.has(template.id)) throw new Error('Import templates contain a duplicate ID.');
    if (prints.has(template.fingerprint))
      throw new Error('Two import templates are saved for the same columns.');
    ids.add(template.id);
    prints.add(template.fingerprint);
  }
}

/** The header row as templates compare it: normalized cells, empty trailing cells dropped. */
export const normalizedHeaders = (headers: readonly string[]) =>
  headers.map(normalizeHeader).filter(Boolean);

/**
 * A short, stable fingerprint of a header row: FNV-1a over the normalized cells and their count.
 * Not a secret and not collision-proof; `headers` confirms a match.
 */
export function headerFingerprint(headers: readonly string[]): string {
  const cells = normalizedHeaders(headers);
  let hash = 0x811c9dc5;
  for (const char of cells.join('\u001f')) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `h1:${hash.toString(16).padStart(8, '0')}:${Math.min(cells.length, 999)}`;
}
