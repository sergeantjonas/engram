import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { TautulliStatus } from './alerts/outage.ts';
import { createPlaySignals, type PlaySignals } from './alerts/outage-watch.ts';
import { registerOwnerGuard } from './auth/guard.ts';
import { registerBackgroundWork } from './background.ts';
import type { Config } from './config.ts';
import type { Database } from './db/client.ts';
import * as schema from './db/schema.ts';
import { loadDeps } from './deps.ts';
import type { GithubClient } from './github/client.ts';
import { createLiveSessions, type LiveSessions } from './live/sessions.ts';
import type { CheckIn } from './notify/check-in.ts';
import type { NotifyClient } from './notify/client.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerEpisodeRoutes } from './routes/episodes.ts';
import { registerExportRoutes } from './routes/export.ts';
import { registerIngestRoutes } from './routes/ingest.ts';
import { registerNowWatchingRoutes } from './routes/now-watching.ts';
import { registerSearchRoutes } from './routes/search.ts';
import { registerTitleRoutes } from './routes/titles.ts';
import { registerWatchEventRoutes } from './routes/watch-events.ts';
import { registerWebhookRoutes } from './routes/webhooks.ts';
import type { TmdbClient } from './tmdb/client.ts';

export interface AppDeps {
  config: Config;
  /** Left out, the app opens the one of `DATABASE_URL` and closes it again. */
  db?: Database;
  /**
   * Null when `TMDB_API_KEY` is unset. The API still boots and serves
   * everything that does not need TMDB, and the routes that do say so.
   */
  tmdb: TmdbClient | null;
  /** Never null: its credentials are required configuration, checked at boot. */
  github: GithubClient;
  /** Null without a hub, and then alerts are decided and held. */
  notify?: NotifyClient | null;
  /** Tells healthchecks.io how the backfill ended. Null without a key, or where the site may not. */
  checkIn?: CheckIn | null;
  /** Asks whether Tautulli has Plex. Null, and nobody watches that. */
  tautulliStatus?: ((stop?: AbortSignal) => Promise<TautulliStatus>) | null;
  /**
   * What is playing. Held in memory for the life of the app, so each app
   * starts with nothing live; a test that needs the clock passes its own.
   */
  live?: LiveSessions;
  /** What the webhooks leave for the outage check. */
  signals?: PlaySignals;
}

/**
 * Assembles the app from its dependencies rather than reaching for module-scope
 * singletons, so a test can hand it a stub and drive routes through
 * `app.inject()` without a database, a network or an open port. Without them it
 * takes those of the site, which is how the server and `platform contract` call it.
 */
export function buildApp(given: AppOptions | (AppOptions & AppDeps) = {}): Server {
  const {
    config,
    db: givenDb,
    tmdb,
    github,
    notify = null,
    checkIn = null,
    tautulliStatus = null,
    live = createLiveSessions(),
    signals = createPlaySignals(),
    ...options
  } = 'config' in given ? given : { ...loadDeps(), ...given };
  const app = createServer({
    name: 'engram',
    toJsonSchema: (part) => z.toJSONSchema(part, { io: 'input' }),
    ...options,
  });
  const db = givenDb ?? openDatabase(app, schema);

  const api = async (routes: Server): Promise<void> => {
    // Before every route, so nothing can be registered outside it by accident.
    registerOwnerGuard(routes, db, config);

    routes.register(
      async (auth: Server) => {
        registerAuthRoutes(auth, db, config, github);
        // Only a route has the serializer below, and a callback address with a
        // slash too many still brings a code.
        auth.all('/auth/*', async (_request, reply) => reply.callNotFound());
      },
      { logSerializers: { req: withoutQuery } },
    );
    registerEpisodeRoutes(routes, db);
    registerExportRoutes(routes, db);
    registerIngestRoutes(routes, config, db);
    registerNowWatchingRoutes(routes, db, live);
    registerSearchRoutes(routes, db, tmdb);
    registerTitleRoutes(routes, db, tmdb);
    registerWatchEventRoutes(routes, db);
    registerWebhookRoutes(routes, config, db, live, signals, tmdb);
  };
  app.register(api, { prefix: '/api' });
  // A sign-in that comes back without /api, as when nginx or the OAuth app still
  // has the old address. It is a 404, and its code stays out of the log too.
  app.register(
    async (old: Server) => {
      // Not `callNotFound`, which answers a GET outside /api with the page.
      old.all('/auth/*', async (_request, reply) =>
        reply
          .code(404)
          .header('cache-control', 'no-store')
          .type('text/plain; charset=utf-8')
          .send('Not found\n'),
      );
    },
    { logSerializers: { req: withoutQuery } },
  );

  registerBackgroundWork(app, {
    db,
    tmdb,
    notify,
    checkIn,
    signals,
    webOrigin: config.WEB_ORIGIN,
    tautulliStatus,
  });

  return app;
}

/**
 * What the log says about a sign-in request. GitHub's answer carries a live
 * authorisation code and the signed state after the `?`, and a log is the one
 * place where a short-lived secret outlives its exchange.
 */
const withoutQuery = ((request: FastifyRequest) => ({
  method: request.method,
  url: request.url.split('?', 1)[0],
  host: request.headers.host ?? '',
  // Fastify's types only know a serializer that returns a string. Pino takes any value.
})) as unknown as (request: FastifyRequest) => string;
