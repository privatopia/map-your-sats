import { z } from 'zod';
import type { Network } from '../Bitcoin';
import { canonicalEntityReference } from './entityReferences';

const counterpartyIdSchema = z.uuid().transform((id) => id.toLowerCase());

/** Human identities are metadata subjects, never factual chain entities. */
export function counterpartyReference(id: string): string {
  return `party:${counterpartyIdSchema.parse(id)}`;
}

/** Keeps factual references unchanged while allowing explicitly named human identities. */
export function canonicalAnnotationReference(id: string, network: Network): string {
  if (id.startsWith('party:')) return counterpartyReference(id.slice(6));
  if (id.startsWith('wallet:unknown:'))
    return 'wallet:unknown:' + canonicalEntityReference('addr:' + id.slice(15), network).slice(5);
  for (const prefix of ['booking:', 'wallet:']) {
    if (id.startsWith(prefix)) return prefix + counterpartyIdSchema.parse(id.slice(prefix.length));
  }
  if (id.startsWith('source:'))
    return 'source:' + z.string().trim().min(1).max(60).parse(id.slice(7));
  return canonicalEntityReference(id, network);
}
