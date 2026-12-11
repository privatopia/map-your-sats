import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createChainDataAcquisition } from '../Core/Workspace/Session/chainDataAcquisition';
import type { Workspace } from '../Core/Workspace/workspace';
import { useBackendNetworks } from './useBackendNetworks';
import { BUILD_MODE, buildChainDataUnavailableReason, HOSTED_MODE } from '../buildMode';
import {
  publicChainRoute,
  subscribePublicChainGate,
  syncPublicChainGate,
} from '../Core/ChainData/publicChainGate';
import { isDemoWorkspace, publicChainSignal } from './ChainConsent/chainConsent';
import type { Network } from '../Core/Bitcoin';
import { useWorkspaces } from './Workspace/useWorkspaces';
import type { SavedWorkspace } from '../Core/Workspace/Persistence';
import { appServices } from './appServices';
import { parseLookupFragment } from './deepLink';
import { useLocale } from './i18n';
import {
  createFeedback,
  type Feedback,
  type FeedbackInput,
  type FeedbackOptions,
} from './feedback';

const NO_PUBLIC_ROUTE = () => undefined;
const HOSTED_DEMO_OFFLINE_REASON = 'Live lookups are disabled in this demo.';

/** Without a backend every network can hold an offline workspace. */
const BROWSER_ONLY_NETWORKS: Network[] = ['mainnet', 'testnet4'];

type SetNotice = (feedback: FeedbackInput, options?: FeedbackOptions) => void;

