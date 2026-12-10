import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_PROVIDER_ERROR_CODES,
  AssistantProviderError,
  assistantProviderErrorMessage,
  providerErrorCodeForStatus,
  retryAfterSeconds,
} from './errors';

describe('provider errors', () => {
  it('has a fixed message for every code', () => {
    for (const code of ASSISTANT_PROVIDER_ERROR_CODES) {
      const error = new AssistantProviderError(code);
      expect(error.message).toBe(assistantProviderErrorMessage(code));
      expect(error.message.length).toBeGreaterThan(0);
      expect(error.bytesSent).toBe(0);
      expect(error.cause).toBeUndefined();
    }
  });

  it('reads Retry-After only as a bounded number of seconds', () => {
    expect(retryAfterSeconds('7')).toBe(7);
    expect(retryAfterSeconds(' 30 ')).toBe(30);
    expect(retryAfterSeconds('Wed, 21 Oct 2026 07:28:00 GMT')).toBeUndefined();
    expect(retryAfterSeconds('999999')).toBeUndefined();
    expect(retryAfterSeconds(null)).toBeUndefined();
  });

  it('maps statuses and OpenAI-format error codes', () => {
    expect(providerErrorCodeForStatus(401, undefined)).toBe('unauthorized');
    expect(providerErrorCodeForStatus(403, undefined)).toBe('unauthorized');
    expect(providerErrorCodeForStatus(402, { x402Version: 1, accepts: [] })).toBe(
      'payment-required',
    );
    expect(providerErrorCodeForStatus(404, { error: { code: 'model_not_found' } })).toBe(
      'model-not-found',
    );
    expect(providerErrorCodeForStatus(404, undefined)).toBe('not-found');
    expect(providerErrorCodeForStatus(400, { error: { code: 'context_length_exceeded' } })).toBe(
      'request-too-large',
    );
    expect(providerErrorCodeForStatus(400, { error: { type: 'invalid_model' } })).toBe(
      'model-not-found',
    );
    expect(providerErrorCodeForStatus(422, { error: 'whatever' })).toBe('rejected');
    expect(providerErrorCodeForStatus(413, undefined)).toBe('request-too-large');
    expect(providerErrorCodeForStatus(429, undefined)).toBe('rate-limited');
    expect(providerErrorCodeForStatus(502, undefined)).toBe('provider-error');
  });
});
