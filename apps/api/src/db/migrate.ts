import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadDatabaseUrl } from '../config.js';
import { createDatabase } from './client.js';

const { db, pool } = createDatabase(loadDatabaseUrl());

await migrate(db, {
  migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
});
await pool.end();

console.log('migrations applied');
