import type { Server } from '@vyoh/server';
import type { Database } from '../db/client.ts';
import { nowWatching } from '../live/now-watching.ts';
import type { LiveSessions } from '../live/sessions.ts';

export function registerNowWatchingRoutes(app: Server, db: Database, live: LiveSessions): void {
  app.get('/now-watching', async () => ({ nowWatching: await nowWatching(db, live) }));
}
