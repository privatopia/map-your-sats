// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildModeFor, type BuildMode } from '../../buildMode';
import {
  PUBLIC_CHAIN_CONSENT_TEXT,
  PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
  type PublicChainConsent,
} from '../../Core/ChainData/esplora/consent';
import { publicChainRoute } from '../../Core/ChainData/publicChainGate';
import { createWorkspace } from '../../Core/Workspace/createWorkspace';
import { WorkspaceStore } from '../../Core/Workspace/Session/WorkspaceStore';
import { setLocale } from '../i18n';
import { DEMO_WORKSPACE_ID } from '../FrontPage/demoWorkspace';
import { chainConsentPrompts } from './chainConsent';
import { ChainConsentDialog } from './ChainConsentDialog';
import { useChainConsent, type ChainConsentState } from './useChainConsent';

const HOSTED = buildModeFor(true);
const SELF_HOSTED = buildModeFor(false);
const TEXT = PUBLIC_CHAIN_CONSENT_TEXT.blockstream;

afterEach(() => {
  act(() => chainConsentPrompts.settle(false));
  cleanup();
  setLocale('en');
});

function openStore(options: { demo?: boolean; id?: string; consent?: PublicChainConsent } = {}) {
  const store = new WorkspaceStore({
    initialError: '',
    list: () => [],
    assertCurrent: () => {},
    save: vi.fn(async () => []),
    load: vi.fn(),
    remove: vi.fn(),
    readFile: vi.fn(),
    exportFile: vi.fn(),
  });
  const workspace = {
    ...createWorkspace('Consent fixture', 'testnet4'),
    demo: options.demo ?? false,
    ...(options.id && { id: options.id }),
    ...(options.consent && { publicChainAccess: options.consent }),
  };
  store.open(workspace, 'public test password');
  return { store, id: workspace.id };
}

/** The dialog plus the consent state of the active workspace, as the app wires them. */
function renderConsent(store: WorkspaceStore, mode: BuildMode = HOSTED) {
  const state: { current?: ChainConsentState } = {};
  function Harness() {
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const current = useChainConsent(snapshot.unlocked[0], mode);
    useEffect(() => {
      state.current = current;
    });
    return <ChainConsentDialog getSession={store.getUnlocked} mode={mode} />;
  }
  render(<Harness />);
  return state as { current: ChainConsentState };
}

