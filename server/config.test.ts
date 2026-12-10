import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, loadEnvironment, loadNetworkConfig, networkConfigDirectory } from './config';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});
const values = (network: string) => ({
  BITCOIN_RPC_URL: `https://${network}.invalid:8332`,
  BITCOIN_RPC_USER: `${network}-user`,
  BITCOIN_RPC_PASSWORD: `${network}-password`,
  FULCRUM_HOST: `${network}-electrum.invalid`,
  FULCRUM_PORT: network === 'mainnet' ? '50002' : '51002',
  FULCRUM_TLS: 'true',
});
const text = (env: Record<string, string>) =>
  Object.entries(env)
    .map(([key, value]) => `${key}='${value}'`)
    .join('\n');
async function directory() {
  const value = await mkdtemp(path.join(tmpdir(), 'chaingraph-network-config-'));
  directories.push(value);
  return value;
}

describe('isolated runtime network configuration', () => {
  it('discovers both files without mixing credentials or mutating the process environment', async () => {
    const dir = await directory();
    const main = {
      ...values('mainnet'),
      BITCOIN_RPC_PASSWORD: 'literal$HOME${USER}#password',
      SERVER_PORT: '9999',
    };
    const test = {
      ...values('testnet4'),
      BITCOIN_RPC_PASSWORD: 'different-password',
      CORE_RPC_MAX_CONCURRENCY: '2',
      FULCRUM_MAX_CONCURRENCY: '3',
      MAPYOURSATS_USE_TXOSPENDERINDEX: 'true',
    };
    await writeFile(path.join(dir, '.env.mainnet'), text(main));
    await writeFile(path.join(dir, '.env.testnet4'), text(test));
    const before = process.env.BITCOIN_RPC_PASSWORD;
    const config = loadEnvironment({
      ...values('ignored-ambient'),
      MAPYOURSATS_NETWORK_CONFIG_DIR: dir,
      SERVER_PORT: '4321',
      MAPYOURSATS_USE_TXOSPENDERINDEX: 'true',
    });
    expect(Object.keys(config.networks)).toEqual(['mainnet', 'testnet4']);
    expect(config.port).toBe(4321);
    expect(config.networks.mainnet).toMatchObject({
      network: 'mainnet',
      coreUser: 'mainnet-user',
      corePassword: main.BITCOIN_RPC_PASSWORD,
      electrumHost: 'mainnet-electrum.invalid',
      electrumTls: true,
      coreConcurrency: 16,
      electrumConcurrency: 16,
      useTxoSpenderIndex: false,
    });
    expect(config.networks.testnet4).toMatchObject({
      network: 'testnet4',
      coreUser: 'testnet4-user',
      corePassword: test.BITCOIN_RPC_PASSWORD,
      coreConcurrency: 2,
      electrumConcurrency: 3,
      useTxoSpenderIndex: true,
    });
    expect(process.env.BITCOIN_RPC_PASSWORD).toBe(before);
    expect(Object.isFrozen(config.networks.mainnet)).toBe(true);
    expect(Object.isFrozen(config.networks)).toBe(true);
  });
  it('supports either network alone and rejects absent files despite ambient upstream credentials', async () => {
    for (const network of ['mainnet', 'testnet4'] as const) {
      const dir = await directory();
      expect(() =>
        loadEnvironment({ ...values(network), MAPYOURSATS_NETWORK_CONFIG_DIR: dir }),
      ).toThrow('No network configuration found');
      await writeFile(path.join(dir, `.env.${network}`), text(values(network)));
      expect(
        Object.keys(loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir }).networks),
      ).toEqual([network]);
    }
  });
  it('rejects filename/network mismatches and partial configuration rather than borrowing another pair', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, '.env.mainnet'), text(values('mainnet')));
    await writeFile(
      path.join(dir, '.env.testnet4'),
      text({ ...values('testnet4'), BITCOIN_NETWORK: 'mainnet' }),
    );
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow(
      'Invalid testnet4 configuration file',
    );
    await writeFile(
      path.join(dir, '.env.testnet4'),
      'FULCRUM_HOST=testnet4.invalid\nFULCRUM_PORT=51002',
    );
    expect(() =>
      loadEnvironment({ ...values('mainnet'), MAPYOURSATS_NETWORK_CONFIG_DIR: dir }),
    ).toThrow('Invalid testnet4 configuration file');
  });
  it('retains cookie authentication and reports malformed or oversized files without their contents', async () => {
    const dir = await directory();
    const env = values('mainnet');
    delete (env as Partial<typeof env>).BITCOIN_RPC_USER;
    delete (env as Partial<typeof env>).BITCOIN_RPC_PASSWORD;
    await writeFile(
      path.join(dir, '.env.mainnet'),
      text({ ...env, BITCOIN_RPC_COOKIE_FILE: '/run/cookies/mainnet.cookie' }),
    );
    expect(
      loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir }).networks.mainnet?.coreCookieFile,
    ).toBe('/run/cookies/mainnet.cookie');
    await writeFile(
      path.join(dir, '.env.mainnet'),
      text({
        ...values('mainnet'),
        BITCOIN_RPC_URL: 'https://private-user:private-password@private.invalid',
      }),
    );
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow(
      /^Invalid mainnet configuration file$/,
    );
    await writeFile(path.join(dir, '.env.mainnet'), 'secret'.repeat(12000));
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow(
      /^Unable to load mainnet configuration file$/,
    );
    await rm(path.join(dir, '.env.mainnet'));
    await mkdir(path.join(dir, '.env.mainnet'));
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow(
      /^Unable to load mainnet configuration file$/,
    );
  });
  it('rejects invalid shared/network bounds and validates configured pair identities', () => {
    const mainnet = loadNetworkConfig('mainnet', values('mainnet'));
    expect(() => loadConfig({}, {})).toThrow('at least one');
    expect(() => loadConfig({}, { testnet4: mainnet })).toThrow('valid network pair');
    expect(() =>
      loadConfig({ CORS_ALLOW_ORIGINS: 'https://host.invalid/path' }, { mainnet }),
    ).toThrow('CORS_ALLOW_ORIGINS');
    expect(() => loadNetworkConfig('mainnet', { ...values('mainnet'), FULCRUM_PORT: '0' })).toThrow(
      'FULCRUM_PORT',
    );
    expect(() =>
      loadNetworkConfig('mainnet', {
        ...values('mainnet'),
        FULCRUM_HOST: 'https://endpoint.invalid',
      }),
    ).toThrow('FULCRUM_HOST');
    expect(() =>
      loadNetworkConfig('mainnet', { ...values('mainnet'), BITCOIN_RPC_COOKIE_FILE: '/cookie' }),
    ).toThrow('authentication mode');
  });
  it('defaults spender lookup off and accepts only literal boolean configuration values', () => {
    // An empty value counts as unset, like every product setting.
    for (const setting of [undefined, '', 'false'])
      expect(
        loadNetworkConfig('mainnet', {
          ...values('mainnet'),
          MAPYOURSATS_USE_TXOSPENDERINDEX: setting,
        }).useTxoSpenderIndex,
      ).toBe(false);
    expect(
      loadNetworkConfig('mainnet', {
        ...values('mainnet'),
        MAPYOURSATS_USE_TXOSPENDERINDEX: 'true',
      }).useTxoSpenderIndex,
    ).toBe(true);
    for (const setting of ['1', 'TRUE', 'yes'])
      expect(() =>
        loadNetworkConfig('mainnet', {
          ...values('mainnet'),
          MAPYOURSATS_USE_TXOSPENDERINDEX: setting,
        }),
      ).toThrow('MAPYOURSATS_USE_TXOSPENDERINDEX');
  });
});

