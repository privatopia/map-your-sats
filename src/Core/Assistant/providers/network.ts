import { isLoopbackHost } from '../providerConfig';
import type { AssistantProviderErrorCode } from './errors';

/**
 * What the client needs from the browser. Defaults come from `globalThis`; tests pass fakes.
 */
export interface AssistantFetchEnvironment {
  fetch: typeof fetch;
  /** `navigator.userAgent`, only to recognise Firefox for its stricter CORS rule. */
  userAgent?: string;
  /** `globalThis.isSecureContext` of the page. */
  isSecureContext?: boolean;
  /** `location.hostname` of the page. */
  pageHostname?: string;
  /** `navigator.permissions.query` result for a permission name; undefined when unsupported. */
  permissionState?(name: string): Promise<PermissionState | undefined>;
}

export function defaultAssistantFetchEnvironment(): AssistantFetchEnvironment {
  const scope = globalThis as typeof globalThis & {
    navigator?: Navigator;
    location?: Location;
    isSecureContext?: boolean;
  };
  const permissions = scope.navigator?.permissions;
  return {
    fetch: (input, init) => scope.fetch(input, init),
    userAgent: scope.navigator?.userAgent,
    isSecureContext: scope.isSecureContext,
    pageHostname: scope.location?.hostname,
    permissionState: permissions
      ? async (name) => {
          try {
            return (await permissions.query({ name } as unknown as PermissionDescriptor)).state;
          } catch {
            return undefined;
          }
        }
      : undefined,
  };
}

/**
 * Providers whose CORS preflight answers `Access-Control-Allow-Headers: *` (checked
 * 10 Dec 2026). The Fetch standard excludes `Authorization` from that wildcard; Chrome does not
 * enforce this yet, Firefox announced it will.
 */
export const ASSISTANT_WILDCARD_HEADER_HOSTS: ReadonlySet<string> = new Set([
  'api.venice.ai',
  'inference.phala.com',
  'api.privatemode.ai',
]);

/** Permission names for loopback access: current split name first, then the older alias. */
const LOOPBACK_PERMISSIONS = ['loopback-network', 'local-network-access'] as const;

const PROBE_TIMEOUT_MS = 3_000;

/** Fetch options that keep loopback requests out of mixed-content blocking (Chrome). */
export function loopbackInit(url: URL): { targetAddressSpace?: 'loopback' } {
  return isLoopbackHost(url.hostname) ? { targetAddressSpace: 'loopback' } : {};
}

async function loopbackPermission(
  environment: AssistantFetchEnvironment,
): Promise<PermissionState | undefined> {
  if (!environment.permissionState) return undefined;
  for (const name of LOOPBACK_PERMISSIONS) {
    try {
      const state = await environment.permissionState(name);
      if (state) return state;
    } catch {
      // Unknown permission name in this browser; try the next one.
    }
  }
  return undefined;
}

/**
 * Whether anything answers at the loopback base URL, ignoring CORS. Sends no header, no key and
 * no body; the opaque answer is not read.
 */
async function loopbackAnswers(
  baseUrl: URL,
  environment: AssistantFetchEnvironment,
  signal: AbortSignal,
): Promise<boolean> {
  const probe = AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]);
  try {
    const response = await environment.fetch(`${baseUrl.href}/models`, {
      method: 'GET',
      mode: 'no-cors',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: probe,
      ...loopbackInit(baseUrl),
    } as RequestInit);
    await response.body?.cancel().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Explains a fetch that failed without an HTTP response. Browsers hide the cause of such a
 * failure from the page, so this only names a cause the page can observe:
 * - loopback: the page context, the browser's loopback permission, and whether a request
 *   without CORS reaches the server;
 * - Firefox sending a key to a provider known to rely on the header wildcard.
 * Everything else is `network`.
 */
export async function classifyNetworkFailure(
  baseUrl: string,
  options: { keySent: boolean; signal: AbortSignal },
  environment: AssistantFetchEnvironment,
): Promise<AssistantProviderErrorCode> {
  const url = new URL(baseUrl);
  if (isLoopbackHost(url.hostname)) {
    if (
      environment.isSecureContext === false &&
      environment.pageHostname !== undefined &&
      !isLoopbackHost(environment.pageHostname)
    )
      return 'local-insecure-page';
    // A page on this computer needs no permission to reach this computer.
    const pageIsLoopback =
      environment.pageHostname !== undefined && isLoopbackHost(environment.pageHostname);
    const permission = pageIsLoopback ? undefined : await loopbackPermission(environment);
    if (permission === 'denied') return 'local-permission-denied';
    const answers = await loopbackAnswers(url, environment, options.signal);
    if (permission === 'prompt') {
      // `prompt` does not mean the prompt was shown: the browser asks only once a connection
      // exists, so a server that is not running leaves the state at `prompt`. A refused
      // connection cannot prompt; a running server makes the probe ask, and the answer to that
      // prompt decides the cause. Granted only now means the earlier request lacked it.
      const after = await loopbackPermission(environment);
      if (after === 'denied' || (answers && after === 'granted')) return 'local-permission-denied';
    }
    // A failed probe with the state still `prompt` means nothing listens or the prompt was
    // dismissed again; the unreachable message names both causes.
    return answers ? 'local-cors-not-allowed' : 'local-unreachable';
  }
  if (
    options.keySent &&
    ASSISTANT_WILDCARD_HEADER_HOSTS.has(url.hostname) &&
    /\bFirefox\//.test(environment.userAgent ?? '')
  )
    return 'cors-authorization-blocked';
  return 'network';
}
