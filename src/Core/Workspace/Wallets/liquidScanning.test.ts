import { afterEach, describe, expect, it, vi } from 'vitest';
import { LBTC_ASSET_ID, EURX_ASSET_ID } from '../../Liquid/assets';
import {
  createFakeLiquidPrimitives,
  encodeFakeLiquidTransaction,
  fakeCtDescriptorText,
  fakeLiquidTxid,
  type FakeLiquidOutput,
} from '../../Liquid/fakeLiquidPrimitives';
import type { LiquidBlindingKey, LiquidPrimitives } from '../../Liquid/primitives';
import { LiquidRpcError } from '../../ChainData/liquidApi';
import { createWorkspace } from '../createWorkspace';
import type { Workspace } from '../workspace';
import { parseWorkspace } from '../Persistence';
import { defaultLabelExportOptions, planLabelExport } from '../Annotations/labels';
import {
  LIQUID_TEST_BLINDING_KEY,
  LIQUID_TEST_XPUB,
} from '../../../../tests/fixtures/liquidLightningWorkspace';
import { createLiquidWallet } from './liquidWallets';
import {
  applyLiquidWalletScan,
  LIQUID_SCAN_BATCH,
  MAX_LIQUID_SCAN_TRANSACTIONS,
  scanLiquidWallet,
  type LiquidScanOptions,
} from './liquidScanning';
import { liquidWalletBalance } from './liquidBalances';
import type { LiquidWallet } from './wallets';

const primitives = createFakeLiquidPrimitives();
const DESCRIPTOR_TEXT = fakeCtDescriptorText(LIQUID_TEST_XPUB, LIQUID_TEST_BLINDING_KEY);
const descriptor = primitives.parseCtDescriptor(DESCRIPTOR_TEXT, 'liquid');
const script = (branch: 0 | 1, index: number) => primitives.deriveScript(descriptor, branch, index);
const keyOf = (branch: 0 | 1, index: number) =>
  primitives.blindingKeyFor(descriptor, script(branch, index).scriptPubKey);
const lbtc = LBTC_ASSET_ID.liquid;
const FOREIGN_SCRIPT = '0014' + 'ee'.repeat(20);
const WALLET_ID = '71000000-0000-4000-8000-000000000001';

type Body = { network: string; target: string; method: string; params: (string | number)[] };

/** A synthetic Liquid indexer behind the proxy's `/api/rpc`. */
class FakeIndexer {
  histories = new Map<string, { tx_hash: string; height: number }[]>();
  raw = new Map<string, string>();
  times = new Map<number, number>();
  limited = new Set<string>();
  unavailable = new Set<string>();
  /** Milliseconds each history request stays in flight; an abort ends it early, as in fetch. */
  historyLatency = 0;
  onHistoryRequest?: () => void;
  requests: { url: string; body: string }[] = [];

  /** Add a transaction paying `outputs`, listed in the history of every own script it pays and
   * of `spends` (scripts whose outputs it spends). */
  add(
    outputs: FakeLiquidOutput[],
    height: number,
    inputs: { txid: string; vout: number }[] = [{ txid: 'ab'.repeat(32), vout: 0 }],
    spends: string[] = [],
  ): string {
    const hex = encodeFakeLiquidTransaction({ network: 'liquid', inputs, outputs });
    const txid = fakeLiquidTxid(hex);
    this.raw.set(txid, hex);
    const scripts = new Set([
      ...outputs.map((output) => output.scriptPubKey).filter((s): s is string => !!s),
      ...spends,
    ]);
    for (const scriptPubKey of scripts) {
      const hash = scriptHashOf(scriptPubKey);
      if (!hash) continue;
      this.histories.set(hash, [...(this.histories.get(hash) ?? []), { tx_hash: txid, height }]);
    }
    if (height > 0) this.times.set(height, 1_700_000_000 + height);
    return txid;
  }

