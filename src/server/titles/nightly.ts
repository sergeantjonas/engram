import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.ts';
import type { CheckIn } from '../notify/check-in.ts';
import type { TmdbClient } from '../tmdb/client.ts';
import { backfillEpisodes } from './backfill-episodes.ts';
import { backfillMetadata } from './backfill-metadata.ts';

/** The slug of its check at healthchecks.io. */
export const BACKFILL_CHECK = 'engram-backfill';

export interface NightlyDeps {
  db: Database;
  tmdb: TmdbClient;
  /** Null without a key, and then the check goes quiet and alerts. Also where the site may not. */
  checkIn: CheckIn | null;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
}

/**
 * Fills in what the nightly library walk cannot: the episodes of each show that
 * nothing has been watched in, and the artwork and details of every title. All
 * of them and not only the new ones, because a show's status and its next air
 * date go stale, and this is what keeps them current.
 *
 * Harmless to do twice. It throws when TMDB failed on any title, so that a night
 * without TMDB does not look like a good one, and says so to healthchecks.io.
 */
export async function runBackfill(deps: NightlyDeps, stop: AbortSignal): Promise<void> {
  const { db, tmdb, checkIn, log } = deps;
  const problems: string[] = [];

  /** The second runs whatever the first did: one bad show holds back no artwork. */
  const part = async (name: string, run: () => Promise<{ name: string; failed?: string }[]>) => {
    try {
      const failed = (await run()).filter((result) => result.failed);
      for (const { name: title, failed: reason } of failed) {
        log.warn({ title, reason }, `${name} not filled from tmdb`);
      }
      if (failed.length > 0) problems.push(`${name} of ${failed.length} titles failed`);
    } catch (error) {
      if (stop.aborted) return;
      log.error({ err: error }, `the backfill of ${name} failed`);
      problems.push(`${name} stopped halfway`);
    }
  };

  await part('episodes', async () => {
    const shows = await backfillEpisodes(db, tmdb, { stop });
    const sum = (of: 'added' | 'unmatched') => shows.reduce((total, show) => total + show[of], 0);
    log.info(
      { shows: shows.length, added: sum('added'), unmatched: sum('unmatched') },
      'episodes backfilled',
    );
    return shows;
  });
  await part('details', async () => {
    const titles = await backfillMetadata(db, tmdb, { refresh: true, stop });
    log.info({ titles: titles.length }, 'details backfilled');
    return titles;
  });

  // Cut off: it runs again at the next start, and that run reports.
  if (stop.aborted) return;
  if (checkIn !== null && !(await checkIn(BACKFILL_CHECK, problems.length === 0, stop))) {
    log.warn('healthchecks.io did not hear how the backfill ended');
  }
  if (problems.length > 0) throw new Error(problems.join(', '));
}
