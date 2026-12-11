import type { FetchLike } from '../../src/Core/ChainData/esplora/client';
import { Throttle, type ThrottleClock } from '../../src/Core/ChainData/esplora/throttle';

/**
 * A synthetic Esplora server for client and adapter tests: answers fixed paths under one base
 * URL, records every request, and never touches the network. Plus a manual clock. Test-only.
 */

export type FakeReply =
  | string
  | unknown[]
  | Record<string, unknown>
  | { status: number; body?: string; headers?: Record<string, string> }
  | Response;

export type FakeRoutes = Record<string, FakeReply | ((url: string) => FakeReply)>;

const isStatusReply = (
  value: unknown,
): value is { status: number; body?: string; headers?: Record<string, string> } =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { status?: unknown }).status === 'number' &&
  Object.keys(value).every((key) => ['status', 'body', 'headers'].includes(key));

export function fakeServer(base: string, routes: FakeRoutes) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (!url.startsWith(base)) throw new TypeError('Unexpected origin.');
    const path = url.slice(base.length);
    const route = routes[path];
    if (route === undefined) return new Response('not found', { status: 404 });
    const reply = typeof route === 'function' ? route(url) : route;
    if (reply instanceof Response) return reply;
    if (isStatusReply(reply))
      return new Response(reply.body ?? '', { status: reply.status, headers: reply.headers });
    if (typeof reply === 'string') return new Response(reply, { status: 200 });
    return new Response(JSON.stringify(reply), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls, paths: () => calls.map((call) => call.url.slice(base.length)) };
}

export function manualClock(start = 1_000_000): ThrottleClock & { advance(ms: number): void } {
  let now = start;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
    },
    // Time moves when the sleep ends, after already queued work ran, like a real timer.
    sleep: async (ms, signal) => {
      signal?.throwIfAborted();
      const until = now + Math.max(0, ms);
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      now = Math.max(now, until);
    },
  };
}

/** A throttle that never waits in real time. */
export function instantThrottle() {
  return new Throttle({ minSpacingMs: 0, clock: manualClock() });
}
