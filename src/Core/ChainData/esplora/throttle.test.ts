import { describe, expect, it } from 'vitest';
import { manualClock } from '../../../../tests/fixtures/esploraServer';
import {
  MAX_PROVIDER_COOLDOWN_MS,
  ProviderUnavailableError,
  parseRetryAfter,
  Throttle,
  type ThrottleState,
} from './throttle';

const rateLimited = (retryAfterMs?: number) =>
  Object.assign(new Error('429'), { status: 429, retryAfterMs });

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe('Retry-After', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');

  it('reads delta-seconds and HTTP dates and caps both', () => {
    expect(parseRetryAfter('5', now)).toBe(5000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Fri, 11 Dec 2026 12:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('Fri, 11 Dec 2026 11:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('999999999', now)).toBe(MAX_PROVIDER_COOLDOWN_MS);
  });

  it('ignores missing or malformed values', () => {
    for (const value of [null, undefined, '', '-1', '1.5', 'soon', 'x'.repeat(100)])
      expect(parseRetryAfter(value, now)).toBeUndefined();
  });
});

describe('Throttle', () => {
  it('keeps at most `concurrency` tasks in flight and spaces their starts', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ concurrency: 2, minSpacingMs: 100, clock });
    const gates = [deferred(), deferred(), deferred()];
    const starts: number[] = [];
    let active = 0;
    let peak = 0;
    const runs = gates.map((gate) =>
      throttle.run(async () => {
        starts.push(clock.now());
        peak = Math.max(peak, ++active);
        await gate.promise;
        active--;
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts).toHaveLength(2);
    gates.forEach((gate) => gate.resolve());
    await Promise.all(runs);
    expect(peak).toBe(2);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++)
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(100);
  });

  it('waits for Retry-After before retrying a 429', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, clock });
    const startedAt: number[] = [];
    let calls = 0;
    const result = await throttle.run(async () => {
      startedAt.push(clock.now());
      if (calls++ === 0) throw rateLimited(7_000);
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(startedAt[1] - startedAt[0]).toBeGreaterThanOrEqual(7_000);
    expect(throttle.state()).toEqual({ kind: 'ready' });
  });

  it('backs off exponentially without Retry-After', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, baseBackoffMs: 1_000, clock });
    const startedAt: number[] = [];
    let calls = 0;
    await throttle.run(async () => {
      startedAt.push(clock.now());
      if (calls++ < 2) throw rateLimited();
    });
    expect(startedAt[1] - startedAt[0]).toBe(1_000);
    expect(startedAt[2] - startedAt[1]).toBe(2_000);
  });

  it('becomes unavailable after the retries and fails fast until reset', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, maxRetries: 2, cooldownMs: 60_000, clock });
    const states: ThrottleState[] = [];
    throttle.subscribe((state) => states.push(state));
    let calls = 0;
    const failing = throttle.run(async () => {
      calls++;
      throw rateLimited(1_000);
    });
    await expect(failing).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(3);
    expect(throttle.state()).toEqual({ kind: 'unavailable', until: clock.now() + 60_000 });
    expect(states.at(-1)?.kind).toBe('unavailable');

    await expect(throttle.run(async () => calls++)).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    expect(calls).toBe(3);

    throttle.reset();
    expect(throttle.state()).toEqual({ kind: 'ready' });
    await expect(throttle.run(async () => 'again')).resolves.toBe('again');
  });

  it('does not wait out a Retry-After longer than its limit', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, maxBackoffMs: 30_000, clock });
    let calls = 0;
    await expect(
      throttle.run(async () => {
        calls++;
        throw rateLimited(600_000);
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(1);
    expect(throttle.state()).toEqual({ kind: 'unavailable', until: clock.now() + 600_000 });
  });

  it('is available again once the cooldown passed', async () => {
    const clock = manualClock();
    const throttle = new Throttle({ minSpacingMs: 0, maxRetries: 0, cooldownMs: 10_000, clock });
    await expect(throttle.run(async () => Promise.reject(rateLimited()))).rejects.toBeDefined();
    expect(throttle.state().kind).toBe('unavailable');
    clock.advance(10_000);
    expect(throttle.state()).toEqual({ kind: 'ready' });
    await expect(throttle.run(async () => 1)).resolves.toBe(1);
  });

  it('passes other errors through without retrying', async () => {
    const throttle = new Throttle({ minSpacingMs: 0, clock: manualClock() });
    let calls = 0;
    await expect(
      throttle.run(async () => {
        calls++;
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(calls).toBe(1);
    expect(throttle.state()).toEqual({ kind: 'ready' });
  });

  it('releases a queued slot when the caller aborts', async () => {
    const throttle = new Throttle({ concurrency: 1, minSpacingMs: 0, clock: manualClock() });
    const gate = deferred();
    const first = throttle.run(() => gate.promise);
    const controller = new AbortController();
    const queued = throttle.run(async () => 'never', controller.signal);
    controller.abort(new Error('stop'));
    await expect(queued).rejects.toThrow('stop');
    gate.resolve();
    await first;
    await expect(throttle.run(async () => 'next')).resolves.toBe('next');
  });
});
