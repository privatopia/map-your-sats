import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { loadConfig, loadNetworkConfig, type NetworkConfig } from './config';
import { LIQUID_GENESIS, type LiquidNetwork } from './liquid';
import { allowedRpcMethods, parseRpc } from './rpc-schema';

const BITCOIN_GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
const scriptHash = '1'.repeat(64);
const txid = '2'.repeat(64);
const blockHash = '3'.repeat(64);
const height = 3_000_000;

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
interface Rpc {
  id: number;
  method: string;
  params: unknown[];
}
async function listen(server: http.Server | net.Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return (server.address() as net.AddressInfo).port;
}

/** A synthetic elementsd: answers with the given chain name and genesis hash. */
async function elementsd(network: LiquidNetwork, state: { chain?: string; genesis?: string } = {}) {
  const calls: Rpc[] = [];
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const call = JSON.parse(text) as Rpc;
    calls.push(call);
    const result =
      call.method === 'getblockchaininfo'
        ? {
            chain: state.chain ?? (network === 'liquid' ? 'liquidv1' : 'liquidtestnet'),
            blocks: height,
          }
        : call.method === 'getblockhash'
          ? (state.genesis ?? LIQUID_GENESIS[network])
          : call.method === 'getrawtransaction'
            ? {
                txid: call.params[0],
                blockhash: blockHash,
                confirmations: 7,
                blocktime: 1_700_000_000,
              }
            : { hash: call.params[0], height, time: 1_700_000_000, confirmations: 1 };
    res.end(JSON.stringify({ id: call.id, result }));
  });
  const port = await listen(server);
  cleanup.push(() => server.closeAllConnections());
  return { calls, port };
}

/** A synthetic Liquid indexer speaking the Electrum protocol. */
async function electrs(
  genesis: string,
  state: { history?: unknown[]; transactionHex?: string } = {},
) {
  const calls: Rpc[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const call = JSON.parse(buffer.slice(0, end)) as Rpc;
        buffer = buffer.slice(end + 1);
        calls.push(call);
        const result =
          call.method === 'server.version'
            ? ['electrs-esplora 0.4.1', '1.4']
            : call.method === 'server.features'
              ? { genesis_hash: genesis, hash_function: 'sha256' }
              : call.method === 'server.ping'
                ? null
                : call.method === 'blockchain.headers.subscribe'
                  ? { height, hex: '00'.repeat(120) }
                  : call.method === 'blockchain.scripthash.get_history'
                    ? (state.history ?? [{ tx_hash: txid, height }])
                    : call.method === 'blockchain.scripthash.listunspent'
                      ? []
                      : call.method === 'blockchain.block.header'
                        ? '00'.repeat(120)
                        : (state.transactionHex ?? '0200000001'.padEnd(400, 'ab'));
        socket.write(JSON.stringify({ id: call.id, result }) + '\n');
      }
    });
  });
  const port = await listen(server);
  cleanup.push(() => {
    for (const socket of sockets) socket.destroy();
  });
  return { calls, port };
}

/** A Bitcoin pair the Liquid tests never reach: its addresses refuse connections. */
function unusedBitcoin(network: 'mainnet' | 'testnet4'): NetworkConfig {
  return loadNetworkConfig(network, {
    BITCOIN_RPC_URL: 'http://127.0.0.1:9',
    BITCOIN_RPC_USER: 'unused',
    BITCOIN_RPC_PASSWORD: 'unused',
    FULCRUM_HOST: '127.0.0.1',
    FULCRUM_PORT: '9',
  });
}

async function proxy(
  network: LiquidNetwork,
  upstreams: { elementsPort?: number; electrumPort: number },
  env: Record<string, string> = {},
) {
  const liquid = loadNetworkConfig(network, {
    ...(upstreams.elementsPort === undefined
      ? { MAPYOURSATS_CHAIN_SOURCE: 'electrum' }
      : {
          ELEMENTS_RPC_URL: `http://127.0.0.1:${upstreams.elementsPort}`,
          ELEMENTS_RPC_USER: 'synthetic',
          ELEMENTS_RPC_PASSWORD: 'synthetic',
        }),
    ELECTRUM_HOST: '127.0.0.1',
    ELECTRUM_PORT: String(upstreams.electrumPort),
    UPSTREAM_REQUEST_TIMEOUT_MS: '2000',
    ...env,
  });
  const bitcoin = network === 'liquid' ? 'mainnet' : 'testnet4';
  const application = createApp(
    loadConfig({}, { [bitcoin]: unusedBitcoin(bitcoin), [network]: liquid }),
    { staticDirectory: false },
  );
  const server = http.createServer(application.app);
  const port = await listen(server);
  cleanup.push(() => {
    application.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${port}`;
  const rpc = (target: string, method: string, params: unknown[] = [], name: string = network) =>
    fetch(`${base}/api/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ network: name, target, method, params }),
    });
  const status = async () =>
    (await fetch(`${base}/api/status?network=${network}`)).json() as Promise<{
      connected: boolean;
      height?: number;
    }>;
  return { base, rpc, status };
}

