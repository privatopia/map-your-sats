/**
 * Request pacing for one public provider origin. Every request to that origin runs through one
 * throttle: a few at a time, a minimum spacing between starts, and on HTTP 429 a pause that
 * honours `Retry-After` (or grows exponentially without one). When the provider keeps refusing,
 * the throttle enters a clear "unavailable" state and fails fast until the cooldown ends or
 * `reset()` is called; nothing is retried behind the user's back.
 */

export interface ThrottleClock {
  now(): number;
  /** Resolves after `ms`, rejects with `signal.reason` once the signal aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const systemClock: ThrottleClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const done = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, ms));
      const cancel = () => {
        clearTimeout(timer);
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', cancel, { once: true });
    }),
};

export interface ThrottleOptions {
  /** Requests in flight at once. */
  concurrency: number;
  /** Minimum milliseconds between two request starts. */
  minSpacingMs: number;
  /** Retries of one request after a 429 before the provider counts as unavailable. */
  maxRetries: number;
  /** First backoff without `Retry-After`; doubles per consecutive 429. */
  baseBackoffMs: number;
  /** Longest wait the throttle accepts for one retry; a longer `Retry-After` ends retrying. */
  maxBackoffMs: number;
  /** How long the provider stays unavailable when no usable `Retry-After` was given. */
  cooldownMs: number;
  clock: ThrottleClock;
}

export const DEFAULT_THROTTLE_OPTIONS: Readonly<Omit<ThrottleOptions, 'clock'>> = Object.freeze({
  concurrency: 3,
  minSpacingMs: 100,
  maxRetries: 2,
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  cooldownMs: 5 * 60_000,
});

/** Hard ceiling for any server-supplied wait, so a hostile header cannot lock the app for days. */
export const MAX_PROVIDER_COOLDOWN_MS = 60 * 60_000;

export type ThrottleState =
  | { kind: 'ready' }
  | { kind: 'backing-off'; until: number }
  | { kind: 'unavailable'; until: number };

/** What a task throws to report HTTP 429; the client's error type satisfies it. */
export interface RateLimitSignal {
  readonly status?: number;
  readonly retryAfterMs?: number;
}

function isRateLimited(error: unknown): error is RateLimitSignal {
  return typeof error === 'object' && error !== null && (error as RateLimitSignal).status === 429;
}

/** Thrown when a request is refused because the provider is in the unavailable state. */
export class ProviderUnavailableError extends Error {
  readonly status = 429;
  constructor(readonly until: number) {
    super('The public server asked to slow down. Try again later.');
    this.name = 'ProviderUnavailableError';
  }
}

/**
 * Parse `Retry-After` (delta-seconds or HTTP-date) into milliseconds from `now`. Returns
 * undefined for a missing or malformed value; never negative, never above the hard ceiling.
 */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  if (value === null || value === undefined) return undefined;
  const text = value.trim();
  if (/^\d{1,10}$/.test(text)) return Math.min(Number(text) * 1000, MAX_PROVIDER_COOLDOWN_MS);
  if (
    text.length > 64 ||
    !/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)
  )
    return undefined;
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return undefined;
  return Math.min(Math.max(0, at - now), MAX_PROVIDER_COOLDOWN_MS);
}

export class Throttle {
  readonly options: ThrottleOptions;
  private active = 0;
  private lastStart = -Infinity;
  private pausedUntil = 0;
  private unavailableUntil = 0;
  private consecutive429 = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly listeners = new Set<(state: ThrottleState) => void>();

  constructor(options: Partial<ThrottleOptions> = {}) {
    this.options = { ...DEFAULT_THROTTLE_OPTIONS, clock: systemClock, ...options };
    if (!Number.isInteger(this.options.concurrency) || this.options.concurrency < 1)
      throw new Error('Throttle concurrency must be a positive integer.');
  }

  state(): ThrottleState {
    const now = this.options.clock.now();
    if (this.unavailableUntil > now) return { kind: 'unavailable', until: this.unavailableUntil };
    if (this.pausedUntil > now) return { kind: 'backing-off', until: this.pausedUntil };
    return { kind: 'ready' };
  }

