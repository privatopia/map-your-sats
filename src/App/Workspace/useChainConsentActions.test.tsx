// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChainConsentActions, type ConsentedChainAction } from './useChainConsentActions';

afterEach(cleanup);

type Props = {
  offered: boolean;
  connected: boolean;
  answer: boolean;
  workspaceId?: string;
  canLoadChainData: boolean;
  liquidReady: boolean;
  connectionFailed: boolean;
  signal?: AbortSignal;
};

function setup(initial: Partial<Props> = {}) {
  const run = vi.fn<(action: ConsentedChainAction) => void>();
  const asked = vi.fn();
  const base: Props = {
    offered: true,
    connected: false,
    answer: true,
    workspaceId: 'w1',
    canLoadChainData: false,
    liquidReady: false,
    connectionFailed: false,
    ...initial,
  };
  const hook = renderHook(
    (props: Props) =>
      useChainConsentActions({
        consent: {
          offered: props.offered,
          connected: props.connected,
          request: async () => {
            asked();
            return props.answer;
          },
          signal: () => props.signal,
        },
        workspaceId: props.workspaceId,
        canLoadChainData: props.canLoadChainData,
        liquidReady: props.liquidReady,
        connectionFailed: props.connectionFailed,
        run,
      }),
    { initialProps: base },
  );
  return { ...hook, run, asked, base };
}

describe('chain actions on a hosted workspace that is not connected', () => {
  it('asks, then runs the action once the public server answered', async () => {
    const { result, rerender, run, asked, base } = setup();
    expect(result.current.needed).toBe(true);
    let accepted = false;
    await act(async () => {
      accepted = await result.current.request({ kind: 'wallet-refresh', walletId: 'a' });
    });
    expect(accepted).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    rerender({ ...base, connected: true });
    expect(run).not.toHaveBeenCalled();
    rerender({ ...base, connected: true, canLoadChainData: true });
    expect(run).toHaveBeenCalledExactlyOnceWith({ kind: 'wallet-refresh', walletId: 'a' });
    rerender({ ...base, connected: true, canLoadChainData: false });
    rerender({ ...base, connected: true, canLoadChainData: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('waits for Liquid scans to be possible before a Liquid refresh', async () => {
    const { result, rerender, run, base } = setup();
    await act(async () => {
      await result.current.request({ kind: 'liquid-refresh', walletId: 'l' });
    });
    rerender({ ...base, connected: true, canLoadChainData: true });
    expect(run).not.toHaveBeenCalled();
    rerender({ ...base, connected: true, canLoadChainData: true, liquidReady: true });
    expect(run).toHaveBeenCalledExactlyOnceWith({ kind: 'liquid-refresh', walletId: 'l' });
  });

  it('runs nothing after Stay offline', async () => {
    const { result, rerender, run, base } = setup({ answer: false });
    let accepted = true;
    await act(async () => {
      accepted = await result.current.request({ kind: 'lookup', text: 'x' });
    });
    expect(accepted).toBe(false);
    rerender({ ...base, answer: false, canLoadChainData: true, liquidReady: true });
    expect(run).not.toHaveBeenCalled();
  });

  it('drops a waiting action on a failed connection, Disconnect or another workspace', async () => {
    for (const change of [
      { connectionFailed: true },
      { workspaceId: 'w2' },
      { signal: AbortSignal.abort() },
    ] satisfies Partial<Props>[]) {
      const disconnect = new AbortController();
      const { result, rerender, run, base } = setup({ signal: disconnect.signal });
      await act(async () => {
        await result.current.request({ kind: 'lookup', text: 'x' });
      });
      if ('signal' in change) disconnect.abort();
      rerender({ ...base, connected: true, ...change });
      rerender({ ...base, connected: true, canLoadChainData: true });
      expect(run).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('never asks in the demo, in the self-hosted build or once connected', async () => {
    for (const initial of [{ offered: false }, { connected: true }]) {
      const { result, asked } = setup(initial);
      expect(result.current.needed).toBe(false);
      let accepted = true;
      await act(async () => {
        accepted = await result.current.request({ kind: 'lookup', text: 'x' });
      });
      expect(accepted).toBe(false);
      expect(asked).not.toHaveBeenCalled();
      cleanup();
    }
  });
});
