import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  backendLiquidNetworkModes,
  backendLiquidNetworks,
  classifyLiquidRpcFailure,
  fetchLiquidBlockTime,
  fetchLiquidHistory,
  fetchLiquidTransactionHex,
} from './liquidApi';

const hash = (char: string) => char.repeat(64);

function reply(result: unknown, init: { ok?: boolean; status?: number; body?: unknown } = {}) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => init.body ?? { result },
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function le32(value: number) {
  return [0, 8, 16, 24]
    .map((shift) => ((value >>> shift) & 0xff).toString(16).padStart(2, '0'))
    .join('');
}

afterEach(() => vi.unstubAllGlobals());

describe('Liquid network discovery', () => {
  it('reads the separate liquidNetworks field and checks each pairing', async () => {
    reply(undefined, {
      body: {
        networks: ['mainnet', 'testnet4'],
        liquidNetworks: [
          { network: 'liquid', bitcoinNetwork: 'mainnet' },
          { network: 'liquidtestnet', bitcoinNetwork: 'testnet4' },
        ],
      },
    });
    await expect(backendLiquidNetworks()).resolves.toEqual(['liquid', 'liquidtestnet']);
    await expect(backendLiquidNetworks(undefined, 'testnet4')).resolves.toEqual(['liquidtestnet']);
    reply(undefined, { body: { networks: ['mainnet'] } });
    await expect(backendLiquidNetworks()).resolves.toEqual([]);
    reply(undefined, {
      body: {
        networks: ['mainnet'],
        liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'testnet4' }],
      },
    });
    await expect(backendLiquidNetworks()).rejects.toThrow('invalid Liquid network');
  });
});

describe('Liquid network modes', () => {
  it('reads which Liquid networks run on an indexer alone', async () => {
    reply(undefined, {
      body: {
        networks: ['mainnet', 'testnet4'],
        liquidNetworks: [
          { network: 'liquid', bitcoinNetwork: 'mainnet', indexerOnly: false },
          { network: 'liquidtestnet', bitcoinNetwork: 'testnet4', indexerOnly: true },
        ],
      },
    });
    await expect(backendLiquidNetworkModes()).resolves.toEqual([
      { network: 'liquid', indexerOnly: false },
      { network: 'liquidtestnet', indexerOnly: true },
    ]);
    await expect(backendLiquidNetworks(undefined, 'testnet4')).resolves.toEqual(['liquidtestnet']);
    // A proxy that predates the field always had an Elements node.
    reply(undefined, {
      body: { liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'mainnet' }] },
    });
    await expect(backendLiquidNetworkModes()).resolves.toEqual([
      { network: 'liquid', indexerOnly: false },
    ]);
    reply(undefined, {
      body: { liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'mainnet', indexerOnly: 1 }] },
    });
    await expect(backendLiquidNetworkModes()).rejects.toThrow('invalid Liquid network');
  });

  it('classifies a node call refused by an indexer-only pair by its code', async () => {
    reply(undefined, {
      ok: false,
      status: 503,
      body: {
        error: 'Elements RPC is not configured for this Liquid network',
        code: 'elements_rpc_not_configured',
      },
    });
    const error = await fetchLiquidHistory('liquid', hash('b')).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'elements_rpc_not_configured', status: 503 });
    expect(classifyLiquidRpcFailure(error)).toBe('backend-unavailable');
  });
});

describe('Liquid requests', () => {
  it('send only script hashes to the history call, without an address', async () => {
    const fetchMock = reply([{ tx_hash: hash('a'), height: 5 }]);
    await expect(fetchLiquidHistory('liquid', hash('b'))).resolves.toEqual([
      { tx_hash: hash('a'), height: 5 },
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
      network: 'liquid',
      target: 'electrum',
      method: 'blockchain.scripthash.get_history',
      params: [hash('b')],
    });
  });

  it('refuse any parameter that is not a script hash, txid or height before a request', async () => {
    const fetchMock = reply([]);
    for (const param of [
      'ct(slip77(' + hash('5') + '),elwpkh(xpub/<0;1>/*))',
      'lq1qqfakeaddress',
      hash('A'),
      '0014' + 'ee'.repeat(20),
    ])
      await expect(fetchLiquidHistory('liquid', param)).rejects.toThrow('script hashes');
    await expect(fetchLiquidBlockTime('liquid', -1)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fetchLiquidHistory('mainnet' as 'liquid', hash('b'))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reject malformed histories and transactions', async () => {
    reply([{ tx_hash: hash('a'), height: -2 }]);
    await expect(fetchLiquidHistory('liquid', hash('b'))).rejects.toThrow('Liquid history');
    reply('zz');
    await expect(fetchLiquidTransactionHex('liquid', hash('b'))).rejects.toThrow('transaction');
    reply('ABCD');
    await expect(fetchLiquidTransactionHex('liquid', hash('b'))).resolves.toBe('abcd');
  });

  it('classify the history limit by its stable code', async () => {
    reply(undefined, {
      ok: false,
      status: 413,
      body: {
        error: 'Address history exceeds configured transaction limit',
        code: 'address_history_limit',
      },
    });
    const error = await fetchLiquidHistory('liquid', hash('b')).catch((cause: unknown) => cause);
    expect(classifyLiquidRpcFailure(error)).toBe('history-limit');
    reply(undefined, { ok: false, status: 503, body: { error: 'Elements RPC unavailable' } });
    const unavailable = await fetchLiquidHistory('liquid', hash('b')).catch(
      (cause: unknown) => cause,
    );
    expect(classifyLiquidRpcFailure(unavailable)).toBe('backend-unavailable');
  });

  it('read the block time from a header that names the requested height', async () => {
    const header = (time: number, height: number) =>
      '00'.repeat(68) + le32(time) + le32(height) + '11'.repeat(50);
    reply(header(1_733_000_000, 3_000_000));
    await expect(fetchLiquidBlockTime('liquid', 3_000_000)).resolves.toBe(1_733_000_000);
    reply(header(1_733_000_000, 2_999_999));
    await expect(fetchLiquidBlockTime('liquid', 3_000_000)).resolves.toBeUndefined();
    reply(undefined, { ok: false, status: 503, body: { error: 'down' } });
    await expect(fetchLiquidBlockTime('liquid', 3_000_000)).resolves.toBeUndefined();
  });
});
