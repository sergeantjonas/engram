import { and, desc, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.js';
import { playOutages, playWatch } from '../db/schema.js';
import type { NotifyClient, NotifyMessage } from '../notify/client.js';
import {
  composeOutage,
  composeTokenRefused,
  type Failures,
  planOutage,
  type TautulliStatus,
} from './outage.js';

type Log = Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;

/**
 * What the webhook route notices between two checks, for the next one to act
 * on. In memory: a restart loses at most what came since the last check, five
 * minutes, and Tautulli repeats its token signal. A stop lost to a database
 * that is down shows as Engram being away once it is back.
 */
export interface PlaySignals {
  lostStopAt: Date | null;
  tokenRefusedAt: Date | null;
}

export const createPlaySignals = (): PlaySignals => ({ lostStopAt: null, tokenRefusedAt: null });

const TIMEOUT_MS = 10_000;

/** The one row of `play_watch`. */
const WATCH_ID = 1;

/**
 * Asks Tautulli whether it has Plex. The address takes no key and says nothing
 * else, so nothing secret travels.
 *
 * `connected` has to be true: Tautulli answers null until it first reached
 * Plex. Anything that is not its own answer, a proxy's error page or a sign-in
 * redirect included, reads as Tautulli being down.
 */
export async function readTautulliStatus(
  url: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<TautulliStatus> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json();
    if (!response.ok || typeof body !== 'object' || body === null) return 'tautulli-down';
    if (!('connected' in body)) return 'tautulli-down';
    return body.connected === true ? 'connected' : 'plex-lost';
  } catch {
    return 'tautulli-down';
  }
}

export interface OutageWatch {
  db: Database;
  /** Null without a hub: outages are recorded and wait for one. */
  notify: NotifyClient | null;
  signals: PlaySignals;
  log: Log;
  status: () => Promise<TautulliStatus>;
}

/** Posts one message. False when the hub does not have it and it is worth trying again. */
async function said(notify: NotifyClient, message: NotifyMessage, log: Log): Promise<boolean> {
  const outcome = await notify.post(message);
  if (outcome.outcome === 'unavailable') {
    // As in deliver.ts: a 401 is Engram's secret, which waiting will not fix.
    const level = outcome.status === 401 ? 'error' : 'warn';
    log[level]({ key: message.key, status: outcome.status }, 'notify hub unavailable, notice held');
    return false;
  }
  if (outcome.outcome === 'refused') {
    log.error(
      { key: message.key, status: outcome.status, reason: outcome.reason },
      'notify hub refused a notice',
    );
  } else {
    log.info({ key: message.key, duplicate: outcome.duplicate }, 'notice delivered');
  }
  return true;
}

/**
 * Says what is due about the outages on record: that one lasts, and that a
 * walk is due for the last one that ended. One walk covers every earlier one
 * too, so those are not named.
 */
async function sendNotices(watch: OutageWatch, now: Date): Promise<void> {
  const { db, notify, signals, log } = watch;
  if (notify === null) return;

  const refusedAt = signals.tokenRefusedAt;
  if (refusedAt !== null && (await said(notify, composeTokenRefused(refusedAt), log))) {
    signals.tokenRefusedAt = null;
  }

  const [ongoing] = await db.select().from(playOutages).where(isNull(playOutages.endedAt));
  const [ended] = await db
    .select()
    .from(playOutages)
    .where(and(isNotNull(playOutages.endedAt), isNull(playOutages.walkedAt)))
    .orderBy(desc(playOutages.endedAt));
  for (const outage of [ongoing, ended]) {
    if (outage === undefined) continue;
    const message = composeOutage(outage, now);
    if (message.key === outage.noticeKey) continue;
    if (await said(notify, message, log)) {
      await db
        .update(playOutages)
        .set({ noticeKey: message.key })
        .where(eq(playOutages.id, outage.id));
    }
  }
}

/** One check, and what it leads to. Returns the failures the next one counts on from. */
export async function checkPlays(
  watch: OutageWatch,
  failures: Failures | null,
  now: Date,
): Promise<Failures | null> {
  const { db, signals, log } = watch;
  // Before the wait below, so that it is never later than `now`: an outage that
  // ends before it starts is refused, and the whole check with it.
  const lostStopAt = signals.lostStopAt;
  const status = await watch.status();

  const [last] = await db.select().from(playWatch).where(eq(playWatch.id, WATCH_ID));
  const [ongoing] = await db.select().from(playOutages).where(isNull(playOutages.endedAt));
  const plan = planOutage({
    now,
    status,
    failures,
    checkedAt: last?.checkedAt ?? null,
    ongoing: ongoing !== undefined,
    lostStopAt,
  });

  await db.transaction(async (tx) => {
    await tx
      .insert(playWatch)
      .values({ id: WATCH_ID, checkedAt: now })
      .onConflictDoUpdate({ target: playWatch.id, set: { checkedAt: now } });
    if (plan.open.length > 0) {
      await tx.insert(playOutages).values(plan.open).onConflictDoNothing();
    }
    if (plan.ends) {
      await tx.update(playOutages).set({ endedAt: now }).where(isNull(playOutages.endedAt));
    }
  });
  // Only what this check has written down, not a stop lost while it ran.
  if (signals.lostStopAt === lostStopAt) signals.lostStopAt = null;

  for (const { reason, startedAt, endedAt } of plan.open) {
    log.warn({ reason, startedAt, endedAt }, 'plays may be missing');
  }
  if (plan.ends) log.info({ startedAt: ongoing?.startedAt }, 'tautulli has plex again');

  // Apart from the check, which is written down by now and has to be counted.
  await sendNotices(watch, now).catch((error: unknown) =>
    log.error({ err: error }, 'outage notices failed'),
  );
  return plan.failures;
}

/**
 * A walk with the owner's plays has arrived, so nothing is missing any more
 * from an outage that was over when it began to read Plex. One that lasted
 * longer stays: the walk may have passed what came after.
 */
export async function settleOutages(db: Database, walkStartedAt: Date): Promise<number> {
  const settled = await db
    .update(playOutages)
    .set({ walkedAt: new Date() })
    .where(and(lte(playOutages.endedAt, walkStartedAt), isNull(playOutages.walkedAt)))
    .returning({ id: playOutages.id });
  return settled.length;
}

/**
 * Runs `checkPlays` at once and then every `intervalMs`, never two at once. At
 * once, because the first check after a start is the one that finds Engram was
 * away. A check that throws is logged and the next runs on schedule; when it
 * is the database that is gone, the gap it leaves reads as Engram being away.
 *
 * Returns what stops it, which waits for a check in flight.
 */
export function startOutageWatch(
  watch: OutageWatch,
  intervalMs = 5 * 60 * 1000,
): () => Promise<void> {
  let failures: Failures | null = null;
  let inFlight: Promise<void> | null = null;
  const pass = () => {
    if (inFlight !== null) return;
    inFlight = checkPlays(watch, failures, new Date())
      .then((counted) => {
        failures = counted;
      })
      .catch((error: unknown) => watch.log.error({ err: error }, 'outage check failed'))
      .finally(() => {
        inFlight = null;
      });
  };
  const timer = setInterval(pass, intervalMs);
  pass();
  return async () => {
    clearInterval(timer);
    await inFlight;
  };
}