export function useAppState() {
  const workspaces = useWorkspaces(appServices.workspaceStore);
  const activeWorkspace = workspaces.active?.data;
  const fetchScope = workspaces.active?.fetchScope;
  const getUnlockedWorkspace = workspaces.getUnlocked;
  const workspaceId = activeWorkspace?.id;
  const workspaceNetwork = activeWorkspace?.network;
  const workspaceDemo = activeWorkspace?.demo;
  const publicChainAccess = activeWorkspace?.publicChainAccess;
  // Hosted build: only the open workspace's current consent opens the public request gate.
  // A layout effect runs before every passive effect, so no child effect sees a stale gate.
  useLayoutEffect(() => {
    if (!HOSTED_MODE) return;
    syncPublicChainGate(
      workspaceId ? { id: workspaceId, demo: !!workspaceDemo, publicChainAccess } : undefined,
      workspaceId ? publicChainSignal(workspaceId) : undefined,
    );
  }, [workspaceId, workspaceDemo, publicChainAccess]);
  const publicChain = useSyncExternalStore(
    subscribePublicChainGate,
    HOSTED_MODE ? publicChainRoute : NO_PUBLIC_ROUTE,
  );
  const publicRoute = publicChain?.workspaceId === workspaceId ? publicChain : undefined;
  const [connectionCheck, setConnectionCheck] = useState(0);
  const { networks, statuses, discoveryError, providerState } = useBackendNetworks(
    connectionCheck,
    publicRoute && workspaceNetwork ? { route: publicRoute, network: workspaceNetwork } : undefined,
  );
  /** Why this build cannot load chain data for the open workspace right now, if it cannot. */
  // The hosted demo can never connect, so it must not suggest connecting.
  const chainDataUnavailableReason =
    HOSTED_MODE && activeWorkspace && isDemoWorkspace(activeWorkspace)
      ? HOSTED_DEMO_OFFLINE_REASON
      : buildChainDataUnavailableReason(BUILD_MODE, !!publicRoute);
  const allowNetwork =
    !!workspaceNetwork &&
    !!networks?.includes(workspaceNetwork) &&
    !!statuses[workspaceNetwork]?.connected &&
    !discoveryError;
  const chainDataAcquisition = useMemo(
    () =>
      createChainDataAcquisition({
        allowNetwork,
        activeWorkspace:
          workspaceId && workspaceNetwork
            ? { id: workspaceId, network: workspaceNetwork, demo: !!workspaceDemo }
            : undefined,
        getUnlocked: getUnlockedWorkspace,
        fetchScope,
      }),
    [workspaceId, workspaceNetwork, workspaceDemo, getUnlockedWorkspace, fetchScope, allowNetwork],
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [unlock, setUnlock] = useState<SavedWorkspace>();
  const [fileDialog, setFileDialog] = useState<File>();
  const [aboutOpen, setAboutOpen] = useState<false | 'guide' | 'about' | 'connection'>(false);
  const displayNetwork = activeWorkspace?.network ?? networks?.[0];
  const status = displayNetwork ? statuses[displayNetwork] : undefined;
  const unsupportedNetwork =
    !HOSTED_MODE &&
    !!activeWorkspace &&
    !activeWorkspace.demo &&
    !!networks &&
    !networks.includes(activeWorkspace.network) &&
    !discoveryError;
  const statusError =
    discoveryError ||
    (unsupportedNetwork
      ? `Backend does not support ${activeWorkspace!.network}.`
      : (status?.error ?? ''));
  const connected = !!status?.connected && !statusError;
  const [deleteEntry, setDeleteEntry] = useState<SavedWorkspace>();
  const startWorkspace = () => setCreateOpen(true);
  const availableNetworks = HOSTED_MODE
    ? BROWSER_ONLY_NETWORKS
    : discoveryError
      ? undefined
      : networks;
  const [deepLinkRef, setDeepLinkRef] = useState<string>();
  // A #?s= fragment is external navigation intent: consume it once and clear it
  // from the address bar so the reference never re-enters history or logs.
  useEffect(() => {
    const consume = () => {
      const ref = parseLookupFragment(window.location.hash);
      if (ref === undefined) return;
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      setDeepLinkRef(ref);
    };
    consume();
    window.addEventListener('hashchange', consume);
    return () => window.removeEventListener('hashchange', consume);
  }, []);
  const [notice, setNoticeValue] = useState<Feedback>();
  const [noticeSequence, setNoticeSequence] = useState(0);
  // Notices are written in the language of the moment; after a switch they would stay in the old one.
  const locale = useLocale();
  const [noticeLocale, setNoticeLocale] = useState(locale);
  if (noticeLocale !== locale) {
    setNoticeLocale(locale);
    if (notice?.kind === 'notice') setNoticeValue(undefined);
  }
  const setNotice = useCallback<SetNotice>((feedback, options) => {
    setNoticeValue(
      typeof feedback === 'string'
        ? feedback
          ? createFeedback(feedback, options)
          : undefined
        : feedback,
    );
  }, []);
  useEffect(() => {
    if (!notice || notice.lifetime !== 'timed') return;
    const timer = setTimeout(() => setNotice(undefined), 8000);
    return () => clearTimeout(timer);
  }, [notice, noticeSequence, setNotice]);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const workspaceTabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const tabs = workspaceTabs.current;
    const active = tabs?.querySelector<HTMLElement>('.active');
    if (!tabs || !active) return;
    const reveal = () => {
      const bounds = tabs.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      if (item.left < bounds.left) tabs.scrollLeft -= bounds.left - item.left;
      else if (item.right > bounds.right) tabs.scrollLeft += item.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(tabs);
    return () => observer.disconnect();
  }, [activeWorkspace?.id, workspaces.unlocked.length]);
  const activeWorkspaceRef = useRef(activeWorkspace);
  // Latest-workspace ref for callbacks (guards of the form "is this still the
  // same workspace?"). Published from a layout effect rather than during render:
  // mutating a ref during render is unsafe under concurrent rendering because
  // React may discard the render, and it also made React Compiler skip this
  // component. useLayoutEffect (not useEffect) keeps the value fresh before
  // paint, so event handlers observe the same value they did before. Declared
  // ahead of every other effect that reads it.
  useLayoutEffect(() => {
    activeWorkspaceRef.current = activeWorkspace;
  });
  const saveBeforeLeaving = () => {
    const id = activeWorkspaceRef.current?.id;
    return id ? (workspaces.getUnlocked(id)?.persist() ?? Promise.resolve()) : Promise.resolve();
  };
  const activateWorkspace = (id?: string) => {
    if (id !== activeWorkspaceRef.current?.id) void saveBeforeLeaving().catch(() => {});
    workspaces.setActiveId(id);
  };
  const openWorkspace = (data: Workspace, password: string) => {
    void saveBeforeLeaving().catch(() => {});
    workspaces.open(data, password);
  };
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const id = activeWorkspaceRef.current?.id;
      const session = id ? getUnlockedWorkspace(id) : undefined;
      if (session && session.revision !== session.savedRevision) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [getUnlockedWorkspace]);
  return {
    chainDataAcquisition,
    /** Hosted: the open public route of the active workspace, if it is connected. */
    publicChain: publicRoute,
    /** Hosted: throttle state of the public provider (`unavailable` after repeated 429s). */
    publicProviderState: providerState,
    chainDataUnavailableReason,
    workspaces,
    activeWorkspace,
    fetchScope,
    getUnlockedWorkspace,
    workspaceId,
    createOpen,
    setCreateOpen,
    startWorkspace,
    availableNetworks,
    unlock,
    setUnlock,
    fileDialog,
    setFileDialog,
    aboutOpen,
    setAboutOpen,
    connectionCheck,
    setConnectionCheck,
    networks,
    statuses,
    discoveryError,
    displayNetwork,
    status,
    unsupportedNetwork,
    statusError,
    connected,
    deleteEntry,
    setDeleteEntry,
    deepLinkRef,
    setDeepLinkRef,
    notice,
    setNotice,
    noticeSequence,
    setNoticeSequence,
    error,
    setError,
    fileInput,
    workspaceTabs,
    activeWorkspaceRef,
    saveBeforeLeaving,
    activateWorkspace,
    openWorkspace,
  };
}

/** App session, navigation, connection and feedback services Workspace consumes. */
export type AppState = ReturnType<typeof useAppState>;
