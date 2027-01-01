import type { Server } from '@vyoh/server';
import { daily, repeat } from '@vyoh/server/jobs';
import { decideScheduledAlerts } from './alerts/check.ts';
import { deliverAlerts } from './alerts/deliver.ts';
import type { Failures, TautulliStatus } from './alerts/outage.ts';
import { checkPlays, type PlaySignals } from './alerts/outage-watch.ts';
import type { Database } from './db/client.ts';
import { jobs } from './db/schema.ts';
import type { CheckIn } from './notify/check-in.ts';
import type { NotifyClient } from './notify/client.ts';
import { runBackfill } from './titles/nightly.ts';
import type { TmdbClient } from './tmdb/client.ts';

export interface BackgroundDeps {
  db: Database;
  /** Null without a key, and then there is no backfill. */
  tmdb: TmdbClient | null;
  /** Null without a hub: alerts are decided and wait. */
  notify: NotifyClient | null;
  checkIn: CheckIn | null;
  signals: PlaySignals;
  webOrigin: string;
  /** Null leaves the watch out. */
  tautulliStatus: ((stop?: AbortSignal) => Promise<TautulliStatus>) | null;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * What the API does by itself. It starts once the server listens, so a test
 * that only injects requests starts none of it, and neither does the container
 * that tries a new version: it would send messages and write that it checked.
 */
export function registerBackgroundWork(app: Server, deps: BackgroundDeps): void {
  const { db, tmdb, notify, checkIn, signals, webOrigin, tautulliStatus } = deps;
  const { log } = app;

  app.register(
    repeat({
      name: 'the alert check',
      pause: 60 * MINUTE,
      do: async () => {
        const written = await decideScheduledAlerts(db, new Date());
        if (written.length > 0) log.info({ written }, 'scheduled alerts decided');
      },
    }),
  );

  if (notify === null) {
    log.warn('no notify hub configured: alerts are decided and held');
  } else {
    app.register(
      repeat({
        name: 'the alert delivery',
        pause: 15 * SECOND,
        needsSecrets: true,
        do: async (stop) => {
          await deliverAlerts(db, notify, webOrigin, log, stop);
        },
      }),
    );
  }

  if (tmdb === null) {
    log.warn('no TMDB_API_KEY: nothing is backfilled');
  } else {
    if (checkIn === null) log.warn('no HC_PING_KEY: nobody hears how the backfill ends');
    app.register(
      daily(db, jobs, {
        // Pulse will know it by this name.
        name: 'backfill',
        // An hour after the walk of the media server, which adds titles in bulk.
        // One that comes later is picked up the next night.
        at: '05:30',
        zone: 'Europe/Brussels',
        needsSecrets: true,
        do: (stop) => runBackfill({ db, tmdb, checkIn, log }, stop),
      }),
    );
  }

  if (tautulliStatus === null) return;
  let failures: Failures | null = null;
  app.register(
    repeat({
      name: 'the outage check',
      pause: 5 * MINUTE,
      needsSecrets: true,
      do: async (stop) => {
        const watch = { db, notify, signals, log, status: tautulliStatus };
        failures = await checkPlays(watch, failures, new Date(), stop);
      },
    }),
  );
}
