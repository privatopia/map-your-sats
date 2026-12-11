import { PUBLIC_CHAIN_NOT_CONNECTED_REASON } from '../../../buildMode';
import type { Network } from '../../Bitcoin/network';
import type { LiquidNetwork } from '../../Liquid/network';
import type { ChainObservation } from '../transaction';
import { publicChainRoute, type PublicChainRoute } from '../publicChainGate';
import { EsploraBitcoinReader } from './bitcoin';
import { EsploraClient, PublicChainError } from './client';
import type { PublicChainProviderId } from './consent';
import { PUBLIC_CHAIN_PROVIDERS } from './contract';
import {
  esploraClientTextGet,
  liquidChainSource,
  LiquidEsploraReader,
  type LiquidChainSource,
} from './liquid';
import { throttleForOrigin, type ThrottleState } from './throttle';

/**
 * Readers for the hosted build's public Esplora requests, one per provider and network, so the
 * genesis check and the Liquid block-time cache are reused. All of them share the provider's
 * Esplora client transport and throttle. Nothing here runs unless the gate in
 * `publicChainGate.ts` is open; `openPublicChain` throws otherwise, before any request.
 */

const bitcoinReaders = new Map<string, EsploraBitcoinReader>();
const liquidSources = new Map<string, LiquidChainSource>();

/** Fixed message when the gate is closed. Same failure kind as a missing backend. */
export class PublicChainNotConnectedError extends PublicChainError {
  constructor() {
    super('backend-unavailable');
    this.message = PUBLIC_CHAIN_NOT_CONNECTED_REASON;
    this.name = 'PublicChainNotConnectedError';
  }
}

/** The open route and a signal that also ends on Disconnect, or a throw before any request. */
export function openPublicChain(signal?: AbortSignal): {
  route: PublicChainRoute;
  signal: AbortSignal;
} {
  signal?.throwIfAborted();
  const route = publicChainRoute();
  if (!route) throw new PublicChainNotConnectedError();
  return { route, signal: signal ? AbortSignal.any([signal, route.signal]) : route.signal };
}

export function bitcoinReaderFor(
  provider: PublicChainProviderId,
  network: Network,
): EsploraBitcoinReader {
  const key = `${provider}:${network}`;
  let reader = bitcoinReaders.get(key);
  if (!reader) {
    reader = new EsploraBitcoinReader(provider, network);
    bitcoinReaders.set(key, reader);
  }
  return reader;
}

export function liquidSourceFor(
  provider: PublicChainProviderId,
  network: LiquidNetwork,
): LiquidChainSource {
  const key = `${provider}:${network}`;
  let source = liquidSources.get(key);
  if (!source) {
    const client = new EsploraClient(provider, network);
    source = liquidChainSource(
      new LiquidEsploraReader({ provider, network, get: esploraClientTextGet(client) }),
    );
    liquidSources.set(key, source);
  }
  return source;
}

/** Where public observations come from: the `esplora` source with the provider id. */
export function esploraObservation(
  provider: PublicChainProviderId,
  observedAt = new Date().toISOString(),
): ChainObservation {
  return { source: 'esplora', provider, observedAt };
}

/** Throttle state of a provider, for a "provider unavailable" message. */
export function publicChainProviderState(provider: PublicChainProviderId): ThrottleState {
  return throttleForOrigin(PUBLIC_CHAIN_PROVIDERS[provider].origin).state();
}

export function subscribePublicChainProviderState(
  provider: PublicChainProviderId,
  listener: (state: ThrottleState) => void,
): () => void {
  return throttleForOrigin(PUBLIC_CHAIN_PROVIDERS[provider].origin).subscribe(listener);
}

/** Test hook: forget cached readers so a test starts with a fresh genesis check. */
export function resetPublicChainReaders(): void {
  bitcoinReaders.clear();
  liquidSources.clear();
}
