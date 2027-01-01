import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { TestProject } from 'vitest/node';
import { createDatabase } from './client.ts';

declare module 'vitest' {
  interface ProvidedContext {
    databaseUrl: string;
  }
}

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

/**
 * Starts a Postgres for the tests that need a real one, with every migration
 * and no data, and removes it after the run. It has no time zone set, so it
 * runs in UTC and not in the viewer's zone.
 */
export default async function start(project: TestProject) {
  const container = docker(
    ...['run', '--detach', '--rm', '--publish', '127.0.0.1::5432'],
    ...['--tmpfs', '/var/lib/postgresql', '--env', 'POSTGRES_PASSWORD=test'],
    ...['postgres:18-alpine', '-c', 'fsync=off'],
  );
  const stop = () => {
    docker('rm', '--force', '--volumes', container);
  };
  try {
    const port = docker('port', container, '5432').split(':').at(-1);
    const url = `postgres://postgres:test@127.0.0.1:${port}/postgres`;
    const { db, pool } = createDatabase(url);
    for (let left = 100; ; left -= 1) {
      try {
        await db.execute(sql`select 1`);
        break;
      } catch (error) {
        if (left === 0) throw error;
        await sleep(200);
      }
    }
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    });
    await pool.end();
    project.provide('databaseUrl', url);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
