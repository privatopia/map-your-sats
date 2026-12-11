import { useEffect, useMemo, useState } from 'react';
import type { Network } from '../Core/Bitcoin';
import { HOSTED_MODE } from '../buildMode';
import { backendNetworks, backendStatus, type BackendStatus } from '../Core/ChainData/api';
import type { PublicChainRoute } from '../Core/ChainData/publicChainGate';
import { subscribePublicChainProviderState } from '../Core/ChainData/esplora/routing';
import type { ThrottleState } from '../Core/ChainData/esplora/throttle';

const READY: ThrottleState = { kind: 'ready' };
const NO_NETWORKS: Network[] = [];
const NO_STATUSES: Partial<Record<Network, BackendStatus>> = {};

/** How often a connected hosted workspace asks the public server for its tip height. */
export const PUBLIC_CHAIN_STATUS_INTERVAL_MS = 60_000;

/** Fixed text while the public provider refuses requests (after repeated HTTP 429). */
export const PUBLIC_PROVIDER_UNAVAILABLE = 'The public server asked to slow down. Try again later.';
/** Fixed text when the tip height could not be read for another reason. */
export const PUBLIC_PROVIDER_UNREACHABLE = "Couldn't reach the public server.";

/**
 * Discovery is independent of upstream health. Each poll owns its network and cancellation.
 * The hosted build has no backend: it asks nothing until the open workspace is connected to a
 * public server (`publicChain`), then polls only that workspace's network, slowly.
 */
export function useBackendNetworks(
  refreshToken: number,
  publicChain?: { route: PublicChainRoute; network: Network },
) {
  const [networks, setNetworks] = useState<Network[]>();
  const [statuses, setStatuses] = useState<Partial<Record<Network, BackendStatus>>>({});
  const [discoveryError, setDiscoveryError] = useState('');
  const publicRoute = publicChain?.route;
  const publicNetwork = publicChain?.network;
  // Hosted: results belong to one route and network; a stale one is ignored when deriving.
  const [publicResult, setPublicResult] = useState<{
    route: PublicChainRoute;
    network: Network;
    status?: BackendStatus;
    providerState: ThrottleState;
  }>();
  useEffect(() => {
    if (!HOSTED_MODE || !publicRoute || !publicNetwork) return;
    const route = publicRoute;
    const network = publicNetwork;
    const stop = new AbortController();
    const signal = AbortSignal.any([route.signal, stop.signal]);
    const update = (change: { status?: BackendStatus; providerState?: ThrottleState }) => {
      if (signal.aborted) return;
      setPublicResult((current) => {
        const base =
          current?.route === route && current.network === network
            ? current
            : { route, network, providerState: READY };
        return { ...base, ...change };
      });
    };
    let polling = false;
    const poll = () => {
      if (polling || signal.aborted) return;
      polling = true;
      void backendStatus(network, AbortSignal.any([signal, AbortSignal.timeout(45_000)]))
        .then(
          (status) => update({ status }),
          () =>
            update({ status: { network, connected: false, error: PUBLIC_PROVIDER_UNREACHABLE } }),
        )
        .finally(() => {
          polling = false;
        });
    };
    poll();
    const timer = setInterval(poll, PUBLIC_CHAIN_STATUS_INTERVAL_MS);
    const unsubscribe = subscribePublicChainProviderState(route.provider, (state) =>
      update(
        state.kind === 'unavailable'
          ? {
              providerState: state,
              status: { network, connected: false, error: PUBLIC_PROVIDER_UNAVAILABLE },
            }
          : { providerState: state },
      ),
    );
    return () => {
      stop.abort();
      clearInterval(timer);
      unsubscribe();
    };
  }, [refreshToken, publicRoute, publicNetwork]);
  const publicCurrent =
    publicResult?.route === publicRoute && publicResult?.network === publicNetwork
      ? publicResult
      : undefined;
  const hostedNetworks = useMemo(() => (publicNetwork ? [publicNetwork] : []), [publicNetwork]);
  const publicStatus = publicCurrent?.status;
  const hostedStatuses = useMemo(
    (): Partial<Record<Network, BackendStatus>> =>
      publicStatus ? { [publicStatus.network]: publicStatus } : {},
    [publicStatus],
  );
  useEffect(() => {
    if (HOSTED_MODE) return;
    const lifetime = new AbortController();
    const pending = new Map<Network, AbortController>();
    let supported = new Set<Network>();
    let discovering = false;
    const pollNetwork = (network: Network) => {
      if (pending.has(network)) return;
      const controller = new AbortController();
      pending.set(network, controller);
      void backendStatus(
        network,
        AbortSignal.any([lifetime.signal, controller.signal, AbortSignal.timeout(45000)]),
      )
        .then((status) => {
          if (!lifetime.signal.aborted && !controller.signal.aborted && supported.has(network))
            setStatuses((current) => ({ ...current, [network]: status }));
        })
        .catch(() => {
          if (!lifetime.signal.aborted && !controller.signal.aborted && supported.has(network))
            setStatuses((current) => ({
              ...current,
              [network]: { network, connected: false, error: `${network} backend is unavailable.` },
            }));
        })
        .finally(() => {
          if (pending.get(network) === controller) pending.delete(network);
        });
    };
    const discover = async () => {
      if (discovering) return;
      discovering = true;
      await backendNetworks(AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]))
        .then((available) => {
          if (lifetime.signal.aborted) return;
          supported = new Set(available);
          for (const [network, controller] of pending)
            if (!supported.has(network)) {
              controller.abort();
              pending.delete(network);
            }
          setNetworks((current) =>
            JSON.stringify(current) === JSON.stringify(available) ? current : available,
          );
          setStatuses((current) =>
            Object.fromEntries(
              Object.entries(current).filter(([network]) => supported.has(network as Network)),
            ),
          );
          setDiscoveryError('');
          for (const network of available) pollNetwork(network);
        })
        .catch(() => {
          if (!lifetime.signal.aborted)
            setDiscoveryError('Cannot discover supported networks. Check the backend connection.');
        });
      discovering = false;
    };
    void discover();
    const timer = setInterval(() => {
      void discover();
    }, 15000);
    return () => {
      lifetime.abort();
      for (const controller of pending.values()) controller.abort();
      clearInterval(timer);
    };
  }, [refreshToken]);
  if (HOSTED_MODE)
    return {
      networks: publicRoute ? hostedNetworks : NO_NETWORKS,
      statuses: publicRoute ? hostedStatuses : NO_STATUSES,
      discoveryError: '',
      providerState: publicCurrent?.providerState ?? READY,
    };
  return { networks, statuses, discoveryError, providerState: READY };
}
