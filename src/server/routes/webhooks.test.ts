import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlaySignals } from '../alerts/outage-watch.ts';
import { githubStub, testConfig } from '../app.fixture.ts';
import { buildApp } from '../app.ts';
import { sessionDb } from '../auth/session.fixture.ts';
import { type TmdbClient, TmdbError } from '../tmdb/client.ts';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const post = async (
  headers: Record<string, string>,
  payload: unknown,
  stub: ReturnType<typeof sessionDb> = sessionDb(),
) => {
  app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
  return app.inject({
    method: 'POST',
    url: '/api/webhooks/tautulli',
    headers: { 'content-type': 'application/json', ...headers },
    payload: payload as object,
  });
};

const good = { 'x-engram-token': testConfig.WEBHOOK_SECRET };

/** The title's row and the event's, the two inserts that ask for one back. */
const storing = () => {
  const stub = sessionDb();
  stub.returns = [[{ id: 'title-1' }], [{ id: 'event-1' }]];
  stub.selects = [[{ id: 'episode-1' }]];
  return stub;
};

describe('POST /webhooks/tautulli', () => {
  const owner = testConfig.TAUTULLI_USER_IDS[0];

  /** A payload complete enough to plan, shaped like the measured one. */
  const play = (over: Record<string, unknown> = {}) => ({
    media_type: 'episode',
    show_name: 'House of the Dragon',
    episode_name: 'The Heirs of the Dragon',
    season_num: '1',
    episode_num: '1',
    themoviedb_id: '94997',
    thetvdb_id: '371572',
    imdb_id: 'tt11198330',
    duration_sec: '3938',
    view_offset: '18000',
    user_id: owner,
    player: 'Firefox',
    platform: 'Firefox',
    unixtime: '1790018788',
    ...over,
  });

  it('accepts a payload carrying the shared secret in a header', async () => {
    const response = await post(good, {
      media_type: 'episode',
      show_name: 'Bleach',
      user_id: owner,
    });
    expect(response.statusCode).toBe(204);
  });

  // Tautulli's webhook agent sends a URL, a method and a JSON body — there is
  // no field for a custom header, so the token has to travel in the payload.
  it('accepts the secret in the body, which is all Tautulli can send', async () => {
    const response = await post(
      {},
      { token: testConfig.WEBHOOK_SECRET, media_type: 'movie', title: 'Dune', user_id: owner },
    );
    expect(response.statusCode).toBe(204);
  });

  it('refuses a wrong secret in the body', async () => {
    const response = await post({}, { token: 'nope', media_type: 'movie' });
    expect(response.statusCode).toBe(401);
  });

  // A rejection that logs nothing cannot be told apart from a body that
  // never parsed, which is exactly the hole the first live attempt fell in.
  it('says enough about a rejection to diagnose it, and no more', async () => {
    const logged: unknown[] = [];
    const stub = sessionDb();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.warn = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.warn;
      done();
    });

    await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json' },
      payload: { token: 'short', media_type: 'movie' },
    });

    expect(logged).toEqual([
      expect.objectContaining({
        tokenSource: 'body',
        offeredLength: 5,
        expectedLength: testConfig.WEBHOOK_SECRET.length,
      }),
    ]);
    // Lengths, never the value — of either side.
    expect(JSON.stringify(logged)).not.toContain(testConfig.WEBHOOK_SECRET);
    expect(JSON.stringify(logged)).not.toContain('short');
  });

  it('stores the play it planned', async () => {
    const stub = storing();
    const response = await post(good, play(), stub);

    expect(response.statusCode).toBe(204);
    const event = stub.inserted.at(-1)?.values as Record<string, unknown>;
    expect(event).toMatchObject({
      source: 'tautulli',
      sourceEventId: 'show:tvdb:371572/s01e0001@7597797@1790018788',
      episodeId: 'episode-1',
      completed: false,
      accountId: '7597797',
    });
  });

  // The whole reason the secret is in the body rather than the query string
  // is to keep it out of logs, which this handler would undo by writing the
  // body to one.
  it('keeps the token out of what it logs', async () => {
    const logged: unknown[] = [];
    const stub = storing();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.info = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.info;
      done();
    });

    await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json' },
      payload: { ...play(), token: testConfig.WEBHOOK_SECRET },
    });

    // The handler's own line, and only it. Replacing `log.info` wholesale
    // bypasses Fastify's serialisers, so its response line hands the test the
    // raw request object with the body still on it — an artefact of the stub
    // rather than anything the running server writes.
    const mine = logged.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && 'title' in entry,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'show:tvdb:371572', completed: false, written: true });
    expect(JSON.stringify(mine)).not.toContain(testConfig.WEBHOOK_SECRET);
    // `raw` keeps the whole body, so the strip is the only thing between the
    // secret and a column that outlives every log file.
    expect(JSON.stringify(stub.inserted.map((i) => i.values))).not.toContain(
      testConfig.WEBHOOK_SECRET,
    );
  });

  // Accepted rather than refused: Tautulli logs a non-2xx as a failed
  // notification and retries nothing, so a 4xx would mark the delivery bad
  // without getting the play back. The nightly walk is what recovers it.
  it('accepts a body it cannot plan, and says why without saying what', async () => {
    const logged: unknown[] = [];
    const stub = sessionDb();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.warn = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.warn;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json', ...good },
      payload: play({ thetvdb_id: '', show_name: 'Something Private' }),
    });

    expect(response.statusCode).toBe(204);
    expect(logged).toContainEqual(
      expect.objectContaining({ reason: 'no tvdb id', keys: expect.any(Array) }),
    );
    // Field names, never values: a body this could not read is still a
    // record of what somebody watched.
    expect(JSON.stringify(logged)).not.toContain('Something Private');
  });

  it('writes nothing for a body it cannot plan', async () => {
    const stub = sessionDb();
    await post(good, play({ thetvdb_id: '' }), stub);
    expect(stub.inserted).toEqual([]);
  });

  // It has no cookie jar, so the secret is the whole of its authentication.
  it('refuses a payload with no secret', async () => {
    const response = await post({}, { media_type: 'episode' });
    expect(response.statusCode).toBe(401);
  });

  it('refuses a wrong secret, and says nothing about why', async () => {
    const response = await post({ 'x-engram-token': 'not-the-secret' }, { media_type: 'episode' });
    expect(response.statusCode).toBe(401);
    // A sender that guessed the route and one that got the secret wrong
    // should learn the same amount.
    expect(response.json()).toEqual({ error: 'unauthorized' });
  });

  // `timingSafeEqual` throws on a length mismatch rather than returning
  // false, which is how the OAuth state verifier once passed for the wrong
  // reason. A short secret must be refused, not crash the route.
  it('refuses a secret of the wrong length without erroring', async () => {
    const response = await post({ 'x-engram-token': 'x' }, { media_type: 'movie' });
    expect(response.statusCode).toBe(401);
  });

  // The recording phase interprets nothing, so a body it cannot make sense
  // of still has to be accepted — finding out what arrives is the job.
  it('accepts a body it cannot interpret', async () => {
    const response = await post(good, { unexpected: 'shape', nested: { a: 1 }, user_id: owner });
    expect(response.statusCode).toBe(204);
  });

  // The server is shared. A housemate's viewing must not reach this record,
  // and a log line is a record of what they watched just as much as a row.
  it('records nothing about a viewer who is not on the allowlist', async () => {
    const logged: unknown[] = [];
    const stub = sessionDb();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.info = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.info;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json', ...good },
      // A real id from the same server, and not the owner's. Complete enough
      // to plan, or the parser would refuse it first and this would pass with
      // the viewer check deleted.
      payload: play({ user_id: '49291007', show_name: 'Something Private' }),
    });

    // Accepted rather than refused: Tautulli logs a non-2xx as a failed
    // notification, and a housemate watching something is not a failure.
    expect(response.statusCode).toBe(204);
    // The handler's own lines. Fastify's request and response lines go
    // through its serialisers, which emit a method and a status code and
    // never a body — these are the lines that could have written down what
    // somebody else watched.
    const mine = logged.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && 'viewer' in entry,
    );
    expect(mine).toHaveLength(1);
    expect(JSON.stringify(mine)).not.toContain('Something Private');
    expect(mine[0]).toMatchObject({ viewer: '49291007', mediaType: 'episode' });
    // The part that matters: not a row, not just not a log line.
    expect(stub.inserted).toEqual([]);
  });

  it('keeps out a payload with no viewer at all', async () => {
    const stub = sessionDb();
    const response = await post(good, play({ user_id: undefined }), stub);
    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toEqual([]);
  });

  // An unconfigured allowlist allows nobody. A write path opened by omission
  // is the one failure this cannot afford.
  it('allows nobody when the allowlist is empty', async () => {
    const stub = sessionDb();
    app = buildApp({
      config: { ...testConfig, TAUTULLI_USER_IDS: [] },
      db: stub.db,
      tmdb: null,
      github: githubStub,
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json', ...good },
      payload: play(),
    });
    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toEqual([]);
  });

  it('writes nothing for a playback trigger that is not a stop', async () => {
    const stub = storing();
    const response = await post(good, play({ action: 'play' }), stub);
    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toEqual([]);
  });

  it('records a stop that names itself as one', async () => {
    const stub = storing();
    await post(good, play({ action: 'stop' }), stub);
    expect(stub.inserted.at(-1)?.values).toMatchObject({ source: 'tautulli' });
  });

  it('counts a stop in the credits as watched, before 90%', async () => {
    const stub = storing();
    const at85 = { session_key: '12', view_offset: '3347000' };
    await post(good, play({ ...at85, action: 'credits' }), stub);
    await app?.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: good,
      payload: play({ ...at85, action: 'stop', unixtime: '1790018798' }),
    });
    expect(stub.inserted.at(-1)?.values).toMatchObject({ source: 'tautulli', completed: true });
  });

  describe('what it leaves for the outage watch', () => {
    const deliver = async (payload: unknown, db = sessionDb().db) => {
      const signals = createPlaySignals();
      app = buildApp({ config: testConfig, db, tmdb: null, github: githubStub, signals });
      const response = await app.inject({
        method: 'POST',
        url: '/api/webhooks/tautulli',
        headers: good,
        payload: payload as object,
      });
      return { signals, status: response.statusCode };
    };

    it('notes a refused token, which names no viewer', async () => {
      const { signals, status } = await deliver({ action: 'tokenexpired' });
      expect(status).toBe(204);
      expect(signals).toEqual({ lostStopAt: null, tokenRefusedAt: expect.any(Date) });
    });

    it('notes a stop it could not store, and no housemate', async () => {
      const db = { ...sessionDb().db, transaction: vi.fn().mockRejectedValue(new Error('gone')) };
      const failed = await deliver(play(), db as never);
      expect(failed.status).toBe(500);
      expect(failed.signals.lostStopAt).toBeInstanceOf(Date);

      const other = await deliver(play({ user_id: '49291007' }), db as never);
      expect(other.signals.lostStopAt).toBeNull();
    });
  });

  it('ignores an action it does not know, and names it', async () => {
    const logged: unknown[] = [];
    const stub = storing();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.warn = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.warn;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json', ...good },
      payload: play({ action: 'concurrent' }),
    });

    expect(response.statusCode).toBe(204);
    expect(logged).toEqual([{ action: 'concurrent' }]);
    expect(stub.inserted).toEqual([]);
  });

  // A server trigger carries no `{user_id}`, so it would never pass the
  // viewer check — and it names nothing anybody watched.
  it('accepts the server going down, which names no viewer', async () => {
    const logged: unknown[] = [];
    const stub = sessionDb();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.info = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.info;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/tautulli',
      headers: { 'content-type': 'application/json', ...good },
      payload: { action: 'intdown', unixtime: '1790018788' },
    });

    expect(response.statusCode).toBe(204);
    expect(logged).toContainEqual({ action: 'intdown', read: true });
    expect(logged).not.toContainEqual(expect.objectContaining({ viewer: null }));
    expect(stub.inserted).toEqual([]);
  });

  it('asks the server trigger for the secret like any other', async () => {
    const response = await post({}, { action: 'intdown' });
    expect(response.statusCode).toBe(401);
  });

  // The viewer check sits above every line that names a trigger, so a
  // housemate pausing is not written down as one either — known or not.
  it('says nothing about what a housemate did', async () => {
    const logged: unknown[] = [];
    const stub = sessionDb();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      const keep = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.info;
      request.log.info = keep;
      request.log.warn = keep;
      done();
    });

    for (const action of ['pause', 'concurrent']) {
      await app.inject({
        method: 'POST',
        url: '/api/webhooks/tautulli',
        headers: { 'content-type': 'application/json', ...good },
        payload: play({ action, user_id: '49291007' }),
      });
    }

    expect(logged).not.toContainEqual(expect.objectContaining({ action: expect.anything() }));
  });

  it('is not reachable without the secret even though the guard opens it', async () => {
    // The guard lets this route past the session check by pattern, so the
    // handler's own check is the only thing left; a regression there would
    // open a write path to anyone.
    const response = await post({}, {});
    expect(response.statusCode).toBe(401);
  });
});

