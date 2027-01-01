import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { githubStub, testConfig } from '../app.fixture.ts';
import { buildApp } from '../app.ts';
import { SESSION_COOKIE } from '../auth/cookies.ts';
import { OWNER_GITHUB_USER_ID } from '../auth/session.fixture.ts';
import { createSession } from '../auth/store.ts';
import { storeLibrary } from '../ingest/library-store.ts';
import { titleDetail } from '../titles/detail.ts';
import { history } from '../titles/history.ts';
import { nextUp } from '../titles/next-up.ts';
import { type TmdbClient, TmdbError } from '../tmdb/client.ts';
import { createDatabase } from './client.ts';
import { episodeGaps, episodes, jobs, titles, watchEvents, watchState } from './schema.ts';

// The only tests on a real Postgres. Every other suite stubs the database, so
// what the driver makes of a value shows here or nowhere.
const url = process.env.DATABASE_URL ?? '';
const { db, pool } = createDatabase(url);
afterAll(() => pool.end());

/** A show with one watched episode, and one that airs on `airDate`. */
async function show(key: string, airDate: string) {
  const [title] = await db.insert(titles).values({ key, kind: 'show', name: key }).returning();
  if (!title) throw new Error('no title came back');
  const rows = await db
    .insert(episodes)
    .values([
      { titleId: title.id, season: 1, number: 1 },
      { titleId: title.id, season: 1, number: 2, airDate },
    ])
    .returning();
  await db.insert(watchEvents).values({
    source: 'manual',
    sourceEventId: key,
    titleId: title.id,
    episodeId: rows.find((row) => row.number === 1)?.id ?? null,
    watchedPrecision: 'unknown',
    completed: true,
    raw: {},
  });
  return title.id;
}

describe('a value in the database', () => {
  it('comes back as it was written, whatever the kind of its column', async () => {
    const title = {
      id: '7b0c3a52-6d0f-4a7e-9f0e-2f4f5c0a1b11',
      key: 'show:tvdb:1',
      kind: 'show' as const,
      name: 'Épisode "x" 日本',
      year: 2019,
      lastAirDate: '2026-03-29',
      nextAirDate: '2026-12-30',
      cast: ['Één', 'Two, "three"'],
      metadataFetchedAt: new Date('2026-12-27T23:30:00.123Z'),
    };
    await db.insert(titles).values(title);
    const [stored] = await db.select().from(titles).where(eq(titles.id, title.id));
    expect(stored).toMatchObject(title);
    expect(stored?.createdAt).toBeInstanceOf(Date);
    expect(stored?.overview).toBeNull();

    const episode = {
      id: '0d9b8f0e-52f3-4b0b-8a55-0f6a2f1f4c22',
      titleId: title.id,
      season: 1,
      number: 1,
      airDate: '2026-03-29',
    };
    await db.insert(episodes).values(episode);
    const event = {
      source: 'tautulli',
      sourceEventId: 'one',
      titleId: title.id,
      episodeId: episode.id,
      watchedAt: new Date('2026-12-27T23:30:00Z'),
      watchedPrecision: 'exact' as const,
      percentComplete: 97.5,
      completed: true,
      raw: { list: [1, 'two', null], nested: { on: false } },
    };
    await db.insert(watchEvents).values(event);
    const [play] = await db.select().from(watchEvents).where(eq(watchEvents.titleId, title.id));
    expect(play).toMatchObject(event);

    await db.insert(episodeGaps).values({ episodeId: episode.id, reason: 'skipped' });
    const [state] = await db.select().from(watchState).where(eq(watchState.titleId, title.id));
    expect(state).toEqual({
      titleId: title.id,
      episodeId: episode.id,
      firstWatchedAt: event.watchedAt,
      lastWatchedAt: event.watchedAt,
      firstWatchedPrecision: 'exact',
      lastWatchedPrecision: 'exact',
      playCount: 1,
      seen: true,
    });

    // The same row through raw SQL, where drizzle maps nothing.
    const detail = await titleDetail(db, title.id);
    expect(detail).toMatchObject({
      title: { nextAirDate: '2026-12-30', lastWatchedAt: '2026-12-27T23:30:00+00:00' },
      cast: title.cast,
      airing: { lastAirDate: '2026-03-29', fetchedAt: '2026-12-27T23:30:00.123+00:00' },
      figures: { plays: 1, firstWatchedAt: '2026-12-27T23:30:00+00:00' },
      recentActivity: [{ watchedAt: '2026-12-27T23:30:00+00:00', precision: 'exact' }],
      seasons: [{ season: 1, episodes: [{ airDate: '2026-03-29', gap: { reason: 'skipped' } }] }],
    });
  });
});

