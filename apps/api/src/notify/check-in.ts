import { setTimeout as sleep } from 'node:timers/promises';

const TRIES = 3;
const TIMEOUT_MS = 10_000;

/**
 * Tells healthchecks.io how a job ended, under the slug of its check. False
 * when it could not. The check then goes quiet, and that is what alerts.
 */
export type CheckIn = (slug: string, ok: boolean, stop?: AbortSignal) => Promise<boolean>;

/**
 * Sends nothing but the outcome: what a job has to say names titles, which stay
 * here. The key is in the address, so no error is passed on that could hold it.
 */
export function createCheckIn(options: {
  key: string;
  fetch?: typeof globalThis.fetch;
  pauseMs?: number;
}): CheckIn {
  const { key, fetch = globalThis.fetch, pauseMs = 2_000 } = options;
  return async (slug, ok, stop) => {
    const url = `https://hc-ping.com/${key}/${slug}${ok ? '' : '/fail'}`;
    for (let left = TRIES; left > 0 && !stop?.aborted; left -= 1) {
      try {
        const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(stop ? [stop] : [])]);
        const response = await fetch(url, { method: 'POST', signal });
        await response.body?.cancel();
        if (response.ok) return true;
      } catch {
        // The next try, or the silence, makes up for it.
      }
      if (left > 1) await sleep(pauseMs, undefined, stop ? { signal: stop } : {}).catch(() => {});
    }
    return false;
  };
}
