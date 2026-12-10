import { describe, expect, it, vi, type Mock } from 'vitest';
import { classifyNetworkFailure, type AssistantFetchEnvironment } from './network';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0';
const CHROME =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const LOCAL = 'http://127.0.0.1:11434/v1';

function environment(
  overrides: Partial<Omit<AssistantFetchEnvironment, 'fetch'>> & {
    fetch?: Mock<typeof globalThis.fetch>;
  } = {},
) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new TypeError('NetworkError when attempting to fetch resource.');
  });
  return { fetch, isSecureContext: true, pageHostname: 'map.example', ...overrides };
}

const classify = (
  baseUrl: string,
  env: AssistantFetchEnvironment,
  keySent = true,
  signal = new AbortController().signal,
) => classifyNetworkFailure(baseUrl, { keySent, signal }, env);

describe('network failure without an HTTP response', () => {
  it('names the Firefox wildcard-header block only for a key sent to a wildcard host', async () => {
    const venice = 'https://api.venice.ai/api/v1';
    expect(await classify(venice, environment({ userAgent: FIREFOX }))).toBe(
      'cors-authorization-blocked',
    );
    expect(
      await classify('https://inference.phala.com/v1', environment({ userAgent: FIREFOX })),
    ).toBe('cors-authorization-blocked');
    expect(await classify(venice, environment({ userAgent: CHROME }))).toBe('network');
    expect(await classify(venice, environment({ userAgent: FIREFOX }), false)).toBe('network');
    expect(
      await classify('https://inference.tinfoil.sh/v1', environment({ userAgent: FIREFOX })),
    ).toBe('network');
  });

  it('does not probe or classify remote providers further', async () => {
    const env = environment({ userAgent: CHROME, permissionState: vi.fn() });
    expect(await classify('https://api.example/v1', env)).toBe('network');
    expect(env.fetch).not.toHaveBeenCalled();
    expect(env.permissionState).not.toHaveBeenCalled();
  });

  it('reports a page on plain http on a network address as unable to reach this computer', async () => {
    const env = environment({ isSecureContext: false, pageHostname: '192.168.1.20' });
    expect(await classify(LOCAL, env)).toBe('local-insecure-page');
    expect(env.fetch).not.toHaveBeenCalled();
  });

  it('reports a denied or dismissed loopback permission without probing again', async () => {
    for (const state of ['denied', 'prompt'] as const) {
      const env = environment({
        permissionState: vi.fn(async (name: string) =>
          name === 'loopback-network' ? state : undefined,
        ),
      });
      expect(await classify(LOCAL, env)).toBe('local-permission-denied');
      expect(env.fetch).not.toHaveBeenCalled();
    }
  });

  it('uses the older permission name when the browser rejects the current one', async () => {
    const env = environment({
      permissionState: vi.fn(async (name: string) => {
        if (name === 'loopback-network') throw new TypeError('unknown permission');
        return 'denied' as const;
      }),
    });
    expect(await classify(LOCAL, env)).toBe('local-permission-denied');
  });

  it('reports CORS when the local server answers a request without CORS', async () => {
    const env = environment({
      permissionState: async () => 'granted',
      fetch: vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 })),
    });
    expect(await classify(LOCAL, env)).toBe('local-cors-not-allowed');
    expect(env.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = env.fetch.mock.calls[0]!;
    expect(url).toBe(`${LOCAL}/models`);
    expect(init).toMatchObject({
      method: 'GET',
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      targetAddressSpace: 'loopback',
    });
    expect(init).not.toHaveProperty('headers');
    expect(init).not.toHaveProperty('body');
  });

  it('reports an unreachable local server when even the probe fails', async () => {
    const env = environment({ permissionState: undefined });
    expect(await classify(LOCAL, env)).toBe('local-unreachable');
    expect(env.fetch).toHaveBeenCalledTimes(1);
  });

  it('skips the permission for a page that itself runs on this computer', async () => {
    const env = environment({
      isSecureContext: true,
      pageHostname: 'localhost',
      permissionState: vi.fn(async () => 'prompt' as const),
      fetch: vi.fn<typeof globalThis.fetch>(async () => new Response(null)),
    });
    expect(await classify('http://localhost:1234/v1', env)).toBe('local-cors-not-allowed');
    expect(env.permissionState).not.toHaveBeenCalled();
  });
});