const isIdentifier = (value: unknown) =>
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value));

describe('Liquid backend pair', () => {
  it('lists configured Liquid networks apart from Bitcoin networks, with their pairing and mode', async () => {
    const upstream = await electrs(LIQUID_GENESIS.liquid);
    const f = await proxy('liquid', { electrumPort: upstream.port });
    expect(await (await fetch(`${f.base}/api/networks`)).json()).toEqual({
      networks: ['mainnet'],
      liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'mainnet', indexerOnly: true }],
    });
    const testnet = await electrs(LIQUID_GENESIS.liquidtestnet);
    const t = await proxy('liquidtestnet', { electrumPort: testnet.port });
    expect(await (await fetch(`${t.base}/api/networks`)).json()).toEqual({
      networks: ['testnet4'],
      liquidNetworks: [{ network: 'liquidtestnet', bitcoinNetwork: 'testnet4', indexerOnly: true }],
    });
    const node = await elementsd('liquid');
    const withNode = await electrs(LIQUID_GENESIS.liquid);
    const n = await proxy('liquid', { elementsPort: node.port, electrumPort: withNode.port });
    expect(await (await fetch(`${n.base}/api/networks`)).json()).toEqual({
      networks: ['mainnet'],
      liquidNetworks: [{ network: 'liquid', bitcoinNetwork: 'mainnet', indexerOnly: false }],
    });
    // Discovery is configuration only.
    expect(upstream.calls).toHaveLength(0);
    expect(node.calls).toHaveLength(0);
    expect(withNode.calls).toHaveLength(0);
    expect((await fetch(`${f.base}/api/prices?network=liquid&currency=EUR`)).status).toBe(404);
  });

  it('serves scan reads from the own elementsd and indexer, sending only script hashes and txids', async () => {
    const node = await elementsd('liquid');
    const indexer = await electrs(LIQUID_GENESIS.liquid);
    const f = await proxy('liquid', { elementsPort: node.port, electrumPort: indexer.port });
    expect(await f.status()).toMatchObject({ connected: true, height });
    expect(
      await (await f.rpc('electrum', 'blockchain.scripthash.get_history', [scriptHash])).json(),
    ).toEqual({ result: [{ tx_hash: txid, height }] });
    expect(
      (await f.rpc('electrum', 'blockchain.scripthash.listunspent', [scriptHash])).status,
    ).toBe(200);
    const raw = await (await f.rpc('electrum', 'blockchain.transaction.get', [txid, false])).json();
    expect(raw.result).toMatch(/^[0-9a-f]+$/);
    expect(
      await (await f.rpc('core', 'getrawtransaction', [txid, true, blockHash])).json(),
    ).toMatchObject({ result: { txid, blockhash: blockHash } });
    expect((await f.rpc('core', 'getblockheader', [blockHash, true])).status).toBe(200);
    expect((await f.rpc('core', 'getblockhash', [height])).status).toBe(200);
    expect((await f.rpc('electrum', 'blockchain.block.header', [height])).status).toBe(200);
    // The genesis identity is checked once per pair, as for Bitcoin.
    expect(
      node.calls.filter((call) => call.method === 'getblockhash' && call.params[0] === 0),
    ).toHaveLength(1);
    for (const call of [...node.calls, ...indexer.calls].filter(
      (call) => call.method !== 'server.version',
    ))
      expect(call.params.every(isIdentifier)).toBe(true);
    expect(
      indexer.calls.find((call) => call.method === 'blockchain.scripthash.get_history')?.params,
    ).toEqual([scriptHash]);
  });

  it('keeps no cache: a repeated lookup reaches the indexer again', async () => {
    const indexer = await electrs(LIQUID_GENESIS.liquid);
    const f = await proxy('liquid', { electrumPort: indexer.port });
    for (let n = 0; n < 2; n++)
      expect((await f.rpc('electrum', 'blockchain.transaction.get', [txid])).status).toBe(200);
    expect(
      indexer.calls.filter((call) => call.method === 'blockchain.transaction.get'),
    ).toHaveLength(2);
  });

  it('refuses a Bitcoin Electrum server behind a Liquid name before any lookup', async () => {
    for (const chainSource of ['core', 'electrum'] as const) {
      const node = await elementsd('liquid');
      const bitcoinElectrum = await electrs(BITCOIN_GENESIS);
      const f = await proxy('liquid', {
        ...(chainSource === 'core' && { elementsPort: node.port }),
        electrumPort: bitcoinElectrum.port,
      });
      expect(await f.status()).toMatchObject({ connected: false });
      const response = await f.rpc('electrum', 'blockchain.scripthash.get_history', [scriptHash]);
      expect(response.status).toBe(503);
      expect(bitcoinElectrum.calls.map((call) => call.method)).not.toContain(
        'blockchain.scripthash.get_history',
      );
    }
  });

  it('refuses the other Liquid network and a node on another chain', async () => {
    const testnetIndexer = await electrs(LIQUID_GENESIS.liquidtestnet);
    const crossed = await proxy('liquid', { electrumPort: testnetIndexer.port });
    expect((await crossed.rpc('electrum', 'blockchain.transaction.get', [txid])).status).toBe(503);
    expect(testnetIndexer.calls.map((call) => call.method)).not.toContain(
      'blockchain.transaction.get',
    );

    const indexer = await electrs(LIQUID_GENESIS.liquid);
    for (const state of [
      { chain: 'main', genesis: BITCOIN_GENESIS },
      { chain: 'liquidv1', genesis: LIQUID_GENESIS.liquidtestnet },
      { chain: 'liquidtestnet' },
    ]) {
      const node = await elementsd('liquid', state);
      const f = await proxy('liquid', { elementsPort: node.port, electrumPort: indexer.port });
      expect(await f.status()).toMatchObject({ connected: false });
      expect((await f.rpc('core', 'getrawtransaction', [txid, true])).status).toBe(503);
      expect((await f.rpc('electrum', 'blockchain.transaction.get', [txid])).status).toBe(503);
      expect(node.calls.map((call) => call.method)).not.toContain('getrawtransaction');
    }
    expect(indexer.calls.map((call) => call.method)).not.toContain('blockchain.transaction.get');
  });

  it('runs an indexer-only pair through Electrum alone', async () => {
    const indexer = await electrs(LIQUID_GENESIS.liquidtestnet);
    const f = await proxy('liquidtestnet', { electrumPort: indexer.port });
    expect(await f.status()).toMatchObject({ connected: true, height });
    expect(
      (await f.rpc('electrum', 'blockchain.scripthash.get_history', [scriptHash])).status,
    ).toBe(200);
    const before = indexer.calls.length;
    const core = await f.rpc('core', 'getrawtransaction', [txid, true]);
    expect(core.status).toBe(503);
    expect(indexer.calls).toHaveLength(before);
    expect(await core.json()).toEqual({
      error: 'Elements RPC is not configured for this Liquid network',
      code: 'elements_rpc_not_configured',
    });
  });

  it('admits only the read methods scanning needs, refusing the rest before any upstream', async () => {
    const node = await elementsd('liquid');
    const indexer = await electrs(LIQUID_GENESIS.liquid);
    const f = await proxy('liquid', { elementsPort: node.port, electrumPort: indexer.port });
    for (const [target, method, params] of [
      ['core', 'sendrawtransaction', ['00']],
      ['core', 'dumpblindingkey', ['tlq1qq']],
      ['core', 'importblindingkey', ['tlq1qq', scriptHash]],
      ['core', 'getwalletinfo', []],
      ['core', 'getblock', [blockHash, 2]],
      ['core', 'gettxout', [txid, 0]],
      ['core', 'gettxspendingprevout', [[{ txid, vout: 0 }], {}]],
      ['core', 'getrawtransaction', [txid, 2]],
      ['core', 'getblockheader', [blockHash, false]],
      ['electrum', 'blockchain.transaction.broadcast', ['00']],
      ['electrum', 'blockchain.scripthash.get_balance', [scriptHash]],
      ['electrum', 'blockchain.scripthash.subscribe', [scriptHash]],
      ['electrum', 'blockchain.scripthash.get_history', [scriptHash, 'lq1qqexample']],
      ['electrum', 'blockchain.transaction.get', [txid, true]],
      ['electrum', 'blockchain.block.header', [height, height]],
      ['electrum', 'server.features', []],
    ] as [string, string, unknown[]][])
      expect((await f.rpc(target, method, params)).status).toBe(400);
    expect(node.calls).toHaveLength(0);
    expect(indexer.calls).toHaveLength(0);
  });

  it('bounds history length and response size without partial results', async () => {
    const long = await electrs(LIQUID_GENESIS.liquid, {
      history: Array.from({ length: 3 }, () => ({ tx_hash: txid, height })),
    });
    const f = await proxy('liquid', { electrumPort: long.port }, { MAX_ADDRESS_HISTORY_TXS: '2' });
    const history = await f.rpc('electrum', 'blockchain.scripthash.get_history', [scriptHash]);
    expect(history.status).toBe(413);
    expect(await history.json()).toMatchObject({ code: 'address_history_limit' });

    const large = await electrs(LIQUID_GENESIS.liquid, { transactionHex: 'ab'.repeat(4096) });
    const g = await proxy('liquid', { electrumPort: large.port }, { MAX_RESPONSE_BYTES: '4096' });
    const transaction = await g.rpc('electrum', 'blockchain.transaction.get', [txid]);
    expect(transaction.status).toBe(413);
    expect(await transaction.json()).not.toHaveProperty('result');
  });
});

