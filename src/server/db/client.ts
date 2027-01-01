import type { Database as DatabaseOf } from '@vyoh/server/database';
import { defineRelations } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

export type Database = DatabaseOf<typeof schema>;

/**
 * The database for a script that runs once and exits, and for the tests. The
 * server's own comes from `openDatabase`, which ends a query after 5 seconds.
 */
export function createDatabase(url: string): { db: Database; pool: Pool } {
  // A Postgres that never answers would otherwise be waited for without end.
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 30_000 });
  // When Postgres restarts, its idle connections report an error here, and one
  // that nobody listens to ends the process. The next query opens a new one.
  pool.on('error', () => {});

  return { db: drizzle({ client: pool, relations: defineRelations(schema) }) as Database, pool };
}