describe('two finished stops of one viewing', () => {
  /** Stops of one episode or film from Tautulli, as minutes after nine in the evening. */
  async function stops(
    key: string,
    runtime: { episode?: number; title?: number },
    minutes: number[],
    { kind = 'show', source = 'tautulli' }: { kind?: 'show' | 'movie'; source?: string } = {},
  ) {
    const [title] = await db
      .insert(titles)
      .values({ key, kind, name: key, runtimeMin: runtime.title ?? null })
      .returning();
    if (!title) throw new Error('no title came back');
    const [episode] =
      kind === 'movie'
        ? []
        : await db
            .insert(episodes)
            .values({
              titleId: title.id,
              season: 1,
              number: 3,
              runtimeMin: runtime.episode ?? null,
            })
            .returning();
    const evening = Date.parse('2026-10-22T21:00:00Z');
    await db.insert(watchEvents).values(
      minutes.map((minute, index) => ({
        source,
        sourceEventId: `${key}:${index}`,
        titleId: title.id,
        episodeId: episode?.id ?? null,
        watchedAt: new Date(evening + minute * 60_000),
        watchedPrecision: 'exact' as const,
        completed: true,
        raw: {},
      })),
    );
    return title.id;
  }

  /** What each reader makes of a title: its play count, its feed and the calendar's rows. */
  async function read(titleId: string) {
    const detail = await titleDetail(db, titleId);
    const { plays } = await history(db);
    return {
      plays: detail?.figures.plays,
      feed: detail?.recentActivity.map((moment) => moment.rewatch),
      calendar: plays.filter((play) => play.titleId === titleId).length,
    };
  }
  const once = { plays: 1, feed: [false], calendar: 1 };
  const twice = { plays: 2, feed: [true, false], calendar: 2 };

  it('count as one, and keep both rows', async () => {
    const month = 30 * 24 * 60;
    const titleId = await stops('stops:seconds', { episode: 46 }, [-month, 15.65, 15.77]);

    expect(await read(titleId)).toEqual(twice);
    const rows = await db.select().from(watchEvents).where(eq(watchEvents.titleId, titleId));
    expect(rows).toHaveLength(3);
  });

  it('are one viewing up to half the runtime apart, and two from there', async () => {
    expect(await read(await stops('stops:21', { episode: 44 }, [0, 21]))).toEqual(once);
    expect(await read(await stops('stops:22', { episode: 44 }, [0, 22]))).toEqual(twice);
    expect(await read(await stops('stops:59', { title: 120 }, [0, 59], { kind: 'movie' }))).toEqual(
      once,
    );
    expect(await read(await stops('stops:60', { title: 120 }, [0, 60], { kind: 'movie' }))).toEqual(
      twice,
    );
  });

  it('are last watched when the feed and the calendar have them', async () => {
    const titleId = await stops('stops:midnight', { episode: 44 }, [175, 185]);

    const detail = await titleDetail(db, titleId);
    expect(detail?.figures.lastWatchedAt).toBe('2026-10-22T23:55:00+00:00');
    expect(detail?.recentActivity[0]?.watchedAt).toBe('2026-10-22T23:55:00+00:00');
    const { plays } = await history(db);
    expect(plays.filter((play) => play.titleId === titleId).map((play) => play.watchedAt)).toEqual([
      '2026-10-22T23:55:00+00:00',
    ]);
  });

  // Plex writes one row for one viewing, so two of them are two.
  it('are two viewings when Plex says so', async () => {
    const rows = await stops('stops:plex', { episode: 44 }, [0, 1], { source: 'plex-history' });
    expect(await read(rows)).toEqual(twice);
  });

  it('go by the runtime of the show, then by ten minutes, where an episode has none', async () => {
    // TMDB writes 0 for a runtime it does not know.
    const show = { episode: 0, title: 44 };
    expect(await read(await stops('stops:show-21', show, [0, 21]))).toEqual(once);
    expect(await read(await stops('stops:show-22', show, [0, 22]))).toEqual(twice);
    expect(await read(await stops('stops:9', {}, [0, 9]))).toEqual(once);
    expect(await read(await stops('stops:10', {}, [0, 10]))).toEqual(twice);
  });
});

