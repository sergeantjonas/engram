import { createServer, type Server } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { TautulliStatus } from './alerts/outage.js';
import { createPlaySignals, type PlaySignals } from './alerts/outage-watch.js';
import { registerOwnerGuard } from './auth/guard.js';
import { registerBackgroundWork } from './background.js';
import type { Config } from './config.js';
import type { Database } from './db/client.js';
import * as schema from './db/schema.js';
import type { GithubClient } from './github/client.js';
import { createLiveSessions, type LiveSessions } from './live/sessions.js';
import type { CheckIn } from './notify/check-in.js';
import type { NotifyClient } from './notify/client.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerEpisodeRoutes } from './routes/episodes.js';
import { registerExportRoutes } from './routes/export.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerNowWatchingRoutes } from './routes/now-watching.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerTitleRoutes } from './routes/titles.js';
import { registerWatchEventRoutes } from './routes/watch-events.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import type { TmdbClient } from './tmdb/client.js';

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
  /** Tells healthchecks.io how the backfill ended. Null without a key. */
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
 * `app.inject()` without a database, a network or an open port.
 */
export function buildApp({
  config,
  db: givenDb,
  tmdb,
  github,
  notify = null,
  checkIn = null,
  tautulliStatus = null,
  live = createLiveSessions(),
  signals = createPlaySignals(),
}: AppDeps): Server {
  const app = createServer({
    name: 'engram',
    toJsonSchema: (part) => z.toJSONSchema(part, { io: 'input' }),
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
  // The paths that Tautulli, Sonarr, the walk, GitHub and the page still ask
  // for. They go once nginx passes them on to the ones above.
  app.register(api);
  // Pulse asks for this one, and goes over to /health before the old paths go.
  app.register(async (old: Server) => {
    old.get('/ready', { logLevel: 'warn' }, async (_request, reply) => {
      const { statusCode } = await app.inject('/health');
      return reply.code(statusCode).send({ status: statusCode === 200 ? 'ok' : 'degraded' });
    });
  });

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
