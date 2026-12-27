import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

export type Database = ReturnType<typeof createDatabase>['db'];

export function createDatabase(url: string) {
  const pool = new Pool({
    connectionString: url,
    max: 10,
    // One stays open, so the first request after a quiet spell does not have to
    // sign in to Postgres first. The others close after ten seconds.
    min: 1,
    // For a server that does not answer, and for a turn when all ten are busy.
    // Without it both are waited for without end.
    connectionTimeoutMillis: 30_000,
    // Notices a connection that died without a word, which would otherwise hold
    // the next query for minutes.
    keepAlive: true,
    keepAliveInitialDelayMillis: 60_000,
  });
  // When Postgres restarts, its idle connections report an error here, and one
  // that nobody listens to ends the process. The next query opens a new one.
  pool.on('error', () => {});

  return { db: drizzle({ client: pool }), pool };
}
