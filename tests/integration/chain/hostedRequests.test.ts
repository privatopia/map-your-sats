import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// The hosted build: set before any app module reads the compile-time flag.
vi.hoisted(() => {
  (globalThis as { __HOSTED_MODE__?: boolean }).__HOSTED_MODE__ = true;
});

import { buildModeFor } from '../../../src/buildMode';
import {
  backendNetworks,
  backendStatus,
  classifyRpcFailure,
  fetchAddressBalance,
  fetchAddressUtxos,
  fetchHistory,
  fetchTransaction,
  loadSpending,
  rpc,
} from '../../../src/Core/ChainData/api';
import {
  createPublicChainConsent,
  HOSTED_DEMO_WORKSPACE_ID,
  PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
} from '../../../src/Core/ChainData/esplora/consent';
import { PUBLIC_CHAIN_GENESIS } from '../../../src/Core/ChainData/esplora/contract';
import { resetPublicChainReaders } from '../../../src/Core/ChainData/esplora/routing';
import { throttleForOrigin } from '../../../src/Core/ChainData/esplora/throttle';
import {
  backendLiquidNetworkModes,
  fetchLiquidBlockTime,
  fetchLiquidHistory,
  fetchLiquidTransactionHex,
} from '../../../src/Core/ChainData/liquidApi';
import {
  closePublicChainGate,
  publicChainRoute,
  syncPublicChainGate,
} from '../../../src/Core/ChainData/publicChainGate';
import { fetchCurrentUtxo } from '../../../src/Core/ChainData/utxoStatus';
import { fetchPriceHistory } from '../../../src/Core/Workspace/Trades/prices/priceApi';

const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'; // BIP84 test vector
const HASH = 'a'.repeat(64);
const TXID = 'b'.repeat(64);
const consent = createPublicChainConsent('blockstream');
const workspace = { id: '0d6c7a6e-5f7e-4c8e-9a51-6d8f8b0c1a02', demo: false };

/** Every chain read the hosted build can make, each expected to fail before a request. */
async function everyRead() {
  const settled = await Promise.allSettled([
    rpc('mainnet', 'core', 'getblockcount', []),
    fetchHistory('mainnet', HASH),
    fetchTransaction('mainnet', TXID),
    fetchAddressBalance('mainnet', ADDRESS),
    fetchAddressUtxos('mainnet', ADDRESS),
    fetchCurrentUtxo('mainnet', TXID, 0),
    fetchLiquidHistory('liquid', HASH),
    fetchLiquidTransactionHex('liquid', TXID),
    fetchPriceHistory('mainnet', 'EUR'),
  ]);
  return settled;
}

afterEach(() => {
  closePublicChainGate();
  resetPublicChainReaders();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  delete (globalThis as { __HOSTED_MODE__?: boolean }).__HOSTED_MODE__;
});

describe('hosted build requests', () => {
  it('sends nothing before the workspace has a consent, including prices', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No request'));
    expect(syncPublicChainGate(workspace)).toBeUndefined();
    expect(publicChainRoute()).toBeUndefined();
    expect(await backendNetworks()).toEqual([]);
    expect(await backendStatus('mainnet')).toMatchObject({
      network: 'mainnet',
      connected: false,
      error: expect.stringMatching(/not connected/i),
    });
    expect(await backendLiquidNetworkModes()).toEqual([]);
    for (const result of await everyRead()) {
      expect(result.status).toBe('rejected');
      const reason = (result as PromiseRejectedResult).reason;
      expect(String(reason)).toMatch(/not connected|price file|live chain data/i);
    }
    const missing = await fetchHistory('mainnet', HASH).catch((e: unknown) => e);
    expect(classifyRpcFailure(missing)).toBe('backend-unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing for the demo, whether flagged or recognised by its id', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No request'));
    for (const demo of [
      { ...workspace, demo: true, publicChainAccess: consent },
      { id: HOSTED_DEMO_WORKSPACE_ID, demo: false, publicChainAccess: consent },
    ]) {
      expect(syncPublicChainGate(demo, new AbortController().signal)).toBeUndefined();
      expect(await backendNetworks()).toEqual([]);
      expect(await backendStatus('testnet4')).toMatchObject({ connected: false });
      for (const result of await everyRead()) expect(result.status).toBe('rejected');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing for an outdated consent or in a build without public servers', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No request'));
    const stale = { ...consent, textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION + 1 };
    expect(syncPublicChainGate({ ...workspace, publicChainAccess: stale })).toBeUndefined();
    expect(
      syncPublicChainGate(
        { ...workspace, publicChainAccess: consent },
        undefined,
        buildModeFor(false),
      ),
    ).toBeUndefined();
    for (const result of await everyRead()) expect(result.status).toBe('rejected');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never looks for spenders on the public server', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No request'));
    syncPublicChainGate({ ...workspace, publicChainAccess: consent }, new AbortController().signal);
    const spender = await loadSpending(
      {
        txid: TXID,
        vin: [{ coinbase: '00' }],
        vout: [{ n: 0, value: 1, scriptPubKey: { hex: '51' } }],
      },
      { network: 'mainnet', transactions: {} },
      0,
    ).catch((e: unknown) => e);
    expect(String(spender)).toMatch(/own Map Your Sats installation/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops running requests on Disconnect, sends none after it and resets the throttle', async () => {
    const pending: Array<{ url: string; signal?: AbortSignal | null }> = [];
    const fetch = vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          pending.push({ url, signal: init.signal });
          if (url.endsWith('/block-height/0'))
            resolve(new Response(PUBLIC_CHAIN_GENESIS.mainnet, { status: 200 }));
          // Any other request hangs until it is aborted.
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason), {
            once: true,
          });
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const disconnect = new AbortController();
    expect(
      syncPublicChainGate({ ...workspace, publicChainAccess: consent }, disconnect.signal),
    ).toMatchObject({ provider: 'blockstream' });

    const running = fetchHistory('mainnet', HASH).catch((e: unknown) => e);
    await vi.waitFor(() => expect(pending.length).toBe(2));
    expect(pending[1].url).toMatch(/^https:\/\/blockstream\.info\/api\/scripthash\/a{64}\/txs$/);

    // The provider had asked to slow down; Disconnect clears that state.
    const throttle = throttleForOrigin('https://blockstream.info');
    await throttle
      .run(async () => {
        throw Object.assign(new Error('429'), { status: 429, retryAfterMs: 10 * 60_000 });
      })
      .catch(() => undefined);
    expect(throttle.state().kind).toBe('unavailable');

    // What the consent UI's Disconnect does: abort the workspace signal, close the gate.
    disconnect.abort(new DOMException('Disconnected from the public server.', 'AbortError'));
    closePublicChainGate(workspace.id);
    const stopped = await running;
    expect(stopped).toBeInstanceOf(Error);
    expect(pending[1].signal?.aborted).toBe(true);
    expect(throttle.state().kind).toBe('ready');
    expect(publicChainRoute()).toBeUndefined();

    const calls = fetch.mock.calls.length;
    for (const result of await everyRead()) expect(result.status).toBe('rejected');
    expect(await backendStatus('mainnet')).toMatchObject({ connected: false });
    expect(await fetchLiquidBlockTime('liquid', 10).catch(() => 'rejected')).toBeDefined();
    expect(fetch.mock.calls.length).toBe(calls);
  });
});
