import { readTautulliStatus } from './alerts/outage-watch.ts';
import type { AppDeps } from './app.ts';
import { loadConfig } from './config.ts';
import { createGithubClient } from './github/client.ts';
import { createCheckIn } from './notify/check-in.ts';
import { createNotifyClient } from './notify/client.ts';
import { NOTIFY_ORIGIN, TAUTULLI_STATUS_URL } from './settings.ts';
import { createTmdbClient } from './tmdb/client.ts';

/** What the site runs with, from its settings and the secrets of the environment. */
export function loadDeps(): AppDeps {
  const config = loadConfig();
  return {
    config,
    tmdb: config.TMDB_API_KEY ? createTmdbClient({ apiKey: config.TMDB_API_KEY }) : null,
    github: createGithubClient({
      clientId: config.GITHUB_OAUTH_CLIENT_ID,
      clientSecret: config.GITHUB_OAUTH_CLIENT_SECRET,
    }),
    notify:
      config.SENDS && config.NOTIFY_SECRET
        ? createNotifyClient({ origin: NOTIFY_ORIGIN, secret: config.NOTIFY_SECRET })
        : null,
    checkIn: config.SENDS && config.HC_PING_KEY ? createCheckIn({ key: config.HC_PING_KEY }) : null,
    tautulliStatus: (stop) => readTautulliStatus(TAUTULLI_STATUS_URL, undefined, stop),
  };
}