describe('undoing a mark', () => {
  it('takes back what that mark wrote and leaves an older one of the same season', async () => {
    const titleId = await show('undo', '2019-01-01');
    // The mark by hand that `show` writes would count beside the ones below.
    await db.delete(watchEvents).where(eq(watchEvents.titleId, titleId));
    const { token } = await createSession(
      db,
      { id: Number(OWNER_GITHUB_USER_ID), login: 'owner' },
      new Date(),
    );
    const app = buildApp({ config: testConfig, db, tmdb: null, github: githubStub });
    const post = async (url: string, payload: object) =>
      (
        await app.inject({
          method: 'POST',
          url,
          payload,
          headers: { cookie: `${SESSION_COOKIE}=${token}` },
        })
      ).json();
    const mark = (scope: object, watchedAt: string) =>
      post('/api/watch-events', { titleId, scope, watchedAt });

    await mark({ season: 1, episode: 1 }, '2019');
    await mark({ season: 1, episode: 1 }, '2020');
    // Writes episode 2 alone: episode 1 already has this date.
    const season = await mark({ season: 1 }, '2020');
    expect(season).toMatchObject({ written: 1, skipped: 1 });

    expect(await post('/api/watch-events/undo', { ids: season.ids })).toEqual({ removed: 1 });
    await app.close();

    const left = await db.select().from(watchEvents).where(eq(watchEvents.titleId, titleId));
    expect(left.map((event) => event.watchedAt?.getUTCFullYear()).sort()).toEqual([2019, 2020]);
  });
});

describe('nextUp', () => {
  // At any hour, one of these two is on another day than Brussels.
  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    'goes by the day in Brussels when Postgres runs in %s',
    async (zone) => {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
      const tomorrow = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
      const airsToday = await show(`${zone}:today`, today);
      const airsTomorrow = await show(`${zone}:tomorrow`, tomorrow);

      const there = createDatabase(`${url}?options=-c%20TimeZone%3D${zone}`);
      const offered = (await nextUp(there.db, 100)).map((next) => next.titleId);
      await there.pool.end();

      expect(offered).toContain(airsToday);
      expect(offered).not.toContain(airsTomorrow);
    },
  );
});

describe('the database of the app', () => {
  it('is the one of DATABASE_URL, and /health asks it', async () => {
    vi.stubEnv('DATABASE_URL', url);
    const app = buildApp({ config: testConfig, tmdb: null, github: githubStub });

    expect((await app.inject('/health')).json()).toMatchObject({ status: 'ok' });
    expect((await app.inject('/api/titles')).statusCode).toBe(200);
    await app.close();

    vi.stubEnv('DATABASE_URL', 'postgres://nobody@127.0.0.1:1/none');
    const without = buildApp({ config: testConfig, tmdb: null, github: githubStub });
    expect((await without.inject('/health')).statusCode).toBe(503);
    await without.close();
    vi.unstubAllEnvs();
  });
});

