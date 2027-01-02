import { describe, expect, it, vi } from 'vitest';
import { createCheckIn } from './check-in.ts';

const answering = (...statuses: number[]) =>
  vi.fn(async (_url: unknown, _init?: RequestInit) => {
    const status = statuses.shift();
    if (status === undefined) throw new TypeError('fetch failed');
    return new Response('OK', { status });
  });

describe('createCheckIn', () => {
  it('says how a job ended, and nothing else', async () => {
    const fetch = answering(200, 200);
    const checkIn = createCheckIn({ key: 'a-key', fetch });

    expect(await checkIn('engram-backfill', true)).toBe(true);
    expect(await checkIn('engram-backfill', false)).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://hc-ping.com/a-key/engram-backfill',
      'https://hc-ping.com/a-key/engram-backfill/fail',
    ]);
    expect(fetch.mock.calls[1]?.[1]?.body).toBeUndefined();
  });

  it('tries three times, and then says that it could not', async () => {
    expect(
      await createCheckIn({ key: 'k', fetch: answering(500, 200), pauseMs: 1 })('s', true),
    ).toBe(true);
    const gone = answering();
    expect(await createCheckIn({ key: 'k', fetch: gone, pauseMs: 1 })('s', true)).toBe(false);
    expect(gone).toHaveBeenCalledTimes(3);
  });

  it('does not hold up a server that stops', async () => {
    const stop = new AbortController();
    const checking = createCheckIn({ key: 'k', fetch: answering(), pauseMs: 60_000 })(
      's',
      true,
      stop.signal,
    );
    stop.abort();
    expect(await checking).toBe(false);
  });
});