it('asks with the approved text and stores the consent outside the undo history', async () => {
  const { store, id } = openStore();
  const consent = renderConsent(store);
  expect(consent.current).toMatchObject({ offered: true, connected: false });

  let answer!: Promise<boolean>;
  act(() => {
    answer = consent.current.request();
  });
  const dialog = screen.getByRole('dialog', { name: TEXT.title });
  expect(screen.getByTestId('chain-consent-text').textContent).toBe(TEXT.body);
  fireEvent.click(screen.getByRole('button', { name: TEXT.accept }));
  await expect(answer).resolves.toBe(true);
  expect(dialog.isConnected).toBe(false);

  const session = store.getUnlocked(id)!;
  expect(session.data.publicChainAccess).toMatchObject({
    provider: 'blockstream',
    textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
  });
  expect(session.history).toHaveLength(0);
  // Saved with the encrypted workspace by the next autosave.
  expect(session.revision).not.toBe(session.savedRevision);
  expect(consent.current).toMatchObject({ connected: true, providerName: 'Blockstream' });
  // A further request needs no second question.
  await expect(consent.current.request()).resolves.toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('stays offline and stores nothing when the visitor declines or closes the dialog', async () => {
  const { store, id } = openStore();
  const consent = renderConsent(store);
  for (const close of [TEXT.decline, 'Close dialog']) {
    let answer!: Promise<boolean>;
    act(() => {
      answer = consent.current.request();
    });
    fireEvent.click(screen.getByRole('button', { name: close }));
    await expect(answer).resolves.toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  }
  const session = store.getUnlocked(id)!;
  expect(session.data.publicChainAccess).toBeUndefined();
  expect(session.revision).toBe(0);
  expect(consent.current).toMatchObject({ offered: true, connected: false });
});

it('disconnects without an undo step and aborts running public requests', () => {
  const { store, id } = openStore();
  const consent = renderConsent(store);
  act(() => consent.current.connect());
  const signal = consent.current.signal()!;
  // Connect opens the request gate at once, bound to this workspace's disconnect signal.
  expect(publicChainRoute()).toMatchObject({ workspaceId: id, provider: 'blockstream', signal });
  act(() => store.getUnlocked(id)!.edit((data) => ({ ...data, name: 'Edited while online' })));
  act(() => consent.current.disconnect());

  expect(signal.aborted).toBe(true);
  expect(publicChainRoute()).toBeUndefined();
  expect(consent.current.signal()!.aborted).toBe(false);
  expect(consent.current.connected).toBe(false);
  act(() => store.getUnlocked(id)!.undo());
  expect(store.getUnlocked(id)!.data.name).toBe('Consent fixture');
  expect(store.getUnlocked(id)!.data.publicChainAccess).toBeUndefined();
  expect(consent.current.connected).toBe(false);
});

it('never asks in the demo or in a self-hosted build', async () => {
  for (const [options, mode] of [
    [{ demo: true }, HOSTED],
    // The hosted demo is identified by its id; its demo flag is false.
    [{ id: DEMO_WORKSPACE_ID }, HOSTED],
    [{}, SELF_HOSTED],
  ] as const) {
    const { store, id } = openStore(options);
    const consent = renderConsent(store, mode);
    expect(consent.current.offered).toBe(false);
    await expect(consent.current.request()).resolves.toBe(false);
    act(() => consent.current.connect());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.getUnlocked(id)!.data.publicChainAccess).toBeUndefined();
    cleanup();
  }
});

it('declines a question for a demo workspace without showing the dialog', async () => {
  const { store, id } = openStore({ demo: true });
  renderConsent(store);
  let answer!: Promise<boolean>;
  act(() => {
    answer = chainConsentPrompts.ask(id);
  });
  await expect(answer).resolves.toBe(false);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('asks again for a consent given to another text version', () => {
  const { store } = openStore({
    consent: {
      provider: 'blockstream',
      acceptedAt: '2026-01-01T00:00:00Z',
      textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION + 1,
    },
  });
  const consent = renderConsent(store);
  expect(consent.current).toMatchObject({ offered: true, connected: false });
  act(() => void consent.current.request());
  expect(screen.getByRole('dialog', { name: TEXT.title })).toBeTruthy();
});

it('gives requests a consent only in a build that reaches public servers', () => {
  const { store } = openStore({
    consent: {
      provider: 'blockstream',
      acceptedAt: '2026-12-11T10:00:00Z',
      textVersion: PUBLIC_CHAIN_CONSENT_TEXT_VERSION,
    },
  });
  const routed = renderConsent(store);
  expect(routed.current.connected).toBe(true);
  expect(routed.current.consent).toMatchObject({ provider: 'blockstream' });
  cleanup();
  // A hosted build without chain access neither shows nor uses the stored consent.
  const offline = renderConsent(store, { hosted: true, chainAccess: 'none' });
  expect(offline.current.offered).toBe(false);
  expect(offline.current.connected).toBe(false);
  expect(offline.current.consent).toBeUndefined();
});

it('shows the German consent text with the KYC and noKYC warning', () => {
  setLocale('de');
  const { store } = openStore();
  const consent = renderConsent(store);
  act(() => void consent.current.request());
  expect(
    screen.getByRole('dialog', { name: 'Mit einem öffentlichen Server verbinden?' }),
  ).toBeTruthy();
  const body = screen.getByTestId('chain-consent-text').textContent!;
  expect(body).toContain('Blockstream');
  expect(body).toContain('KYC- und noKYC-Wallets');
  expect(body).toContain('vertraulichen (verborgenen) Liquid-Beträge sieht Blockstream nicht');
  expect(body).toContain(
    'Liquid-Gebühren und nicht verborgene Beträge sind auf der Blockchain öffentlich.',
  );
  expect(screen.getByRole('button', { name: 'Mit Blockstream verbinden' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Offline bleiben' })).toBeTruthy();
});
