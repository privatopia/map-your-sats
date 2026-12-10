import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { publicKeyAddress } from '../veniceCrypto';
import nearAnswer from './e2ee-qwen3-6-35b-a3b.json';

// Test helpers. The captured answers (public, fetched without a key on 10 Dec 2026 and trimmed
// to the fields the step-1 check reads) bind keys whose secret only the enclave holds. To
// test a full round trip, `syntheticVeniceAnswer` rewrites a captured quote's report data for a
// test key. That such a rewrite passes step 1 is expected: the quote's signature is step 2.

/** Byte offset of the report data in a version 4 TDX quote: header 48 + body offset 520. */
export const QUOTE_REPORT_DATA_OFFSET = 48 + 520;
/** Byte offset of the TD attributes in a version 4 TDX quote. */
export const QUOTE_TD_ATTRIBUTES_OFFSET = 48 + 120;

/** Returns quote hex with one byte replaced. */
export function withQuoteByte(quoteHex: string, offset: number, value: number): string {
  const bytes = hexToBytes(quoteHex);
  bytes[offset] = value;
  return bytesToHex(bytes);
}

/** Returns quote hex with new report data. */
export function withReportData(quoteHex: string, reportData: Uint8Array): string {
  const bytes = hexToBytes(quoteHex);
  bytes.set(reportData, QUOTE_REPORT_DATA_OFFSET);
  return bytesToHex(bytes);
}

/** Report data as Venice's enclaves build it: address || 12 zero bytes || nonce. */
export function veniceReportData(publicKey: Uint8Array, nonceHex: string): Uint8Array {
  const data = new Uint8Array(64);
  data.set(publicKeyAddress(publicKey), 0);
  data.set(hexToBytes(nonceHex), 32);
  return data;
}

/** A NEAR-shaped attestation answer binding the key of `secretKey` and `nonce`. */
export function syntheticVeniceAnswer(secretKey: Uint8Array, nonce: string) {
  const publicKey = secp256k1.getPublicKey(secretKey, false);
  const publicKeyHex = bytesToHex(publicKey);
  return {
    ...nearAnswer,
    nonce,
    signing_key: publicKeyHex,
    signing_public_key: publicKeyHex,
    signing_address: `0x${bytesToHex(publicKeyAddress(publicKey))}`,
    intel_quote: withReportData(nearAnswer.intel_quote, veniceReportData(publicKey, nonce)),
  };
}
