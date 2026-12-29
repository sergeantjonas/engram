import { OWNER_GITHUB_USER_ID } from './auth/session.fixture.js';
import type { Config } from './config.js';
import type { GithubClient } from './github/client.js';

export const WEB_ORIGIN = 'http://localhost:2011';

/** What `loadConfig` would have produced, for a test that drives `buildApp`. */
export const testConfig: Config = {
  DATABASE_URL: 'postgres://unused',
  PLEX_ACCOUNT_IDS: ['1'],
  TAUTULLI_USER_IDS: ['7597797'],
  WEBHOOK_SECRET: 'x'.repeat(16),
  INGEST_SECRET: 'i'.repeat(16),
  PLEX_SERVER_ID: 'a'.repeat(40),
  GITHUB_OAUTH_CLIENT_ID: 'Ov23liexample',
  GITHUB_OAUTH_CLIENT_SECRET: 'a-client-secret',
  OWNER_GITHUB_USER_ID,
  OAUTH_STATE_SECRET: 'b'.repeat(64),
  WEB_ORIGIN,
  SESSION_COOKIE_DOMAIN: undefined,
};

/** Enough of a client for `buildApp`; the suites that exercise it pass their own. */
export const githubStub: GithubClient = {
  authorizeUrl: () => 'https://github.test/authorize',
  exchangeCode: async () => ({ ok: false, reason: 'unused' }),
};