describe('POST /webhooks/sonarr', () => {
  const logged: unknown[] = [];
  beforeEach(() => {
    logged.length = 0;
  });

  // Closes the last app first, so a test that posts more than once leaves
  // nothing open for afterEach to miss.
  const sonarr = async (
    headers: Record<string, string>,
    payload: unknown,
    stub: ReturnType<typeof sessionDb> = sessionDb(),
  ) => {
    await app?.close();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.warn = ((obj: unknown) => {
        logged.push(obj);
      }) as typeof request.log.warn;
      done();
    });
    return app.inject({
      method: 'POST',
      url: '/api/webhooks/sonarr',
      headers: { 'content-type': 'application/json', ...headers },
      payload: payload as object,
    });
  };

  const imported = {
    eventType: 'Download',
    series: { title: 'Severance', tvdbId: 371980, tmdbId: 95396, imdbId: 'tt11280740', year: 2022 },
    episodes: [
      { seasonNumber: 2, episodeNumber: 1, title: 'Hello, Ms. Cobel', airDate: '2025-01-17' },
    ],
    episodeFile: { id: 501, path: '/home/owner/media/tv/Severance/S02E01.mkv' },
    isUpgrade: false,
  };

  it('stores an import, with no session, on the secret in a header', async () => {
    const stub = sessionDb();
    stub.returns = [[{ id: 'title-1' }], [{ id: 'ev-1' }]];
    stub.selects = [[{ id: 'episode-1' }]];
    const response = await sonarr(good, imported, stub);

    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toContainEqual(
      expect.objectContaining({
        values: expect.objectContaining({
          source: 'sonarr',
          sourceEventId: 'show:tvdb:371980/s02e0001@import@501',
          episodeId: 'episode-1',
        }),
      }),
    );
  });

  it('decides a ready alert for a fresh import, and none for a grab', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const fresh = {
      ...imported,
      episodes: [{ ...imported.episodes[0], airDateUtc: yesterday }],
    };
    const primed = () => {
      const stub = sessionDb();
      stub.returns = [[{ id: 'title-1' }], [{ id: 'ev-1' }], [{ id: 'alert-1' }]];
      stub.selects = [[{ id: 'episode-1' }]];
      stub.executions = [
        [{ kind: 'show', want: true, dropped: false, excluded: false, played: false }],
        [{ id: 'episode-1', season: 2, number: 1, seen: false, skipped: false, air_date: null }],
      ];
      return stub;
    };
    const isAlert = (row: { values: unknown }) =>
      String((row.values as { key?: unknown }).key ?? '').startsWith('ready@');

    const onImport = primed();
    await sonarr(good, fresh, onImport);
    expect(onImport.inserted.filter(isAlert)).toEqual([
      expect.objectContaining({
        values: expect.objectContaining({
          key: 'ready@show:tvdb:371980/s02e0001',
          episodeId: 'episode-1',
        }),
      }),
    ]);

    const onGrab = primed();
    const { episodeFile: _file, isUpgrade: _upgrade, ...grab } = fresh;
    await sonarr(good, { ...grab, eventType: 'Grab', downloadId: 'SABnzbd_nzo_x' }, onGrab);
    expect(onGrab.inserted.filter(isAlert)).toEqual([]);
    expect(onGrab.executions).toHaveLength(2);
  });

  // Whatever the show: this one was added a moment ago and aired years back.
  it('says at once that a download Sonarr asks a hand for needs one', async () => {
    const stub = sessionDb();
    stub.returns = [[{ id: 'title-1' }], [{ id: 'ev-1' }], [{ id: 'alert-1' }]];
    stub.selects = [[{ id: 'episode-1' }]];
    stub.executions = [
      [
        {
          title_id: 'title-1',
          title_key: 'show:tvdb:371980',
          download_id: 'SABnzbd_nzo_x',
          reasons: 'Sample',
          episodes: [{ season: 2, number: 1, handled: false }],
        },
      ],
      [],
    ];
    const { episodeFile: _file, isUpgrade: _upgrade, ...rest } = imported;
    const blocked = {
      ...rest,
      eventType: 'ManualInteractionRequired',
      downloadId: 'SABnzbd_nzo_x',
      downloadStatusMessages: [{ title: 'Severance.S02E01', messages: ['Sample'] }],
    };

    expect((await sonarr(good, blocked, stub)).statusCode).toBe(204);
    expect(stub.inserted).toContainEqual(
      expect.objectContaining({
        values: expect.objectContaining({
          key: 'blocked@show:tvdb:371980@SABnzbd_nzo_x',
          episodeId: null,
          detail: 'S02E01\nSonarr says:\nSample',
        }),
      }),
    );
  });

  // Sonarr names a show by its ids alone; art, details and the grid come
  // from TMDB once it has had its answer.
  it('fills a title Sonarr names from TMDB after answering, and only once', async () => {
    const asked: string[] = [];
    const tmdb = {
      details: async (_kind: string, id: string) => {
        asked.push(`details ${id}`);
        return {
          kind: 'show',
          ids: { tmdb: id, tvdb: '371980' },
          name: 'Severance',
          year: 2022,
          posterPath: '/poster.jpg',
          backdropPath: null,
          overview: null,
          status: 'Returning Series',
          lastAirDate: null,
          nextEpisode: null,
          runtimeMin: null,
          director: null,
          cast: [],
          collection: null,
          seasons: [{ season: 1, episodeCount: 1 }],
        };
      },
      seasonEpisodes: async (id: string, season: number) => {
        asked.push(`season ${id}/${season}`);
        return [];
      },
    } as unknown as TmdbClient;
    const post = async (stub: ReturnType<typeof sessionDb>) => {
      await app?.close();
      app = buildApp({ config: testConfig, db: stub.db, tmdb, github: githubStub });
      return app.inject({
        method: 'POST',
        url: '/api/webhooks/sonarr',
        headers: { 'content-type': 'application/json', ...good },
        payload: { eventType: 'SeriesAdd', series: imported.series },
      });
    };

    const fresh = sessionDb();
    fresh.returns = [[{ id: 'title-1' }]];
    // Not yet fetched, so the details; then the show for its grid, which
    // holds no episode yet.
    fresh.selects = [
      [{ id: 'title-1', kind: 'show', name: 'Severance', tmdbId: '95396' }],
      [{ id: 'title-1', name: 'Severance', tmdbId: '95396' }],
      [],
    ];
    expect((await post(fresh)).statusCode).toBe(204);
    await vi.waitFor(() =>
      expect(asked).toEqual(['details 95396', 'details 95396', 'season 95396/1']),
    );
    expect(fresh.updated[0]?.set).toMatchObject({ posterPath: '/poster.jpg' });

    asked.length = 0;
    const known = sessionDb();
    known.returns = [[{ id: 'title-1' }]];
    known.selects = [[]];
    expect((await post(known)).statusCode).toBe(204);
    await vi.waitFor(() => expect(known.selects).toEqual([]));
    expect(asked).toEqual([]);
  });

  // The answer never waits on TMDB, and a title it could not answer for is
  // left unfetched, without its grid, for the next event or the night.
  it('still answers 204 when TMDB cannot fill the title, and skips the grid', async () => {
    const asked: string[] = [];
    const warned: unknown[] = [];
    const tmdb = {
      details: async () => {
        asked.push('details');
        throw new TmdbError('TMDB responded 503', 503);
      },
      seasonEpisodes: async () => {
        asked.push('season');
        return [];
      },
    } as unknown as TmdbClient;
    const stub = sessionDb();
    stub.returns = [[{ id: 'title-1' }]];
    stub.selects = [[{ id: 'title-1', kind: 'show', name: 'Severance', tmdbId: '95396' }]];
    await app?.close();
    app = buildApp({ config: testConfig, db: stub.db, tmdb, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.warn = ((obj: unknown) => {
        warned.push(obj);
      }) as typeof request.log.warn;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/sonarr',
      headers: { 'content-type': 'application/json', ...good },
      payload: { eventType: 'SeriesAdd', series: imported.series },
    });

    expect(response.statusCode).toBe(204);
    await vi.waitFor(() =>
      expect(warned).toContainEqual(expect.objectContaining({ failed: 'TMDB responded 503' })),
    );
    expect(asked).toEqual(['details']);
    expect(stub.updated).toEqual([]);
  });

  it('refuses a missing or wrong secret, and takes none from the body', async () => {
    expect((await sonarr({}, imported)).statusCode).toBe(401);
    expect((await sonarr({ 'x-engram-token': 'wrong' }, imported)).statusCode).toBe(401);
    const inBody = await sonarr({}, { ...imported, token: testConfig.WEBHOOK_SECRET });
    expect(inBody.statusCode).toBe(401);
    expect(JSON.stringify(logged)).not.toContain(testConfig.WEBHOOK_SECRET);
  });

  it('accepts a body it cannot plan, and names fields rather than values', async () => {
    const stub = sessionDb();
    const response = await sonarr(
      good,
      { ...imported, series: { title: 'Something Private', tvdbId: 0 } },
      stub,
    );
    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toEqual([]);
    expect(logged).toContainEqual(expect.objectContaining({ reason: 'series has no tvdb id' }));
    expect(JSON.stringify(logged)).not.toContain('Something Private');
  });

  it('writes nothing for the settings page test', async () => {
    const stub = sessionDb();
    const response = await sonarr(good, { eventType: 'Test', series: imported.series }, stub);
    expect(response.statusCode).toBe(204);
    expect(stub.inserted).toEqual([]);
  });

  // The event is stored before the alert is decided, and a 500 would count
  // towards Sonarr pausing the webhook over a delivery that was fine.
  const { episodeFile: _file, isUpgrade: _upgrade, ...unfiled } = imported;
  const blockedBody = {
    ...unfiled,
    eventType: 'ManualInteractionRequired',
    downloadId: 'SABnzbd_nzo_x',
    downloadStatusMessages: [{ title: 'Severance.S02E01', messages: ['Sample'] }],
  };
  it.each([
    ['an import', imported],
    ['a blocked download', blockedBody],
  ])('still answers 204 when deciding the alert for %s fails', async (_case, payload) => {
    const errors: unknown[] = [];
    const stub = sessionDb();
    stub.returns = [[{ id: 'title-1' }], [{ id: 'ev-1' }]];
    stub.selects = [[{ id: 'episode-1' }]];
    stub.db.execute = (async () => {
      throw new Error('the database went away');
    }) as unknown as typeof stub.db.execute;
    await app?.close();
    app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
    app.addHook('onRequest', (request, _reply, done) => {
      request.log.error = ((obj: unknown) => {
        errors.push(obj);
      }) as typeof request.log.error;
      done();
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/webhooks/sonarr',
      headers: { 'content-type': 'application/json', ...good },
      payload,
    });

    expect(response.statusCode).toBe(204);
    expect(errors).toEqual([expect.objectContaining({ title: 'show:tvdb:371980' })]);
  });
});
