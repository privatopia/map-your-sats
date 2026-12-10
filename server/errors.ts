export type SafeErrorCode =
  | 'network_not_configured'
  | 'core_prevout_unavailable'
  | 'core_spender_unavailable'
  | 'address_history_limit'
  | 'spender_search_limit'
  | 'prices_not_configured'
  | 'price_history_missing'
  /** A Liquid network served by its indexer alone was asked for an Elements RPC call. */
  | 'elements_rpc_not_configured'
  /** The TLS handshake or certificate verification of an upstream service failed. */
  | 'upstream_tls_failed'
  /** An upstream service refused, reset or could not be resolved or routed to. */
  | 'upstream_unreachable'
  /** An upstream connection or request exceeded its deadline. */
  | 'upstream_timeout'
  /** An upstream service answered, but not with the expected protocol or identity. */
  | 'upstream_protocol_error';

export class SafeError extends Error {
  constructor(
    message: string,
    public status = 502,
    public code?: SafeErrorCode,
  ) {
    super(message);
  }
}
export const errorMessage = (error: unknown): string =>
  error instanceof SafeError ? error.message : 'Upstream request failed';

const TLS_CODES =
  /^(?:ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_(?:GET|VERIFY|DECRYPT)|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|HOSTNAME_MISMATCH$|EPROTO$)/;
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'ENETDOWN',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);
const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/** The first Node or undici error code in an error and its `cause` chain. */
function transportCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code.length <= 64) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Maps a raw transport failure to a stable category. Only the error code is
 * inspected; the upstream message, host, address and URL never leave this
 * boundary. Returns undefined when the failure has no recognised code.
 */
export function transportFailure(
  service: 'Electrum' | 'Mempool',
  error: unknown,
): SafeError | undefined {
  const code = transportCode(error);
  if (!code) return undefined;
  if (TLS_CODES.test(code))
    return new SafeError(
      `${service} TLS handshake or certificate check failed`,
      502,
      'upstream_tls_failed',
    );
  if (TIMEOUT_CODES.has(code))
    return new SafeError(`${service} connection timed out`, 504, 'upstream_timeout');
  if (UNREACHABLE_CODES.has(code))
    return new SafeError(`${service} server is unreachable`, 502, 'upstream_unreachable');
  return undefined;
}