describe('network configuration directory', () => {
  const none = () => false;

  it('prefers MAPYOURSATS_NETWORK_CONFIG_DIR, then CHAINGRAPH_NETWORK_CONFIG_DIR', () => {
    const exists = () => true;
    expect(
      networkConfigDirectory(
        { MAPYOURSATS_NETWORK_CONFIG_DIR: '/srv/new', CHAINGRAPH_NETWORK_CONFIG_DIR: '/srv/old' },
        exists,
      ),
    ).toBe(path.resolve('/srv/new'));
    expect(networkConfigDirectory({ CHAINGRAPH_NETWORK_CONFIG_DIR: '/srv/old' }, exists)).toBe(
      path.resolve('/srv/old'),
    );
  });

  it('ignores an empty setting', () => {
    expect(
      networkConfigDirectory(
        { MAPYOURSATS_NETWORK_CONFIG_DIR: '', CHAINGRAPH_NETWORK_CONFIG_DIR: '/srv/old' },
        none,
      ),
    ).toBe(path.resolve('/srv/old'));
    expect(networkConfigDirectory({ MAPYOURSATS_NETWORK_CONFIG_DIR: '' }, none)).toBe(
      process.cwd(),
    );
  });

  it('uses the container mount point that exists, current name first', () => {
    expect(networkConfigDirectory({}, () => true)).toBe('/run/map-your-sats');
    expect(networkConfigDirectory({}, (directory) => directory === '/run/chaingraph')).toBe(
      '/run/chaingraph',
    );
  });

  it('falls back to the working directory for native runs', () => {
    expect(networkConfigDirectory({}, none)).toBe(process.cwd());
  });

  it('loads files from the CHAINGRAPH_ directory when the MAPYOURSATS_ setting is empty', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, '.env.testnet4'), text(values('testnet4')));
    const config = loadEnvironment({
      MAPYOURSATS_NETWORK_CONFIG_DIR: '',
      CHAINGRAPH_NETWORK_CONFIG_DIR: dir,
    });
    expect(Object.keys(config.networks)).toEqual(['testnet4']);
  });
});

