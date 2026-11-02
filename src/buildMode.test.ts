import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildChainDataUnavailableReason, buildModeFor, parseHostedFlag } from './buildMode';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('parseHostedFlag', () => {
  it('selects the hosted build only for 1 or true', () => {
    expect(parseHostedFlag('1')).toBe(true);
    expect(parseHostedFlag(' TRUE ')).toBe(true);
    for (const value of [undefined, '', '0', 'false', 'False'])
      expect(parseHostedFlag(value)).toBe(false);
  });

  it('rejects a misspelt value instead of building the wrong site', () => {
    for (const value of ['yes', 'hosted', '2', 'on'])
      expect(() => parseHostedFlag(value)).toThrow();
  });
});

describe('build mode', () => {
  it('has no chain access in the hosted build and explains why', () => {
    const hosted = buildModeFor(true);
    expect(hosted.chainAccess).toBe('none');
    expect(buildChainDataUnavailableReason(hosted)).toMatch(/browser-only/i);
  });

  it('keeps the self-hosted backend in the normal build', () => {
    const normal = buildModeFor(false);
    expect(normal.chainAccess).toBe('self-hosted-backend');
    expect(buildChainDataUnavailableReason(normal)).toBeUndefined();
  });

  it('follows the compile-time flag and defaults to the normal build', async () => {
    expect((await import('./buildMode')).HOSTED_MODE).toBe(false);
    vi.resetModules();
    vi.stubGlobal('__HOSTED_MODE__', true);
    const hosted = await import('./buildMode');
    expect(hosted.HOSTED_MODE).toBe(true);
    expect(hosted.BUILD_MODE.chainAccess).toBe('none');
  });
});
