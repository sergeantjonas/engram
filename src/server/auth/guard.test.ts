import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { githubStub, testConfig } from '../app.fixture.ts';
import { buildApp } from '../app.ts';
import type { Database } from '../db/client.ts';
import { SESSION_COOKIE } from './cookies.ts';
import { type StubbedSession, sessionDb, signedIn } from './session.fixture.ts';
import { SESSION_EXTEND_AFTER_MS, SESSION_TTL_MS } from './session.ts';

let app: FastifyInstance | undefined;

const start = (session: StubbedSession | null = {}) => {
  const stub = sessionDb(session);
  app = buildApp({ config: testConfig, db: stub.db, tmdb: null, github: githubStub });
  return { app, stub };
};

const get = (server: FastifyInstance, url: string, headers: Record<string, string> = {}) =>
  server.inject({ method: 'GET', url, headers });

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('the owner guard', () => {
  it('turns away a request carrying no session', async () => {
    const response = await get(start(null).app, '/api/search?q=witcher');

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('unauthorized');
  });

  it('lets a live owner session through', async () => {
    // 503 rather than 200 because no TMDB key is configured; what matters is
    // that the request reached the route at all.
    const response = await get(start().app, '/api/search?q=witcher', signedIn);

    expect(response.statusCode).toBe(503);
  });

  // The deploy and Docker ask it, and neither has a session.
  it('leaves the health check open', async () => {
    expect((await get(start(null).app, '/health')).statusCode).toBe(200);
  });

  // They are how a session comes to exist; gating them would be a locked door
  // with the key behind it.
  it('leaves the login pair open', async () => {
    const response = await get(start(null).app, '/api/auth/github/login');

    expect(response.statusCode).toBe(302);
  });

  it('gates a route the list does not name', async () => {
    const response = await start(null).app.inject({ method: 'POST', url: '/api/titles' });

    expect(response.statusCode).toBe(401);
  });

  // The whole shape of the read/write split: one path, two verbs, and only the
  // method distinguishes what a stranger may do with it.
  it('opens the wall to a stranger while keeping the write shut', async () => {
    const server = start(null).app;

    expect((await get(server, '/api/titles')).statusCode).toBe(200);
    expect((await get(server, '/api/next-up')).statusCode).toBe(200);
    expect((await get(server, '/api/history')).statusCode).toBe(200);
    // Past the gate, though the id is nobody's: the answer is the route's.
    expect(
      (await get(server, '/api/titles/0f7c2c3a-8a0e-4c5f-9f6b-2a1c0e9a7701/activity')).statusCode,
    ).not.toBe(401);
    expect((await server.inject({ method: 'POST', url: '/api/titles' })).statusCode).toBe(401);
  });

  // Every verb that writes, not just the one on the path that is also open:
  // the key is per method, so each of these is its own chance to be missed.
  it('keeps every write shut to a stranger', async () => {
    const server = start(null).app;
    const id = '0f7c2c3a-8a0e-4c5f-9f6b-2a1c0e9a7701';

    for (const write of [
      { method: 'POST' as const, url: '/api/watch-events' },
      { method: 'POST' as const, url: '/api/watch-events/undo' },
      { method: 'DELETE' as const, url: `/api/watch-events?titleId=${id}` },
      { method: 'PUT' as const, url: `/api/episodes/${id}/gap` },
      { method: 'DELETE' as const, url: `/api/episodes/${id}/gap` },
    ]) {
      expect((await server.inject(write)).statusCode).toBe(401);
    }
  });

  // Fastify registers a HEAD for every GET on its own, so a key built from the
  // literal method would 401 a HEAD of the open reads.
  it('treats HEAD as the GET it is', async () => {
    const server = start(null).app;

    expect((await server.inject({ method: 'HEAD', url: '/api/titles' })).statusCode).toBe(200);
  });

  // One entry covers every id, which is why the list is keyed on the route
  // pattern rather than on the path that arrived.
  it('opens a title page under any id', async () => {
    const response = await get(start(null).app, '/api/titles/0f7c2c3a-8a0e-4c5f-9f6b-2a1c0e9a7701');

    // 404 rather than 200 because the stubbed database holds no rows; what
    // matters is that the request reached the route instead of the gate.
    expect(response.statusCode).toBe(404);
  });

  // It spends the owner's TMDB key and exists only to feed the add screen, so
  // it stays shut even though it only reads.
  it('keeps the TMDB search shut to a stranger', async () => {
    expect((await get(start(null).app, '/api/search?q=witcher')).statusCode).toBe(401);
  });

  it('is not fooled by a query string on an open path', async () => {
    expect((await get(start(null).app, '/api/titles?x=1')).statusCode).toBe(200);
  });

  it('has nothing beside /api', async () => {
    expect((await get(start().app, '/titles', signedIn)).statusCode).toBe(404);
  });

  it('refuses a session issued to somebody else', async () => {
    const response = await get(start({ githubUserId: '999' }).app, '/api/search?q=a', signedIn);

    expect(response.statusCode).toBe(401);
  });

  it('refuses a session past either boundary, and reaps the row', async () => {
    for (const expired of [
      { expiresAt: new Date(Date.now() - 1) },
      { absoluteExpiresAt: new Date(Date.now() - 1) },
    ]) {
      const { app: server, stub } = start(expired);
      const response = await get(server, '/api/search?q=a', signedIn);

      expect(response.statusCode).toBe(401);
      expect(stub.deleted).toBe(1);
      await server.close();
    }
  });

  it('slides a window that has drifted, and leaves a fresh one alone', async () => {
    const drifted = start({
      expiresAt: new Date(Date.now() + SESSION_TTL_MS - SESSION_EXTEND_AFTER_MS - 60_000),
    });
    await get(drifted.app, '/api/search?q=a', signedIn);
    expect(drifted.stub.extended).toHaveLength(1);
    await drifted.app.close();

    // Reading a session must not be a write on every request.
    const fresh = start();
    await get(fresh.app, '/api/search?q=a', signedIn);
    expect(fresh.stub.extended).toHaveLength(0);
  });

  // There is a public projection now, which is exactly why this must not fall
  // back to it: a session store that cannot be read would otherwise serve the
  // owner the stranger's narrower answer and look like it worked.
  it('fails closed when the session cannot be read', async () => {
    app = buildApp({ config: testConfig, db: {} as Database, tmdb: null, github: githubStub });

    const response = await get(app, '/api/search?q=a', signedIn);

    expect(response.statusCode).toBe(500);
  });
});

