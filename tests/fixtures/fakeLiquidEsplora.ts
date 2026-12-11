import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import {
  PUBLIC_CHAIN_GENESIS,
  PUBLIC_CHAIN_PROVIDERS,
} from '../../src/Core/ChainData/esplora/contract';
import { EsploraClient, type FetchLike } from '../../src/Core/ChainData/esplora/client';
import { esploraClientTextGet, LiquidEsploraReader } from '../../src/Core/ChainData/esplora/liquid';
import type { LiquidNetwork } from '../../src/Core/Liquid/network';
import { instantThrottle } from './esploraServer';

/** Synthetic Esplora replies for Liquid tests. No real network is ever contacted. */

export const h = (digit: string) => digit.repeat(64);
/** Synthetic distinct txid number `n`. */
export const txidOf = (n: number) => 'c' + n.toString(16).padStart(63, '0');
/** Esplora script hash of an output script: plain SHA256, not the Electrum order. */
export const esploraHash = (scriptPubKey: string) => bytesToHex(sha256(hexToBytes(scriptPubKey)));
export const confirmedAt = (height: number, time = 1_700_000_000 + height) => ({
  confirmed: true,
  block_height: height,
  block_hash: height.toString(16).padStart(64, 'b'),
  block_time: time,
});

export type FakeEsploraReply = string | { status: number } | Error;
export interface RecordedEsploraRequest {
  url: string;
  init: RequestInit;
}

/** A synthetic Esplora server for one Liquid network, answering by path; records every request. */
export class FakeLiquidEsplora {
  routes = new Map<string, FakeEsploraReply>();
  requests: RecordedEsploraRequest[] = [];
  readonly base: string;

  constructor(readonly network: LiquidNetwork) {
    this.base = PUBLIC_CHAIN_PROVIDERS.blockstream.baseUrls[network];
    this.routes.set('/block-height/0', PUBLIC_CHAIN_GENESIS[network]);
  }

  json(path: string, value: unknown) {
    this.routes.set(path, JSON.stringify(value));
  }

  fetch: FetchLike = async (url, init) => {
    this.requests.push({ url, init });
    if (!url.startsWith(this.base)) throw new Error('Unexpected host.');
    const reply = this.routes.get(url.slice(this.base.length));
    if (reply instanceof Error) throw reply;
    if (reply === undefined) return new Response('not found', { status: 404 });
    if (typeof reply !== 'string')
      return new Response('upstream said no', { status: reply.status });
    return new Response(reply, { status: 200 });
  };

  /** A reader on the Esplora client (the one transport) with this server and no real waits. */
  reader() {
    const client = new EsploraClient('blockstream', this.network, {
      fetch: this.fetch,
      throttle: instantThrottle(),
    });
    return new LiquidEsploraReader({
      provider: 'blockstream',
      network: this.network,
      get: esploraClientTextGet(client),
    });
  }

  paths() {
    return this.requests.map((request) => request.url.slice(this.base.length));
  }
}