const liquidValues = (network: 'liquid' | 'liquidtestnet') => ({
  ELEMENTS_RPC_URL: `http://${network}-elements.invalid:7041`,
  ELEMENTS_RPC_USER: `${network}-user`,
  ELEMENTS_RPC_PASSWORD: `${network}-password`,
  ELECTRUM_HOST: `${network}-electrs.invalid`,
  ELECTRUM_PORT: '50001',
});

describe('Liquid network configuration', () => {
  it('loads each Liquid file beside its paired Bitcoin file without mixing settings', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, '.env.mainnet'), text(values('mainnet')));
    await writeFile(path.join(dir, '.env.testnet4'), text(values('testnet4')));
    await writeFile(path.join(dir, '.env.liquid'), text(liquidValues('liquid')));
    await writeFile(
      path.join(dir, '.env.liquidtestnet'),
      text({ ...liquidValues('liquidtestnet'), ELECTRUM_TLS: 'true' }),
    );
    const config = loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir });
    expect(Object.keys(config.networks)).toEqual([
      'mainnet',
      'testnet4',
      'liquid',
      'liquidtestnet',
    ]);
    expect(config.networks.liquid).toMatchObject({
      network: 'liquid',
      coreUrl: 'http://liquid-elements.invalid:7041/',
      coreUser: 'liquid-user',
      corePassword: 'liquid-password',
      electrumHost: 'liquid-electrs.invalid',
      electrumPort: 50001,
      electrumTls: false,
      useTxoSpenderIndex: false,
    });
    expect(config.networks.liquid).not.toHaveProperty('mempoolUrl');
    expect(config.networks.liquid).not.toHaveProperty('priceProvider');
    expect(config.networks.liquid).not.toHaveProperty('chainSource');
    expect(config.networks.liquidtestnet).toMatchObject({
      network: 'liquidtestnet',
      coreUser: 'liquidtestnet-user',
      electrumTls: true,
    });
    // Bitcoin pairs are unchanged by the presence of Liquid files.
    expect(config.networks.mainnet).toEqual(loadNetworkConfig('mainnet', values('mainnet')));
  });
  it('has no default endpoint: an incomplete Liquid file is refused', () => {
    for (const missing of ['ELEMENTS_RPC_URL', 'ELECTRUM_HOST', 'ELECTRUM_PORT'] as const) {
      const env: Record<string, string> = { ...liquidValues('liquid') };
      delete env[missing];
      expect(() => loadNetworkConfig('liquid', env)).toThrow(missing);
    }
    expect(() =>
      loadNetworkConfig('liquid', { ...liquidValues('liquid'), ELEMENTS_RPC_PASSWORD: undefined }),
    ).toThrow('Elements RPC authentication mode');
    expect(() =>
      loadNetworkConfig('liquid', {
        ...liquidValues('liquid'),
        ELEMENTS_RPC_URL: 'https://user:secret@elements.invalid',
      }),
    ).toThrow(/^Invalid configuration: ELEMENTS_RPC_URL$/);
    expect(() =>
      loadNetworkConfig('liquid', { ...liquidValues('liquid'), ELECTRUM_TLS: 'yes' }),
    ).toThrow('ELECTRUM_TLS');
  });
  it('accepts an indexer-only pair and refuses Elements settings it would not use', () => {
    const indexer = {
      MAPYOURSATS_CHAIN_SOURCE: 'electrum',
      ELECTRUM_HOST: 'electrs.invalid',
      ELECTRUM_PORT: '50002',
      ELECTRUM_TLS: 'true',
    };
    const config = loadNetworkConfig('liquidtestnet', indexer);
    expect(config).toMatchObject({ network: 'liquidtestnet', chainSource: 'electrum' });
    expect(config).not.toHaveProperty('coreUrl');
    expect(() =>
      loadNetworkConfig('liquidtestnet', { ...indexer, ELEMENTS_RPC_URL: 'http://e.invalid' }),
    ).toThrow('ELEMENTS_RPC_URL');
  });
  it('refuses Bitcoin settings in a Liquid file, so a copied Bitcoin file is never misread', () => {
    for (const extra of [
      { BITCOIN_RPC_URL: 'http://node.invalid:8332' },
      { BITCOIN_NETWORK: 'mainnet' },
      { FULCRUM_HOST: 'fulcrum.invalid' },
      { CORE_RPC_MAX_CONCURRENCY: '2' },
      { MAPYOURSATS_MEMPOOL_URL: 'https://mempool.invalid' },
      { CHAINGRAPH_PRICE_PROVIDER: 'mempool.space' },
      { MAPYOURSATS_USE_TXOSPENDERINDEX: 'true' },
    ])
      expect(() => loadNetworkConfig('liquid', { ...liquidValues('liquid'), ...extra })).toThrow(
        'does not apply to liquid',
      );
    expect(() => loadNetworkConfig('liquid', values('mainnet'))).toThrow();
  });
  it('serves a Liquid network only beside its paired Bitcoin network', async () => {
    const liquid = loadNetworkConfig('liquid', liquidValues('liquid'));
    const liquidtestnet = loadNetworkConfig('liquidtestnet', liquidValues('liquidtestnet'));
    const testnet4 = loadNetworkConfig('testnet4', values('testnet4'));
    expect(() => loadConfig({}, { liquid })).toThrow('Configure mainnet as well');
    expect(() => loadConfig({}, { testnet4, liquid })).toThrow('Configure mainnet as well');
    expect(() => loadConfig({}, { liquidtestnet: liquid })).toThrow('valid network pair');
    expect(Object.keys(loadConfig({}, { testnet4, liquidtestnet }).networks)).toEqual([
      'testnet4',
      'liquidtestnet',
    ]);
    const dir = await directory();
    await writeFile(path.join(dir, '.env.liquid'), text(liquidValues('liquid')));
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow();
  });
  it('reports a malformed Liquid file without its contents', async () => {
    const dir = await directory();
    await writeFile(path.join(dir, '.env.mainnet'), text(values('mainnet')));
    await writeFile(
      path.join(dir, '.env.liquid'),
      text({ ...liquidValues('liquid'), ELEMENTS_RPC_URL: 'https://user:hunter2@private.invalid' }),
    );
    expect(() => loadEnvironment({ MAPYOURSATS_NETWORK_CONFIG_DIR: dir })).toThrow(
      /^Invalid liquid configuration file$/,
    );
  });
});
