import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionDb } from '../auth/session.fixture.js';
import type { NotifyMessage, PostOutcome } from '../notify/client.js';
import type { TautulliStatus } from './outage.js';
import {
  checkPlays,
  createPlaySignals,
  type PlaySignals,
  readTautulliStatus,
  startOutageWatch,
} from './outage-watch.js';

const NOW = new Date('2026-12-28T12:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe('readTautulliStatus', () => {
  const answering = (body: unknown, init?: ResponseInit) =>
    readTautulliStatus('https://tautulli.test/server_status', async () =>
      Response.json(body, init),
    );

  it('reads whether Tautulli has Plex', async () => {
    expect(await answering({ result: 'success', connected: true })).toBe('connected');
    expect(await answering({ result: 'success', connected: false })).toBe('plex-lost');
    // Null until it has reached Plex for the first time.
    expect(await answering({ result: 'success', connected: null })).toBe('plex-lost');
  });

  it('reads anything else as Tautulli being down', async () => {
    expect(await answering({ connected: true }, { status: 502 })).toBe('tautulli-down');
    expect(await answering({ error: 'nope' })).toBe('tautulli-down');
    expect(await readTautulliStatus('https://t.test', async () => new Response('<html>'))).toBe(
      'tautulli-down',
    );
    const gone = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await readTautulliStatus('https://t.test', gone)).toBe('tautulli-down');
  });
});

const TAKEN: PostOutcome = { outcome: 'taken', duplicate: false };
const HELD: PostOutcome = { outcome: 'unavailable', status: null };

/** One check against a database that answers with these rows, in the order it asks. */
const check = async (options: {
  status?: TautulliStatus;
  /** Runs while Tautulli is being asked. */
  meanwhile?: () => void;
  failures?: { count: number; since: Date } | null;
  checkedAt?: Date;
  ongoing?: unknown[];
  /** What the notices then read: the ongoing outage, and the last that ended. */
  notices?: [unknown[], unknown[]?];
  signals?: PlaySignals;
  outcome?: PostOutcome;
}) => {
  const stub = sessionDb();
  stub.selects = [
    [{ id: 1, checkedAt: options.checkedAt ?? ago(5) }],
    options.ongoing ?? [],
    ...(options.notices ?? [[], []]).map((rows) => rows ?? []),
  ];
  const posted: NotifyMessage[] = [];
  const signals = options.signals ?? createPlaySignals();
  const failures = await checkPlays(
    {
      db: stub.db,
      notify: {
        post: async (message) => {
          posted.push(message);
          return options.outcome ?? TAKEN;
        },
      },
      signals,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      status: async () => {
        options.meanwhile?.();
        return options.status ?? 'connected';
      },
    },
    options.failures ?? null,
    NOW,
  );
  return { stub, posted, signals, failures };
};

const outage = (over: Record<string, unknown> = {}) => ({
  id: 'outage-1',
  reason: 'plex-lost',
  startedAt: ago(600),
  endedAt: null,
  walkedAt: null,
  noticeKey: null,
  ...over,
});

describe('checkPlays', () => {
  it('writes down that it checked, and says nothing when all is well', async () => {
    const { stub, posted } = await check({});
    expect(stub.inserted).toEqual([
      { values: { id: 1, checkedAt: NOW }, onConflict: 'update', set: { checkedAt: NOW } },
    ]);
    expect(stub.updated).toEqual([]);
    expect(posted).toEqual([]);
  });

  it('records an outage on the third failed check, and says so', async () => {
    const open = outage({ startedAt: ago(10) });
    const { stub, posted, failures } = await check({
      status: 'plex-lost',
      failures: { count: 2, since: ago(10) },
      notices: [[open]],
    });
    expect(failures).toEqual({ count: 3, since: ago(10) });
    expect(stub.inserted[1]?.values).toEqual([
      { reason: 'plex-lost', startedAt: ago(10), endedAt: null },
    ]);
    expect(posted.map((m) => m.title)).toEqual(['Tautulli has lost Plex']);
    expect(stub.updated).toEqual([
      { set: { noticeKey: posted[0]?.key }, where: expect.anything() },
    ]);
  });

  it('ends it when Tautulli has Plex again, and asks for a walk', async () => {
    const { stub, posted } = await check({
      ongoing: [outage()],
      notices: [[], [outage({ endedAt: NOW })]],
    });
    expect(stub.updated[0]?.set).toEqual({ endedAt: NOW });
    expect(posted.map((m) => m.title)).toEqual(['Run a walk: plays may be missing']);
  });

  // A restart in the middle forgets the count, and the outage is on record.
  it('goes on with an outage that a restart found on record', async () => {
    const { stub } = await check({
      status: 'plex-lost',
      checkedAt: ago(60),
      ongoing: [outage()],
    });
    expect(stub.inserted).toHaveLength(1);
    expect(stub.updated).toEqual([]);
  });

  it('does not repeat what the hub has taken, and tries again what it has not', async () => {
    const ended = outage({ endedAt: ago(30) });
    const held = await check({ notices: [[], [ended]], outcome: HELD });
    expect(held.posted).toHaveLength(1);
    expect(held.stub.updated).toEqual([]);

    const known = { ...ended, noticeKey: held.posted[0]?.key };
    expect((await check({ notices: [[], [known]] })).posted).toEqual([]);
  });

  // Weeks can pass before the second is over, and a walk covers the first now.
  it('keeps asking for the walk of an earlier outage while another lasts', async () => {
    const { posted } = await check({
      status: 'plex-lost',
      ongoing: [outage()],
      notices: [[outage()], [outage({ id: 'outage-0', endedAt: ago(900) })]],
    });
    expect(posted.map((m) => m.title)).toEqual([
      'Tautulli has lost Plex',
      'Run a walk: plays may be missing',
    ]);
  });

  it('leaves a stop that is lost during the check to the next one', async () => {
    const signals = createPlaySignals();
    const late = new Date(NOW.getTime() + 3000);
    const { stub } = await check({
      signals,
      meanwhile: () => {
        signals.lostStopAt = late;
      },
    });
    expect(stub.inserted).toHaveLength(1);
    expect(signals.lostStopAt).toBe(late);
  });

  it('takes over what the webhooks noticed, and says a refused token until the hub has it', async () => {
    const signals = { lostStopAt: ago(1), tokenRefusedAt: ago(1) };
    const held = await check({ signals, outcome: HELD });
    expect(held.stub.inserted[1]?.values).toEqual([
      { reason: 'stop-lost', startedAt: ago(1), endedAt: NOW },
    ]);
    expect(signals).toEqual({ lostStopAt: null, tokenRefusedAt: ago(1) });

    const taken = await check({ signals });
    expect(taken.posted.map((m) => m.key)).toEqual(['tautulli-token@2026-12-28']);
    expect(signals.tokenRefusedAt).toBeNull();
  });
});

describe('startOutageWatch', () => {
  afterEach(() => vi.useRealTimers());

  it('checks at once, counts on from one check to the next, and stops', async () => {
    vi.useFakeTimers();
    const stub = sessionDb();
    const selects = () => {
      stub.selects = [[{ id: 1, checkedAt: new Date() }], [], [], []];
    };
    selects();
    const status = vi.fn(async (): Promise<TautulliStatus> => 'plex-lost');
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const stop = startOutageWatch(
      { db: stub.db, notify: null, signals: createPlaySignals(), log, status },
      1000,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 2; i++) {
      selects();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'plex-lost' }),
      'plays may be missing',
    );

    await stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(status).toHaveBeenCalledTimes(3);
  });
});
