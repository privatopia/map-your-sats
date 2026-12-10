import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import kimiAnswer from './fixtures/e2ee-kimi-k3-1-pro-p.json';
import qwenAnswer from './fixtures/e2ee-qwen3-6-35b-a3b.json';
import {
  QUOTE_TD_ATTRIBUTES_OFFSET,
  veniceReportData,
  withQuoteByte,
} from './fixtures/syntheticAttestation';
import { decodeTdxQuoteText, parseTdxQuote } from './tdxQuote';
import { AssistantTeeError } from './teeError';

function code(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof AssistantTeeError) return error.code;
    throw error;
  }
  return undefined;
}

function quoteOf(hex: string): Uint8Array {
  const bytes = decodeTdxQuoteText(hex);
  if (!bytes) throw new Error('fixture quote does not decode');
  return bytes;
}

describe('TDX quote fields for attestation step 1', () => {
  it('reads version, debug flag, MRTD and report data from captured quotes', () => {
    for (const answer of [qwenAnswer, kimiAnswer]) {
      const quote = parseTdxQuote(quoteOf(answer.intel_quote));
      expect(quote.version).toBe(4);
      expect(quote.debug).toBe(false);
      expect(quote.mrtd).toMatch(/^[0-9a-f]{96}$/);
      expect(quote.reportData).toEqual(
        veniceReportData(hexToBytes(answer.signing_public_key), answer.nonce),
      );
    }
  });

  it('reads the same quote from base64, as the provider docs describe it', () => {
    const bytes = quoteOf(qwenAnswer.intel_quote);
    const base64 = btoa(String.fromCharCode(...bytes));
    expect(decodeTdxQuoteText(base64)).toEqual(bytes);
    expect(decodeTdxQuoteText('not a quote!')).toBeUndefined();
  });

  it('reads a version 5 quote with a TDX 1.0 or 1.5 body', () => {
    const v4 = quoteOf(qwenAnswer.intel_quote);
    const expected = parseTdxQuote(v4);
    for (const [bodyType, extra] of [
      [2, 0],
      [3, 64],
    ] as const) {
      const header = v4.slice(0, 48);
      header[0] = 5;
      const descriptor = new Uint8Array(6);
      new DataView(descriptor.buffer).setUint16(0, bodyType, true);
      new DataView(descriptor.buffer).setUint32(2, 584 + extra, true);
      const body = concatBytes(v4.slice(48, 48 + 584), new Uint8Array(extra));
      const v5 = concatBytes(header, descriptor, body, v4.slice(48 + 584));
      expect(parseTdxQuote(v5)).toEqual({ ...expected, version: 5 });
    }
  });

  it('flags a debug enclave', () => {
    for (const bit of [0x01, 0x80]) {
      const hex = withQuoteByte(qwenAnswer.intel_quote, QUOTE_TD_ATTRIBUTES_OFFSET, bit);
      expect(parseTdxQuote(quoteOf(hex)).debug).toBe(true);
    }
  });

  it('refuses quotes that are not TDX or are cut short', () => {
    const bytes = quoteOf(qwenAnswer.intel_quote);
    const sgx = bytes.slice();
    sgx[4] = 0x00;
    expect(code(() => parseTdxQuote(sgx))).toBe('not-tdx');
    const version3 = bytes.slice();
    version3[0] = 3;
    expect(code(() => parseTdxQuote(version3))).toBe('attestation-malformed');
    expect(code(() => parseTdxQuote(bytes.slice(0, 600)))).toBe('attestation-malformed');
    expect(code(() => parseTdxQuote(bytes.slice(0, 700)))).toBe('attestation-malformed');
    expect(code(() => parseTdxQuote(new Uint8Array()))).toBe('attestation-malformed');
    expect(bytesToHex(bytes.slice(0, 8))).toBe('0400020081000000');
  });
});
