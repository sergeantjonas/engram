import { sql } from 'drizzle-orm';

/**
 * Today where the viewer is, for raw SQL. Not `current_date`, which is the day
 * in the zone Postgres runs in: in UTC that is still yesterday until one or two
 * in the morning.
 */
export const today = sql`(now() at time zone 'Europe/Brussels')::date`;
