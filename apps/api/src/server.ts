import { start } from '@vyoh/server';
import { readTautulliStatus } from './alerts/outage-watch.js';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createGithubClient } from './github/client.js';
import { createCheckIn } from './notify/check-in.js';
import { createNotifyClient } from './notify/client.js';
import { NOTIFY_ORIGIN, TAUTULLI_STATUS_URL } from './settings.js';
import { createTmdbClient } from './tmdb/client.js';

// Away from 3000, which every other Node project on a laptop also wants. It is
// in the callback address of the OAuth app, so moving it is not free.
process.env.PORT ||= '2012';

const config = loadConfig();

await start(
  buildApp({
    config,
    tmdb: config.TMDB_API_KEY ? createTmdbClient({ apiKey: config.TMDB_API_KEY }) : null,
    github: createGithubClient({
      clientId: config.GITHUB_OAUTH_CLIENT_ID,
      clientSecret: config.GITHUB_OAUTH_CLIENT_SECRET,
    }),
    notify: config.NOTIFY_SECRET
      ? createNotifyClient({ origin: NOTIFY_ORIGIN, secret: config.NOTIFY_SECRET })
      : null,
    checkIn: config.HC_PING_KEY ? createCheckIn({ key: config.HC_PING_KEY }) : null,
    tautulliStatus: (stop) => readTautulliStatus(TAUTULLI_STATUS_URL, undefined, stop),
  }),
);
