import { bytesToHex } from '@noble/hashes/utils.js';
import { AssistantTeeError } from './teeError';
import { hexBytes } from './veniceCrypto';

// Intel TDX DCAP quote, versions 4 and 5 (Intel "TDX DCAP Quote Generation Library and Quote
// Verification Library" data structures). Only the fields that plan step 1 reads are parsed.
// The quote's signature and certificate chain are NOT checked here: that is step 2.
//
// Header (48 bytes): version u16, attestation key type u16, TEE type u32, reserved 4,
// QE vendor ID 16, user data 20. Version 4 puts the TD report body (584 bytes) right after
// the header; version 5 first adds a body type u16 and a body size u32 (type 2: TDX 1.0, 584
// bytes; type 3: TDX 1.5, 648 bytes, the same fields plus two at the end).
// TD report body offsets: TD attributes 120..128, MRTD 136..184, report data 520..584.

const HEADER_BYTES = 48;
const TEE_TYPE_TDX = 0x81;
const TD10_BODY_BYTES = 584;
const TD15_BODY_BYTES = 648;
const V5_BODY_DESCRIPTOR_BYTES = 6;
const SIGNATURE_LENGTH_BYTES = 4;
const TD_ATTRIBUTES = [120, 128] as const;
const MRTD = [136, 184] as const;
const REPORT_DATA = [520, 584] as const;
/** At most what a quote with a full certificate chain needs, with ample room. */
const MAX_QUOTE_BYTES = 64 * 1024;

export interface TdxQuote {
  version: 4 | 5;
  /** TD attributes as little-endian bytes. */
  tdAttributes: Uint8Array;
  /** Any "TD under debug" bit (attribute bits 0 to 7) is set. */
  debug: boolean;
  /** Measurement of the initial TD contents, hex. Used by later attestation steps. */
  mrtd: string;
  /** The 64 bytes the enclave chose to bind into its report. */
  reportData: Uint8Array;
}

/** Quote bytes from the hex text Venice sends, or from base64 as its docs describe. */
export function decodeTdxQuoteText(text: string): Uint8Array | undefined {
  const hex = hexBytes(text);
  if (hex) return hex;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return undefined;
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return undefined;
  }
}

/** Reads the step-1 fields of a TDX quote. Throws `attestation-malformed` or `not-tdx`. */
export function parseTdxQuote(quote: Uint8Array): TdxQuote {
  if (quote.length < HEADER_BYTES || quote.length > MAX_QUOTE_BYTES)
    throw new AssistantTeeError('attestation-malformed');
  const view = new DataView(quote.buffer, quote.byteOffset, quote.byteLength);
  const version = view.getUint16(0, true);
  if (view.getUint32(4, true) !== TEE_TYPE_TDX) throw new AssistantTeeError('not-tdx');

  let bodyStart: number;
  let bodyBytes: number;
  if (version === 4) {
    bodyStart = HEADER_BYTES;
    bodyBytes = TD10_BODY_BYTES;
  } else if (version === 5) {
    if (quote.length < HEADER_BYTES + V5_BODY_DESCRIPTOR_BYTES)
      throw new AssistantTeeError('attestation-malformed');
    const bodyType = view.getUint16(HEADER_BYTES, true);
    bodyBytes = view.getUint32(HEADER_BYTES + 2, true);
    const expected = bodyType === 2 ? TD10_BODY_BYTES : bodyType === 3 ? TD15_BODY_BYTES : 0;
    if (expected === 0) throw new AssistantTeeError('not-tdx');
    if (bodyBytes !== expected) throw new AssistantTeeError('attestation-malformed');
    bodyStart = HEADER_BYTES + V5_BODY_DESCRIPTOR_BYTES;
  } else {
    throw new AssistantTeeError('attestation-malformed');
  }

  const bodyEnd = bodyStart + bodyBytes;
  if (quote.length < bodyEnd + SIGNATURE_LENGTH_BYTES)
    throw new AssistantTeeError('attestation-malformed');
  const signatureBytes = view.getUint32(bodyEnd, true);
  if (signatureBytes === 0 || bodyEnd + SIGNATURE_LENGTH_BYTES + signatureBytes > quote.length)
    throw new AssistantTeeError('attestation-malformed');

  const field = ([start, end]: readonly [number, number]) =>
    quote.slice(bodyStart + start, bodyStart + end);
  const tdAttributes = field(TD_ATTRIBUTES);
  return {
    version,
    tdAttributes,
    debug: tdAttributes[0] !== 0,
    mrtd: bytesToHex(field(MRTD)),
    reportData: field(REPORT_DATA),
  };
}