describe('Liquid request schemas', () => {
  // Shapes of wallet secrets and wallet-identifying material. A 32-byte hex value has the shape
  // of a script hash or txid and cannot be told apart by a schema; the browser keeps the SLIP-77
  // master blinding key out of requests (W3).
  // Synthetic strings of the right shape; no schema checks their checksums.
  const xpub = 'xpub' + 'A'.repeat(107);
  const secrets: unknown[] = [
    `ct(slip77(${'ab'.repeat(32)}),elwpkh(${xpub}/<0;1>/*))`,
    `elwpkh(${xpub}/0/*)`,
    xpub,
    'xprv' + 'B'.repeat(107),
    'K' + 'C'.repeat(51),
    `slip77(${'ab'.repeat(32)})`,
    '02' + 'ab'.repeat(32),
    'ab'.repeat(33),
    'lq1qq' + 'q'.repeat(100),
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    { descriptor: 'ct(slip77(00),elwpkh(xpub))' },
    ['ab'.repeat(32)],
  ];
  it('admits no descriptor, key, address or seed in any parameter of any Liquid method', () => {
    // Identifier-only lists, and each secret at each position among identifiers.
    const fillers: unknown[] = [scriptHash, 0, true, false, null];
    const lists: unknown[][] = [[]];
    for (const a of fillers) {
      lists.push([a]);
      for (const b of fillers) {
        lists.push([a, b]);
        for (const c of fillers) lists.push([a, b, c]);
      }
    }
    const identifierLists = lists.filter((list) => list.length);
    for (const secret of secrets)
      for (const base of identifierLists)
        for (let position = 0; position < base.length; position++)
          lists.push(base.map((value, n) => (n === position ? secret : value)));
    for (const network of ['liquid', 'liquidtestnet'] as const) {
      const methods = allowedRpcMethods(network);
      expect(methods.length).toBeGreaterThan(0);
      for (const entry of methods) {
        const [target, method] = entry.split(':');
        let admitted = 0;
        for (const params of lists) {
          let accepted = true;
          try {
            parseRpc({ network, target, method, params });
          } catch {
            accepted = false;
          }
          if (!accepted) continue;
          admitted++;
          for (const value of params) expect(secrets).not.toContain(value);
        }
        // Every method stays usable with identifiers alone.
        expect(admitted).toBeGreaterThan(0);
      }
    }
  });

  it('admits no field beside network, target, method and params', () => {
    expect(() =>
      parseRpc({
        network: 'liquid',
        target: 'electrum',
        method: 'blockchain.scripthash.get_history',
        params: [scriptHash],
        descriptor: secrets[0],
      }),
    ).toThrow('Invalid RPC request');
  });

  it('keeps the Bitcoin allowlist unchanged', () => {
    expect(allowedRpcMethods('mainnet')).toEqual(allowedRpcMethods('testnet4'));
    expect(allowedRpcMethods('mainnet')).toContain('electrum:blockchain.scripthash.get_balance');
    expect(allowedRpcMethods('liquid')).not.toContain('electrum:blockchain.scripthash.get_balance');
  });
});