describe('other pages', () => {
  /** What nginx passes on, of a browser on `page` that asks at `address`. */
  const from = (page: string, address = 'engram.vyoh.gg', site?: string) => ({
    ...signedIn,
    host: address,
    'x-forwarded-for': '203.0.113.9',
    'x-forwarded-proto': 'https',
    origin: page,
    ...(site === undefined ? {} : { 'sec-fetch-site': site }),
  });

  // Any address, because nothing here says which one the site is on.
  it.each(['engram.vyoh.gg', 'engram-next.vyoh.gg'])(
    'change nothing, and the page at %s itself does',
    async (address) => {
      const post = async (headers: Record<string, string>) =>
        (await start().app.inject({ method: 'POST', url: '/api/titles', payload: {}, headers }))
          .statusCode;
      const own = `https://${address}`;

      // 503: past the guard, and there is no TMDB key.
      expect(await post(from(own, address, 'same-origin'))).toBe(503);
      // An older browser sends the origin alone.
      expect(await post(from(own, address))).toBe(503);
      // A webhook and the walk are no browser, and send neither.
      expect(await post(signedIn)).toBe(503);

      expect(await post(from('https://a.vyoh.gg', address, 'same-site'))).toBe(403);
      expect(await post(from('https://a.vyoh.gg', address))).toBe(403);
      expect(await post(from(`http://${address}`, address))).toBe(403);
      expect(await post(from('null', address))).toBe(403);
      expect(await post(from('https://evil.example', address, 'cross-site'))).toBe(403);
    },
  );

  // The browser adds the cookie to a change from any page under vyoh.gg, so
  // one route with `fromOtherSites` would be open to all of those.
  it('change nothing, on any route', async () => {
    const writes: { method: string; url: string }[] = [];
    app = buildApp({
      config: testConfig,
      db: sessionDb().db,
      tmdb: null,
      github: githubStub,
      beforeRoutes: (server) =>
        server.addHook('onRoute', ({ method, url }) => {
          for (const one of [method].flat()) {
            if (!['GET', 'HEAD', 'OPTIONS'].includes(one)) writes.push({ method: one, url });
          }
        }),
    });
    await app.ready();
    expect(writes).toContainEqual({ method: 'POST', url: '/api/auth/logout' });
    expect(writes).toContainEqual({ method: 'DELETE', url: '/api/watch-events' });

    for (const { method, url } of writes) {
      const response = await app.inject({
        method: method as 'POST',
        url,
        headers: from('https://a.vyoh.gg', 'engram.vyoh.gg', 'same-site'),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('may not read an answer, and a preflight allows them nothing', async () => {
    const server = start().app;
    const headers = from('https://a.vyoh.gg', 'engram.vyoh.gg', 'same-site');
    const read = await get(server, '/api/export', headers);
    const preflight = await server.inject({
      method: 'OPTIONS',
      url: '/api/titles',
      headers: { ...headers, 'access-control-request-method': 'POST' },
    });

    for (const response of [read, preflight]) {
      expect(Object.keys(response.headers).join()).not.toContain('access-control');
    }
  });
});

describe('the session cookie', () => {
  // With a live session in the stub, a request carrying every cookie except
  // this one still has to be refused, or the guard is reading the wrong name.
  // It also pins the early return for an absent token: hashing `undefined`
  // throws, so without it this is a 500 rather than a 401.
  it('is the only cookie that counts', async () => {
    const response = await get(start().app, '/api/search?q=a', { cookie: 'other=1; another=2' });

    expect(response.statusCode).toBe(401);
  });

  it('is found among others', async () => {
    const response = await get(start().app, '/api/search?q=a', {
      cookie: `other=1; ${SESSION_COOKIE}=a-token; another=2`,
    });

    expect(response.statusCode).not.toBe(401);
  });
});