describe('the nightly backfill', () => {
  const start = async (tmdb: TmdbClient) => {
    const checkIn = vi.fn(async () => true);
    vi.stubEnv('DATABASE_URL', url);
    const app = buildApp({ config: testConfig, tmdb, github: githubStub, checkIn });
    vi.unstubAllEnvs();
    await app.listen({ port: 0 });
    return { app, checkIn };
  };
  const lastRun = async () => (await db.select().from(jobs))[0];
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  const film = { kind: 'movie', name: 'A film', tmdbId: '603' } as const;
  /** Knows one film, and what it says about it is `overview`. */
  const tmdbWith = (overview: string | Error) =>
    ({
      details: vi.fn(async () => {
        if (overview instanceof Error) throw overview;
        return {
          ...{ kind: 'movie', ids: { tmdb: '603' }, name: 'A film', year: 1999, overview },
          ...{ posterPath: '/p.jpg', backdropPath: null, status: 'Released', lastAirDate: null },
          ...{ nextEpisode: null, runtimeMin: 136, director: null, cast: [], collection: null },
          seasons: [],
        };
      }),
    }) as unknown as TmdbClient;

  it('does a night that was missed once, as soon as the server is back', async () => {
    await db.insert(titles).values({ key: 'movie:tmdb:603', ...film });
    // The last good night was three days ago, so two were missed.
    const before = { name: 'backfill', startedAt: daysAgo(3), endedAt: daysAgo(3) };
    await db.insert(jobs).values(before);

    const { app, checkIn } = await start(tmdbWith('filled'));
    await vi.waitFor(async () => {
      const run = await lastRun();
      expect(run?.startedAt.getTime()).toBeGreaterThan(daysAgo(1).getTime());
      expect(run?.endedAt).not.toBeNull();
    });
    await app.close();
    const [title] = await db.select().from(titles).where(eq(titles.key, 'movie:tmdb:603'));
    expect(title?.overview).toBe('filled');
    expect(await lastRun()).toMatchObject({ name: 'backfill', error: null, tries: 1 });
    expect(checkIn.mock.calls).toEqual([['engram-backfill', true, expect.anything()]]);

    // Another start on the same day does nothing.
    const tmdb = tmdbWith('again');
    const again = await start(tmdb);
    await again.app.inject('/health');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await again.app.close();
    expect(tmdb.details).not.toHaveBeenCalled();
    expect(again.checkIn).not.toHaveBeenCalled();
  });

  it('reports a night on which TMDB failed, and leaves the title as it was', async () => {
    await db.update(jobs).set({ startedAt: daysAgo(3), endedAt: daysAgo(3) });
    const { app, checkIn } = await start(tmdbWith(new TmdbError('TMDB is unreachable')));
    await vi.waitFor(async () => expect((await lastRun())?.error).toBeTruthy());
    await app.close();

    // Counted and not named: this text goes to pulse one day.
    expect((await lastRun())?.error).toBe('details of 1 titles failed');
    expect(checkIn.mock.calls).toEqual([['engram-backfill', false, expect.anything()]]);
    const [title] = await db.select().from(titles).where(eq(titles.key, 'movie:tmdb:603'));
    expect(title?.overview).toBe('filled');
  });

  it('starts again after a stop cut it off, and only then reports', async () => {
    await db.update(jobs).set({ startedAt: daysAgo(3), endedAt: daysAgo(3), error: null });
    await db
      .insert(titles)
      .values({ key: 'movie:tmdb:604', ...film, name: 'B film', tmdbId: '604' });
    // The stop comes while TMDB answers for the first of the two.
    let stopping: Promise<unknown> | undefined;
    const slow = tmdbWith('cut off');
    const answer = slow.details;
    slow.details = vi.fn(async (...args: Parameters<typeof answer>) => {
      stopping = cut.app.close();
      return answer(...args);
    });
    const cut = await start(slow);
    await vi.waitFor(() => expect(stopping).toBeDefined());
    await stopping;
    expect(slow.details).toHaveBeenCalledTimes(1);
    expect(cut.checkIn).not.toHaveBeenCalled();
    expect((await lastRun())?.endedAt).toBeNull();

    const { app, checkIn } = await start(tmdbWith('whole'));
    await vi.waitFor(async () => expect((await lastRun())?.endedAt).not.toBeNull());
    await app.close();
    expect(await lastRun()).toMatchObject({ error: null, tries: 2 });
    expect(checkIn).toHaveBeenCalledTimes(1);
  });
});

describe('a library walk', () => {
  // The server ends a query after 5 seconds. Here that is 0.1, and the walk
  // waits longer than that for a title that a webhook is still writing.
  it('has more time than the limit on a query', async () => {
    const key = 'show:tvdb:walk';
    await db.insert(titles).values({ key, kind: 'show', name: key });
    const limited = createDatabase(`${url}?options=-c%20statement_timeout%3D100`);
    const waits = (each: typeof db) =>
      each.update(titles).set({ name: key }).where(eq(titles.key, key));
    let written: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(titles).set({ name: 'being written' }).where(eq(titles.key, key));
      // For control: without the longer limit this one is cut off.
      await expect(waits(limited.db)).rejects.toThrow();
      written = storeLibrary(
        limited.db,
        {
          ...{ titles: [{ key, kind: 'show', ids: {}, name: 'after the walk', year: null }] },
          ...{ episodes: [], events: [], presence: [], onDisk: [], dropped: [], incomplete: [] },
          ...{ read: 1, leaves: 0 },
        },
        new Date(),
        { episodesCounted: false },
      );
      await tx.execute(sql`select pg_sleep(0.3)`);
    });
    await written;
    await limited.pool.end();

    const [title] = await db.select().from(titles).where(eq(titles.key, key));
    expect(title?.name).toBe('after the walk');
  });
});

describe('createDatabase', () => {
  it('outlives its connections, as when Postgres restarts', async () => {
    const other = createDatabase(url);
    await other.db.execute(sql`select 1`);
    await db.execute(sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid()
    `);
    await expect.poll(() => other.pool.totalCount).toBe(0);

    const { rows } = await other.db.execute<{ one: number }>(sql`select 1 as one`);
    expect(rows).toEqual([{ one: 1 }]);
    await other.pool.end();
  });
});
