import type { Server } from '@vyoh/server';
import type { Config } from '../config.ts';
import type { Database } from '../db/client.ts';
import { parseCookieHeader, SESSION_COOKIE } from './cookies.ts';
import { resolveOwner } from './store.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * Whether this request carries the owner's session.
     *
     * Resolved once, ahead of every route, because the open reads below are not
     * the same answer for both callers: the owner sees excluded titles and the
     * notes they wrote, and a stranger sees the record without them.
     */
    isOwner: boolean;
  }
}

/**
 * Everything reachable without a session, keyed by method and route pattern,
 * without the `/api` in front.
 *
 * The auth routes because they are how a
 * session comes to exist, is asked about, and ends. The two title reads because
 * the record is meant to be readable: what watching happened is the thing this
 * project exists to keep, and keeping it behind a login makes it a diary rather
 * than a record. Being outside the gate is not the same as being unchecked —
 * each of those handlers still varies on who is asking.
 *
 * The method is part of the key, which is the whole shape of the change: `GET
 * /titles` is open and `POST /titles` is not, and nothing else about the wall
 * distinguishes them.
 *
 * The Tautulli receiver is on it: it authenticates with a shared secret in
 * its own handler because it has no session to present. Sonarr and Radarr
 * will join it the same way, and are not an
 * exception to being authenticated: Tautulli and Sonarr have no browser and no
 * cookie jar, so they present `WEBHOOK_SECRET` instead of a session.
 */
const OPEN_ROUTES = new Set([
  'GET /auth/github/login',
  'GET /auth/github/callback',
  // Both answer for a caller who has no session, which is why they are here
  // rather than behind the gate. Their handlers say why.
  'GET /auth/me',
  'POST /auth/logout',
  // The record. Every other read — TMDB search above all, which spends the
  // owner's key and exists only to feed the add screen — stays behind the gate.
  'GET /titles',
  'GET /titles/:id',
  // The rest of a title's feed; the detail already carries its first page.
  'GET /titles/:id/activity',
  // Same reasoning as the two above, and it discloses nothing they do not:
  // what was watched and what comes after it is the record itself.
  'GET /next-up',
  // Every title's dated plays at once, which discloses nothing the feeds above
  // do not.
  'GET /history',
  // What is playing right now, which the owner chose to show: the title, the
  // episode and how far in, and nothing about the device or the viewer.
  'GET /now-watching',
  // Tautulli has no cookie jar, so its own shared secret is what
  // authenticates it — checked in the handler, not here. Open by method and
  // pattern together, so nothing else about /webhooks is opened with it.
  'POST /webhooks/tautulli',
  // Sonarr, on the same secret and for the same reason.
  'POST /webhooks/sonarr',
  // The nightly library walk, from the Bytesized slot. Its own secret,
  // checked by the route before the body is read.
  'POST /ingest/plex-library',
]);

/**
 * Resolves who is asking, and gates everything the answer does not open.
 *
 * Global with an opt-in list, which is the opposite of how `vyoh.gg` applies
 * the same guard — and deliberately so. That site annotates the owner routes,
 * so forgetting an annotation there leaks a page; here, forgetting an entry
 * locks a route rather than opening it. The failure mode should be the
 * recoverable one, and it stays that way now that the list has reads on it: a
 * write can never be opened by omission, because omission closes.
 *
 * Registered before the routes so it runs ahead of them. It holds for the
 * plugin it is called in, so `/health` is outside it.
 *
 * A session does not say that the owner meant a change: the browser adds the
 * cookie to one from any page under `vyoh.gg`. `@vyoh/server` refuses those
 * before this runs, unless a route sets `fromOtherSites`, and none here may.
 */
export function registerOwnerGuard(app: Server, db: Database, config: Config): void {
  app.decorateRequest('isOwner', false);

  app.addHook('onRequest', async (request, reply) => {
    // HEAD is GET without the body, and Fastify registers one for every GET
    // route on its own. Keyed literally, `HEAD /titles` would answer 401.
    const method = request.method === 'HEAD' ? 'GET' : request.method;

    // The registered pattern rather than the path, so that `/titles/:id` is one
    // entry instead of one per id, and a query string is not mistaken for part
    // of what is open. Every pattern in this plugin starts with its prefix.
    const route = `${method} ${(request.routeOptions.url ?? '').slice(app.prefix.length)}`;

    // Resolved even for an open route, and before the open check rather than
    // after: a failure to read the session must not quietly serve the owner the
    // stranger's narrower answer. If this throws, the request is a 500.
    const token = parseCookieHeader(request.headers.cookie)[SESSION_COOKIE];
    request.isOwner = await resolveOwner(db, token, config.OWNER_GITHUB_USER_ID, new Date());

    if (request.isOwner || OPEN_ROUTES.has(route)) return;

    return reply.code(401).send({ error: 'unauthorized', message: 'an owner session is required' });
  });
}