  install() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = (init?.body as string | undefined) ?? '';
        this.requests.push({ url, body });
        init?.signal?.throwIfAborted();
        const request = JSON.parse(body) as Body;
        const reply = (result: unknown) => ({
          ok: true,
          status: 200,
          json: async () => ({ result }),
        });
        if (request.method === 'blockchain.scripthash.get_history') {
          const hash = request.params[0] as string;
          this.onHistoryRequest?.();
          if (this.historyLatency) await inFlight(this.historyLatency, init?.signal);
          if (this.unavailable.has(hash))
            return {
              ok: false,
              status: 503,
              json: async () => ({ error: 'Service unavailable' }),
            };
          if (this.limited.has(hash))
            return {
              ok: false,
              status: 413,
              json: async () => ({
                error: 'Address history exceeds configured transaction limit',
                code: 'address_history_limit',
              }),
            };
          return reply(this.histories.get(hash) ?? []);
        }
        if (request.method === 'blockchain.transaction.get')
          return reply(this.raw.get(request.params[0] as string));
        if (request.method === 'blockchain.block.header') {
          const height = request.params[0] as number;
          return reply(header(this.times.get(height) ?? 0, height));
        }
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: 'RPC method is not allowed' }),
        };
      }),
    );
  }
}

function inFlight(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** Settles with the scan's outcome, or with 'still running' once `ms` have passed. */
function settleWithin(scan: Promise<unknown>, ms: number) {
  return Promise.race([
    scan.then(
      () => 'resolved' as const,
      (error: unknown) => error,
    ),
    new Promise<'still running'>((resolve) => setTimeout(() => resolve('still running'), ms)),
  ]);
}

const scriptHashes = new Map<string, string>();
for (const branch of [0, 1] as const)
  for (let index = 0; index < 60; index++) {
    const derived = script(branch, index);
    scriptHashes.set(derived.scriptPubKey, derived.scripthash);
  }
function scriptHashOf(scriptPubKey: string) {
  return scriptHashes.get(scriptPubKey);
}

function le32(value: number) {
  return [0, 8, 16, 24]
    .map((shift) => ((value >>> shift) & 0xff).toString(16).padStart(2, '0'))
    .join('');
}
function header(time: number, height: number) {
  return '00'.repeat(68) + le32(time) + le32(height) + '00'.repeat(40);
}

function newWorkspace(): { workspace: Workspace; wallet: LiquidWallet } {
  const workspace = createWorkspace('Liquid scan', 'mainnet');
  const wallet = createLiquidWallet(
    { id: WALLET_ID, name: 'Liquid', color: '#17becf', descriptor: DESCRIPTOR_TEXT },
    workspace,
    primitives,
  );
  workspace.wallets.liquid = [wallet];
  return { workspace, wallet };
}

const options = (extra: Partial<LiquidScanOptions> = {}): LiquidScanOptions => ({
  primitives,
  gap: 5,
  maxIndex: 100,
  ...extra,
});

async function scanAndApply(workspace: Workspace, extra: Partial<LiquidScanOptions> = {}) {
  const wallet = workspace.wallets.liquid![0];
  const result = await scanLiquidWallet(
    wallet,
    'mainnet',
    workspace.chainData.liquid,
    options(extra),
  );
  return { result, workspace: applyLiquidWalletScan(workspace, result) };
}

afterEach(() => vi.unstubAllGlobals());

describe('Liquid wallet scan', () => {
  it('turns a descriptor into scripts, histories and unblinded own outputs in chainData.liquid', async () => {
    const indexer = new FakeIndexer();
    const receive = indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: script(0, 3).scriptPubKey,
          asset: lbtc,
          amount: 50_000,
          blindedTo: keyOf(0, 3),
        },
        { kind: 'blinded', scriptPubKey: FOREIGN_SCRIPT, asset: lbtc, amount: 70_000 },
        { kind: 'fee', asset: lbtc, amount: 30 },
      ],
      100,
    );
    const eurx = indexer.add(
      [
        {
          kind: 'explicit',
          scriptPubKey: script(1, 0).scriptPubKey,
          asset: EURX_ASSET_ID,
          amount: 2_000_000_000,
        },
        { kind: 'fee', asset: lbtc, amount: 25 },
      ],
      0,
    );
    indexer.install();
    const { workspace } = newWorkspace();
    const { result, workspace: next } = await scanAndApply(workspace);

    // Receive: used index 3, then five unused, checked in batches of ten.
    expect(result.wallet.addresses.filter((a) => a.branch === 0)).toHaveLength(10);
    expect(result.wallet.addresses.filter((a) => a.branch === 1)).toHaveLength(10);
    expect(result.wallet.scanComplete).toBe(true);
    const liquid = next.chainData.liquid!;
    expect(liquid.network).toBe('liquid');
    expect(liquid.histories![script(0, 3).scripthash].history).toEqual([
      { tx_hash: receive, height: 100 },
    ]);
    expect(liquid.transactions[receive].vout).toEqual([
      {
        n: 0,
        kind: 'unblinded',
        scriptPubKey: script(0, 3).scriptPubKey,
        asset: lbtc,
        amount: 50_000,
      },
      { n: 1, kind: 'blinded', scriptPubKey: FOREIGN_SCRIPT },
      { n: 2, kind: 'fee', asset: lbtc, amount: 30 },
    ]);
    expect(liquid.transactions[receive].status).toMatchObject({
      kind: 'confirmed',
      blockHeight: 100,
      blocktime: 1_700_000_100,
    });
    expect(liquid.transactions[eurx].status).toMatchObject({ kind: 'mempool' });

    // The saved workspace validates and keeps the observations.
    const saved = parseWorkspace(JSON.parse(JSON.stringify(next)));
    expect(saved.chainData.liquid).toEqual(liquid);
    expect(saved.wallets.liquid![0].addresses).toHaveLength(20);

    const balance = liquidWalletBalance(saved.wallets.liquid![0], saved.chainData.liquid);
    expect(balance.assets.map((a) => [a.known?.ticker, a.confirmed, a.unconfirmed])).toEqual([
      ['L-BTC', 50_000n, 0n],
      ['EURx', 0n, 2_000_000_000n],
    ]);
    expect(balance.complete).toBe(true);
  });

  it('opens outputs blinded to the view key of their own branch and index', async () => {
    // An ELIP-150 view key written /<0;1>/*: each script has the key of its own slot.
    const viewKey =
      'xprv9s21ZrQH143K28NgQ7bHCF61hy9VzwquBZvpzTwXLsbmQLRJ6iV9k2hUBRt5qzmBaSpeMj5LdcsHaXJvM7iFEivPryRcL8irN7Na9p65UUb';
    const text = `ct(${viewKey}/<0;1>/*,elwpkh(${LIQUID_TEST_XPUB}/<0;1>/*))`;
    const view = primitives.parseCtDescriptor(text, 'liquid');
    const indexer = new FakeIndexer();
    const txid = indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: script(1, 2).scriptPubKey,
          asset: lbtc,
          amount: 4_000,
          blindedTo: primitives.blindingKeyFor(view, script(1, 2).scriptPubKey, {
            branch: 1,
            index: 2,
          }),
        },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      9,
    );
    indexer.install();
    const workspace = createWorkspace('Liquid view key', 'mainnet');
    workspace.wallets.liquid = [
      createLiquidWallet(
        { id: WALLET_ID, name: 'Liquid', color: '#17becf', descriptor: text },
        workspace,
        primitives,
      ),
    ];
    const { workspace: next } = await scanAndApply(workspace);
    expect(next.chainData.liquid!.transactions[txid].vout[0]).toMatchObject({
      kind: 'unblinded',
      amount: 4_000,
    });
  });

  it('sends only script hashes, txids and heights and never key material', async () => {
    const indexer = new FakeIndexer();
    const txid = indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: script(0, 0).scriptPubKey,
          asset: lbtc,
          amount: 1_000,
          blindedTo: keyOf(0, 0),
        },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      7,
    );
    indexer.install();
    const { workspace } = newWorkspace();
    const { result } = await scanAndApply(workspace);
    const secrets = [
      LIQUID_TEST_BLINDING_KEY,
      DESCRIPTOR_TEXT,
      LIQUID_TEST_XPUB,
      ...result.wallet.addresses.flatMap((a) => [
        primitives.blindingKeyFor(descriptor, a.scriptPubKey),
        a.scriptPubKey,
        a.address,
      ]),
    ];
    const allowed = new Set<string | number>([
      ...result.wallet.addresses.map((a) => a.scripthash),
      txid,
      7,
    ]);
    expect(indexer.requests.length).toBeGreaterThan(0);
    for (const request of indexer.requests) {
      expect(request.url).toBe('/api/rpc');
      for (const secret of secrets) expect(request.body).not.toContain(secret);
      const body = JSON.parse(request.body) as Body;
      expect(Object.keys(body).sort()).toEqual(['method', 'network', 'params', 'target']);
      expect(body).toMatchObject({ network: 'liquid', target: 'electrum' });
      for (const param of body.params) expect(allowed.has(param)).toBe(true);
    }
  });

  it('keeps an own output that does not open blinded and the balance incomplete', async () => {
    const indexer = new FakeIndexer();
    const wrongKey = keyOf(1, 40) as LiquidBlindingKey;
    const txid = indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: script(0, 0).scriptPubKey,
          asset: lbtc,
          amount: 9_000,
          blindedTo: wrongKey,
        },
        {
          kind: 'blinded',
          scriptPubKey: script(0, 1).scriptPubKey,
          asset: lbtc,
          amount: 1_000,
          blindedTo: keyOf(0, 1),
        },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      5,
    );
    indexer.install();
    const { workspace } = newWorkspace();
    const { workspace: next } = await scanAndApply(workspace);
    const tx = next.chainData.liquid!.transactions[txid];
    expect(tx.vout[0]).toEqual({ n: 0, kind: 'blinded', scriptPubKey: script(0, 0).scriptPubKey });
    expect(tx.vout[1]).toMatchObject({ kind: 'unblinded', amount: 1_000 });
    const balance = liquidWalletBalance(next.wallets.liquid![0], next.chainData.liquid);
    expect(balance.unknownOutputs).toBe(1);
    expect(balance.complete).toBe(false);
    expect(balance.assets[0]).toMatchObject({ confirmed: 1_000n, outputs: 1 });
  });

  it('opens a saved blinded output once a later scan derives its script', async () => {
    const indexer = new FakeIndexer();
    const txid = indexer.add(
      [
        {
          kind: 'blinded',
          scriptPubKey: script(0, 0).scriptPubKey,
          asset: lbtc,
          amount: 1_000,
          blindedTo: keyOf(0, 0),
        },
        {
          kind: 'blinded',
          scriptPubKey: script(0, 12).scriptPubKey,
          asset: lbtc,
          amount: 2_000,
          blindedTo: keyOf(0, 12),
        },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      5,
    );
    indexer.install();
    const first = await scanAndApply(newWorkspace().workspace, { maxIndex: 10 });
    expect(first.result.wallet.scanComplete).toBe(true);
    expect(first.workspace.chainData.liquid!.transactions[txid].vout[1].kind).toBe('blinded');
    const second = await scanAndApply(first.workspace, { maxIndex: 10, gap: 20 });
    expect(second.result.wallet.scanComplete).toBe(false);
    const third = await scanAndApply(second.workspace, { maxIndex: 40, gap: 20 });
    expect(third.workspace.chainData.liquid!.transactions[txid].vout[1]).toMatchObject({
      kind: 'unblinded',
      amount: 2_000,
    });
  });

  it('follows reorganizations and keeps replaced transactions out of the balance', async () => {
    const indexer = new FakeIndexer();
    const own = script(0, 0).scriptPubKey;
    const original = indexer.add(
      [
        { kind: 'blinded', scriptPubKey: own, asset: lbtc, amount: 5_000, blindedTo: keyOf(0, 0) },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      0,
    );
    indexer.install();
    const first = await scanAndApply(newWorkspace().workspace);
    expect(
      liquidWalletBalance(first.workspace.wallets.liquid![0], first.workspace.chainData.liquid)
        .assets[0],
    ).toMatchObject({ unconfirmed: 5_000n });

    // The mempool transaction is replaced by one paying a different amount, confirmed at 200.
    indexer.histories.clear();
    const replacement = indexer.add(
      [
        { kind: 'blinded', scriptPubKey: own, asset: lbtc, amount: 4_000, blindedTo: keyOf(0, 0) },
        { kind: 'fee', asset: lbtc, amount: 20 },
      ],
      200,
    );
    const second = await scanAndApply(first.workspace);
    expect(second.result.missingTransactionCount).toBe(1);
    expect(second.workspace.chainData.liquid!.transactions[original]).toBeDefined();
    const balance = liquidWalletBalance(
      second.workspace.wallets.liquid![0],
      second.workspace.chainData.liquid,
    );
    expect(balance.assets).toEqual([
      expect.objectContaining({ confirmed: 4_000n, unconfirmed: 0n, outputs: 1 }),
    ]);

    // A reorganization moves the replacement to height 201 without reloading it.
    indexer.histories.set(script(0, 0).scripthash, [{ tx_hash: replacement, height: 201 }]);
    indexer.times.set(201, 1_800_000_000);
    const loadsBefore = indexer.requests.filter((r) => r.body.includes('transaction.get')).length;
    const third = await scanAndApply(second.workspace);
    expect(third.workspace.chainData.liquid!.transactions[replacement].status).toMatchObject({
      kind: 'confirmed',
      blockHeight: 201,
      blocktime: 1_800_000_000,
    });
    expect(indexer.requests.filter((r) => r.body.includes('transaction.get')).length).toBe(
      loadsBefore,
    );
  });

  it('marks a transaction no history lists any more inactive and unlinks its swap trade', async () => {
    const indexer = new FakeIndexer();
    const own = script(0, 0).scriptPubKey;
    const swap = indexer.add(
      [
        { kind: 'blinded', scriptPubKey: own, asset: lbtc, amount: 5_000, blindedTo: keyOf(0, 0) },
        { kind: 'fee', asset: lbtc, amount: 10 },
      ],
      0,
    );
    indexer.install();
    const first = await scanAndApply(newWorkspace().workspace);
    const linked: Workspace = {
      ...first.workspace,
      trades: {
        entries: [
          {
            id: '71000000-0000-4000-8000-0000000000aa',
            kind: 'sell',
            sats: 5_000,
            liquidTxid: swap,
            source: 'liquid-swap',
          },
        ],
      },
    };

    // The mempool transaction leaves without a trace.
    indexer.histories.clear();
    const second = await scanAndApply(linked);
    expect(second.result.missingTransactionCount).toBe(1);
    expect(second.workspace.chainData.liquid!.transactions[swap].status).toEqual({
      kind: 'inactive',
      confirmations: -1,
    });
    expect(parseWorkspace(JSON.parse(JSON.stringify(second.workspace))).chainData.liquid).toEqual(
      second.workspace.chainData.liquid,
    );
    expect(second.workspace.trades!.entries[0]).toEqual({
      id: '71000000-0000-4000-8000-0000000000aa',
      kind: 'sell',
      sats: 5_000,
      reportedTxid: swap,
    });

    // Listed again, it is active again.
    indexer.histories.set(script(0, 0).scripthash, [{ tx_hash: swap, height: 300 }]);
    indexer.times.set(300, 1_800_000_000);
    const third = await scanAndApply(second.workspace);
    expect(third.workspace.chainData.liquid!.transactions[swap].status).toMatchObject({
      kind: 'confirmed',
      blockHeight: 300,
    });
  });

  it('records a script over the history limit and marks the scan incomplete', async () => {
    const indexer = new FakeIndexer();
    indexer.limited.add(script(0, 2).scripthash);
    indexer.install();
    const { result } = await scanAndApply(newWorkspace().workspace);
    expect(result.wallet.historyLimitScripts).toEqual([script(0, 2).scripthash]);
    expect(result.wallet.scanComplete).toBe(false);
    // The limited script counts as used: the gap restarts after it.
    expect(result.wallet.addresses.filter((a) => a.branch === 0)).toHaveLength(10);
  });

  it('keeps scanning up to a script over the history limit when a later scan has a smaller gap', async () => {
    const indexer = new FakeIndexer();
    const limited = script(0, 25).scripthash;
    indexer.limited.add(limited);
    indexer.install();
    const first = await scanAndApply(newWorkspace().workspace, { gap: 30 });
    expect(first.result.wallet.historyLimitScripts).toEqual([limited]);
    const second = await scanAndApply(first.workspace, { gap: 10 });
    expect(second.result.wallet.addresses.some((a) => a.scripthash === limited)).toBe(true);
    expect(second.result.wallet.historyLimitScripts).toEqual([limited]);
    expect(second.result.wallet.scanComplete).toBe(false);
    // An address limit below the script keeps the warning it cannot check.
    const third = await scanAndApply(second.workspace, { gap: 10, maxIndex: 20 });
    expect(third.result.wallet.historyLimitScripts).toEqual([limited]);
    expect(third.result.wallet.scanComplete).toBe(false);
    // Once the server reads it, the warning goes.
    indexer.limited.clear();
    const fourth = await scanAndApply(third.workspace, { gap: 10 });
    expect(fourth.result.wallet.historyLimitScripts).toBeUndefined();
    expect(fourth.result.wallet.scanComplete).toBe(true);
  });

  it('ends the scan when it is cancelled during the first history requests', async () => {
    const indexer = new FakeIndexer();
    indexer.historyLatency = 20;
    const controller = new AbortController();
    indexer.onHistoryRequest = () => {
      if (!controller.signal.aborted) setTimeout(() => controller.abort(), 5);
    };
    indexer.install();
    const outcome = await settleWithin(
      scanLiquidWallet(
        newWorkspace().wallet,
        'mainnet',
        undefined,
        options({ signal: controller.signal }),
      ),
      2_000,
    );
    expect(outcome).toMatchObject({ name: 'AbortError' });
    // Both branches queued behind the first wave; none of the queued lookups was sent.
    expect(indexer.requests.length).toBeLessThan(2 * LIQUID_SCAN_BATCH);
  });

  it('ends the scan with the error when one history request fails with 503', async () => {
    const indexer = new FakeIndexer();
    indexer.historyLatency = 10;
    indexer.unavailable.add(script(0, 0).scripthash);
    indexer.install();
    const outcome = await settleWithin(
      scanLiquidWallet(newWorkspace().wallet, 'mainnet', undefined, options()),
      2_000,
    );
    expect(outcome).toBeInstanceOf(LiquidRpcError);
    expect(outcome).toMatchObject({ status: 503 });
  });

  it('stops at the address limit and records the scan as incomplete', async () => {
    const indexer = new FakeIndexer();
    indexer.add(
      [{ kind: 'explicit', scriptPubKey: script(0, 4).scriptPubKey, asset: lbtc, amount: 1 }],
      3,
    );
    indexer.install();
    const { result } = await scanAndApply(newWorkspace().workspace, { maxIndex: 5, gap: 5 });
    expect(result.wallet.addresses.filter((a) => a.branch === 0)).toHaveLength(5);
    expect(result.wallet.scanComplete).toBe(false);
    await expect(
      scanLiquidWallet(newWorkspace().wallet, 'mainnet', undefined, options({ gap: 0 })),
    ).rejects.toThrow('gap');
    await expect(
      scanLiquidWallet(newWorkspace().wallet, 'mainnet', undefined, options({ maxIndex: 1001 })),
    ).rejects.toThrow('address limit');
  });

  it('loads at most the per-scan transaction budget and continues on the next scan', async () => {
    const indexer = new FakeIndexer();
    for (let i = 0; i <= MAX_LIQUID_SCAN_TRANSACTIONS; i++)
      indexer.add(
        [{ kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: i + 1 }],
        10,
        [{ txid: 'cd'.repeat(32), vout: i }],
      );
    indexer.install();
    const first = await scanAndApply(newWorkspace().workspace);
    expect(first.result.truncated).toBe(true);
    expect(first.result.wallet.scanComplete).toBe(false);
    expect(Object.keys(first.workspace.chainData.liquid!.transactions)).toHaveLength(
      MAX_LIQUID_SCAN_TRANSACTIONS,
    );
    const second = await scanAndApply(first.workspace);
    expect(second.result.truncated).toBe(false);
    expect(second.result.wallet.scanComplete).toBe(true);
    expect(Object.keys(second.workspace.chainData.liquid!.transactions)).toHaveLength(
      MAX_LIQUID_SCAN_TRANSACTIONS + 1,
    );
  });

  it('reopens saved blinded outputs the transaction budget left for a later scan', async () => {
    const indexer = new FakeIndexer();
    const txids: string[] = [];
    for (let i = 0; i <= MAX_LIQUID_SCAN_TRANSACTIONS; i++)
      txids.push(
        indexer.add(
          [
            { kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: 1 },
            {
              kind: 'blinded',
              scriptPubKey: script(0, 12).scriptPubKey,
              asset: lbtc,
              amount: i + 1,
              blindedTo: keyOf(0, 12),
            },
          ],
          10,
          [{ txid: 'cd'.repeat(32), vout: i }],
        ),
      );
    indexer.install();
    // Two scans that do not derive the second script yet load every transaction blinded.
    const first = await scanAndApply(newWorkspace().workspace, { maxIndex: 10 });
    const second = await scanAndApply(first.workspace, { maxIndex: 10 });
    expect(Object.keys(second.workspace.chainData.liquid!.transactions)).toHaveLength(
      MAX_LIQUID_SCAN_TRANSACTIONS + 1,
    );
    // Deriving it reopens what the budget allows and leaves the scan incomplete.
    const third = await scanAndApply(second.workspace, { maxIndex: 40, gap: 20 });
    expect(third.result.truncated).toBe(true);
    expect(third.result.wallet.scanComplete).toBe(false);
    // The next scan derives no new script but still reopens the rest.
    const fourth = await scanAndApply(third.workspace, { maxIndex: 40, gap: 20 });
    expect(fourth.result.truncated).toBe(false);
    expect(fourth.result.wallet.scanComplete).toBe(true);
    const transactions = fourth.workspace.chainData.liquid!.transactions;
    expect(txids.filter((txid) => transactions[txid].vout[1].kind !== 'unblinded')).toEqual([]);
  });

  it('skips an unreadable transaction and marks the scan incomplete', async () => {
    const indexer = new FakeIndexer();
    const good = indexer.add(
      [{ kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: 3 }],
      4,
    );
    const bad = 'ef'.repeat(32);
    indexer.raw.set(bad, 'deadbeef');
    indexer.histories.get(script(0, 0).scripthash)!.push({ tx_hash: bad, height: 4 });
    indexer.install();
    const { result, workspace } = await scanAndApply(newWorkspace().workspace);
    expect(result.unreadableTransactionCount).toBe(1);
    expect(result.wallet.scanComplete).toBe(false);
    expect(Object.keys(workspace.chainData.liquid!.transactions)).toEqual([good]);
    const balance = liquidWalletBalance(workspace.wallets.liquid![0], workspace.chainData.liquid);
    expect(balance.missingTransactions).toBe(1);
    expect(balance.complete).toBe(false);
  });

  it('never lets key material reach an error message or the console', async () => {
    const indexer = new FakeIndexer();
    indexer.add(
      [{ kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: 3 }],
      4,
    );
    indexer.install();
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const leaky: LiquidPrimitives = {
      ...primitives,
      decodeTransaction: () => {
        throw new Error(`cannot decode with ${LIQUID_TEST_BLINDING_KEY} ${DESCRIPTOR_TEXT}`);
      },
    };
    const error = await scanLiquidWallet(
      newWorkspace().wallet,
      'mainnet',
      undefined,
      options({ primitives: leaky }),
    ).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
    const text = `${String(error)} ${(error as Error).stack ?? ''} ${JSON.stringify(error)}`;
    expect(text).not.toContain(LIQUID_TEST_BLINDING_KEY);
    expect((error as Error).cause).toBeUndefined();
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('keeps edits made during the scan and ignores a removed wallet', async () => {
    const indexer = new FakeIndexer();
    indexer.install();
    const { workspace, wallet } = newWorkspace();
    const result = await scanLiquidWallet(wallet, 'mainnet', undefined, options());
    const renamed = {
      ...workspace,
      wallets: { ...workspace.wallets, liquid: [{ ...wallet, name: 'Renamed', color: '#000000' }] },
    };
    const applied = applyLiquidWalletScan(renamed, result);
    expect(applied.wallets.liquid![0]).toMatchObject({ name: 'Renamed', color: '#000000' });
    expect(applied.wallets.liquid![0].addresses).toHaveLength(20);
    const removed = { ...workspace, wallets: { ...workspace.wallets, liquid: [] } };
    expect(applyLiquidWalletScan(removed, result)).toBe(removed);
  });

  it('opens outputs that pay another Liquid wallet of the workspace', async () => {
    const otherText = fakeCtDescriptorText(LIQUID_TEST_XPUB, '6b'.repeat(32), 'elsh-wpkh');
    const other = primitives.parseCtDescriptor(otherText, 'liquid');
    const otherScript = primitives.deriveScript(other, 0, 0);
    const indexer = new FakeIndexer();
    const txid = indexer.add(
      [
        { kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: 1 },
        {
          kind: 'blinded',
          scriptPubKey: otherScript.scriptPubKey,
          asset: lbtc,
          amount: 600,
          blindedTo: primitives.blindingKeyFor(other, otherScript.scriptPubKey),
        },
      ],
      3,
    );
    indexer.install();
    const { wallet } = newWorkspace();
    const otherWallet: LiquidWallet = {
      id: '71000000-0000-4000-8000-000000000002',
      name: 'Other',
      color: '#123456',
      descriptor: other.text,
      scriptType: other.scriptType,
      addresses: [
        {
          branch: 0,
          index: 0,
          scriptPubKey: otherScript.scriptPubKey,
          scripthash: otherScript.scripthash,
          address: otherScript.address,
        },
      ],
    };
    const result = await scanLiquidWallet(
      wallet,
      'mainnet',
      undefined,
      options({ otherWallets: [otherWallet] }),
    );
    expect(result.transactions.find((tx) => tx.txid === txid)!.vout[1]).toMatchObject({
      kind: 'unblinded',
      amount: 600,
    });
  });
});

describe('plain exports of a workspace with a Liquid wallet', () => {
  it('leave out the descriptor and its blinding key', async () => {
    const indexer = new FakeIndexer();
    indexer.add(
      [{ kind: 'explicit', scriptPubKey: script(0, 0).scriptPubKey, asset: lbtc, amount: 3 }],
      4,
    );
    indexer.install();
    const { workspace } = await scanAndApply(newWorkspace().workspace);
    workspace.annotations.entities[`xpub:${LIQUID_TEST_XPUB}`] = {
      label: 'labelled key',
      note: '',
      icon: '',
      bookmarked: false,
    };
    for (const profile of ['generic', 'sparrow'] as const) {
      const plan = planLabelExport(workspace, {
        ...defaultLabelExportOptions(),
        profile,
        includeKeyLabels: true,
        walletNameFallback: true,
        includeEntityLabels: true,
      });
      expect(plan.content).not.toContain(LIQUID_TEST_BLINDING_KEY);
      expect(plan.content).not.toContain('slip77');
    }
  });
});
