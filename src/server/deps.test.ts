import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDeps } from './deps.ts';

/** Every secret that the live site has, so that none of them is why something stays off. */
const SECRETS = {
  GITHUB_OAUTH_CLIENT_SECRET: 'a-client-secret',
  OAUTH_STATE_SECRET: 'b'.repeat(64),
  WEBHOOK_SECRET: 'a-secret-of-at-least-16-chars',
  INGEST_SECRET: 'another-secret-of-16-chars',
  PLEX_SERVER_ID: 'a'.repeat(40),
  TMDB_API_KEY: 'a-key',
  NOTIFY_SECRET: 'c'.repeat(32),
  HC_PING_KEY: 'a-ping-key',
};

function depsWith(env: Record<string, string>) {
  for (const [name, value] of Object.entries({ ...SECRETS, ...env })) vi.stubEnv(name, value);
  return loadDeps();
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('loadDeps', () => {
  it('sends no alert and no report from the image, whatever secrets it has', () => {
    const deps = depsWith({ NODE_ENV: 'production' });
    expect(deps.notify).toBeNull();
    expect(deps.checkIn).toBeNull();
    // The backfill goes on.
    expect(deps.tmdb).not.toBeNull();
  });

  it('sends both where the site may, once their secrets are there', () => {
    const local = { NODE_ENV: 'test', GITHUB_OAUTH_CLIENT_ID: 'Ov23liexample' };
    const deps = depsWith(local);
    expect(deps.notify).not.toBeNull();
    expect(deps.checkIn).not.toBeNull();

    const without = depsWith({ ...local, NOTIFY_SECRET: '', HC_PING_KEY: '' });
    expect(without.notify).toBeNull();
    expect(without.checkIn).toBeNull();
  });
});