  /** Called on every state change; returns an unsubscribe function. */
  subscribe(listener: (state: ThrottleState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Leave the unavailable or backing-off state, for example after the user reconnects. */
  reset(): void {
    this.pausedUntil = 0;
    this.unavailableUntil = 0;
    this.consecutive429 = 0;
    this.emit();
  }

  /**
   * Run `task` under the pacing rules. A task that throws a 429 signal is retried after the
   * backoff, at most `maxRetries` times; then the provider becomes unavailable and the last
   * error is rethrown. Other errors pass through unchanged.
   */
  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      this.failIfUnavailable();
      await this.acquire(signal);
      let result: T;
      try {
        this.failIfUnavailable();
        result = await task();
      } catch (error) {
        this.release();
        if (!isRateLimited(error) || error instanceof ProviderUnavailableError) throw error;
        const wait = this.on429(error.retryAfterMs);
        if (signal?.aborted) throw signal.reason;
        if (wait === undefined || attempt >= this.options.maxRetries) {
          this.markUnavailable(error.retryAfterMs);
          throw error;
        }
        continue;
      }
      this.release();
      if (this.consecutive429 !== 0) {
        this.consecutive429 = 0;
        this.emit();
      }
      return result;
    }
  }

  private failIfUnavailable() {
    const now = this.options.clock.now();
    if (this.unavailableUntil > now) throw new ProviderUnavailableError(this.unavailableUntil);
  }

  /** Records a 429 and returns the pause before a retry, or undefined if it is too long. */
  private on429(retryAfterMs: number | undefined): number | undefined {
    this.consecutive429++;
    const { baseBackoffMs, maxBackoffMs, clock } = this.options;
    const wait =
      retryAfterMs ?? Math.min(baseBackoffMs * 2 ** (this.consecutive429 - 1), maxBackoffMs);
    if (wait > maxBackoffMs) return undefined;
    this.pausedUntil = Math.max(this.pausedUntil, clock.now() + wait);
    this.emit();
    return wait;
  }

  private markUnavailable(retryAfterMs: number | undefined) {
    const { clock, cooldownMs } = this.options;
    const wait = Math.min(Math.max(retryAfterMs ?? 0, cooldownMs), MAX_PROVIDER_COOLDOWN_MS);
    this.unavailableUntil = clock.now() + wait;
    this.pausedUntil = 0;
    this.emit();
  }

  private async acquire(signal?: AbortSignal) {
    signal?.throwIfAborted();
    while (this.active >= this.options.concurrency) {
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          signal?.removeEventListener('abort', cancel);
          resolve();
        };
        const cancel = () => {
          const index = this.waiters.indexOf(wake);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(signal!.reason);
        };
        this.waiters.push(wake);
        signal?.addEventListener('abort', cancel, { once: true });
      });
    }
    this.active++;
    try {
      // Spacing and backoff are re-checked after each sleep: another 429 may extend the pause.
      for (;;) {
        const { clock, minSpacingMs } = this.options;
        const now = clock.now();
        const startAt = Math.max(this.lastStart + minSpacingMs, this.pausedUntil);
        if (startAt <= now) {
          this.lastStart = now;
          return;
        }
        await clock.sleep(startAt - now, signal);
      }
    } catch (error) {
      this.release();
      throw error;
    }
  }

  private release() {
    this.active--;
    this.waiters.shift()?.();
  }

  private emit() {
    const state = this.state();
    for (const listener of this.listeners) listener(state);
  }
}

const throttles = new Map<string, Throttle>();

/** The shared throttle for one provider origin; all networks of a provider share it. */
export function throttleForOrigin(origin: string): Throttle {
  let throttle = throttles.get(origin);
  if (!throttle) {
    throttle = new Throttle();
    throttles.set(origin, throttle);
  }
  return throttle;
}

/** Reset every provider throttle, for example when the visitor disconnects. */
export function resetAllThrottles(): void {
  for (const throttle of throttles.values()) throttle.reset();
}
