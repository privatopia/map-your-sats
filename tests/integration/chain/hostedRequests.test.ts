import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

it('sends no backend request in the hosted build, including prices', async () => {
  vi.stubGlobal('__HOSTED_MODE__', true);
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No backend'));
  const { backendNetworks, backendStatus, rpc } = await import('../../../src/Core/ChainData/api');
  const { fetchPriceHistory } = await import('../../../src/Core/Workspace/Trades/prices/priceApi');
  expect(await backendNetworks()).toEqual([]);
  expect(await backendStatus('mainnet')).toMatchObject({ network: 'mainnet', connected: false });
  await expect(rpc('mainnet', 'core', 'getblockcount', [])).rejects.toThrow(/browser-only/i);
  await expect(fetchPriceHistory('mainnet', 'EUR')).rejects.toThrow(/price file/i);
  expect(fetch).not.toHaveBeenCalled();
});
