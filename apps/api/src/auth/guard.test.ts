import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { githubStub, testConfig, WEB_ORIGIN } from '../app.fixture.js';
import { buildApp } from '../app.js';
import type { Database } from '../db/client.js';
import { SESSION_COOKIE } from './cookies.js';
import { type StubbedSession, sessionDb, signedIn } from './session.fixture.js';
import { SESSION_EXTEND_AFTER_MS, SESSION_TTL_MS } from './session.js';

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
    const server = start(null).app;

    expect((await get(server, '/health')).statusCode).toBe(200);
    expect((await get(server, '/ready')).statusCode).toBe(200);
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

  // The guard is registered once for each, and the callers move one by one.
  it('holds on the old paths, without /api, as well', async () => {
    const server = start(null).app;

    expect((await get(server, '/titles')).statusCode).toBe(200);
    expect((await server.inject({ method: 'POST', url: '/titles' })).statusCode).toBe(401);
    expect((await get(server, '/search?q=a')).statusCode).toBe(401);
    expect((await get(start().app, '/search?q=a', signedIn)).statusCode).toBe(503);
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

describe('cross-origin', () => {
  it('lets the SPA send its cookie', async () => {
    const response = await get(start().app, '/api/titles', { origin: WEB_ORIGIN });

    expect(response.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  // A wildcard is incompatible with credentials, so the allowlist is the only
  // thing standing between another origin and the owner's cookie.
  it('allows nobody else', async () => {
    // Shares a prefix with the allowed origin, so a `startsWith` compare would
    // let it through where the exact one does not.
    const response = await get(start().app, '/api/titles', {
      origin: `${WEB_ORIGIN}.evil.example`,
    });

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    // Set on the miss too, or moving it inside the origin check — the
    // cache-poisoning bug — would go unnoticed.
    expect(response.headers.vary).toContain('Origin');
  });

  // A cache keyed on the path alone would hand one origin's allow header to
  // another.
  it('varies on the origin whether or not it matched', async () => {
    const allowed = await get(start().app, '/api/titles', { origin: WEB_ORIGIN });

    expect(allowed.headers.vary).toContain('Origin');
  });

  // The browser adds the cookie to a change from any page under vyoh.gg, so
  // the session alone does not say that the owner meant it.
  it.each(['/api/titles', '/titles'])(
    'takes a change on %s from the SPA and from no other page',
    async (url) => {
      const post = async (headers: Record<string, string>) =>
        (
          await start().app.inject({
            method: 'POST',
            url,
            payload: {},
            headers: { ...signedIn, ...headers },
          })
        ).statusCode;

      // 503: past the guard, and there is no TMDB key.
      expect(await post({ origin: WEB_ORIGIN, 'sec-fetch-site': 'same-site' })).toBe(503);
      // A webhook and the walk are no browser, and send neither.
      expect(await post({})).toBe(503);
      expect(await post({ origin: 'https://a.vyoh.gg', 'sec-fetch-site': 'same-site' })).toBe(403);
      expect(await post({ origin: 'null' })).toBe(403);
      expect(await post({ 'sec-fetch-site': 'cross-site' })).toBe(403);
    },
  );

  // A preflight has no route of its own, so an unanswered one is a 404 and
  // every credentialed request fails before the real one is sent.
  it('answers a preflight rather than letting it 404', async () => {
    const response = await start(null).app.inject({
      method: 'OPTIONS',
      url: '/api/titles',
      headers: { origin: WEB_ORIGIN, 'access-control-request-method': 'POST' },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-methods']).toContain('POST');
    expect(response.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
  });

  // A preflight carries no cookies by design; gating it would 401 every
  // request the SPA ever makes.
  it('answers a preflight without a session', async () => {
    const response = await start(null).app.inject({
      method: 'OPTIONS',
      url: '/api/titles',
      headers: { origin: WEB_ORIGIN },
    });

    expect(response.statusCode).toBe(204);
  });

  // Otherwise the browser reports an opaque CORS failure and the real reason —
  // that the session has gone — never reaches the SPA.
  it('puts the headers on a 401 too', async () => {
    const response = await get(start(null).app, '/api/search?q=a', { origin: WEB_ORIGIN });

    expect(response.statusCode).toBe(401);
    expect(response.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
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
