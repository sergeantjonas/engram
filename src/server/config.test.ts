import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig, loadDatabaseUrl } from './config.ts';
import { LIVE } from './settings.ts';

const base = {
  DATABASE_URL: 'postgres://engram:engram@localhost:55432/engram',
  WEBHOOK_SECRET: 'a-secret-of-at-least-16-chars',
  GITHUB_OAUTH_CLIENT_ID: 'Ov23liexample',
  GITHUB_OAUTH_CLIENT_SECRET: 'a-client-secret',
  OAUTH_STATE_SECRET: 'b'.repeat(64),
};

describe('loadConfig', () => {
  it('accepts a complete environment', () => {
    const config = loadConfig({ ...base });
    expect(config.WEBHOOK_SECRET).toBe(base.WEBHOOK_SECRET);
  });

  // This API is publicly reachable so the media stack can post webhooks to it;
  // starting without a secret would leave the watch history open to anyone.
  it('refuses to start without a webhook secret', () => {
    const { WEBHOOK_SECRET: _omitted, ...withoutSecret } = base;
    expect(() => loadConfig(withoutSecret)).toThrow(/WEBHOOK_SECRET/);
  });

  it('refuses a webhook secret short enough to guess', () => {
    expect(() => loadConfig({ ...base, WEBHOOK_SECRET: 'short' })).toThrow(/at least 16/);
  });

  // Compose passes an empty string for a variable it defaults, and the API has
  // to boot on a box that has not set up the library walk yet.
  it('reads an empty ingest secret and server as unset', () => {
    const config = loadConfig({ ...base, INGEST_SECRET: '', PLEX_SERVER_ID: '' });
    expect(config.INGEST_SECRET).toBeUndefined();
    expect(config.PLEX_SERVER_ID).toBeUndefined();
  });

  it('refuses an ingest secret short enough to guess', () => {
    expect(() => loadConfig({ ...base, INGEST_SECRET: 'short' })).toThrow(/at least 16/);
  });

  it('refuses a server that is not named by its machineIdentifier', () => {
    expect(() => loadConfig({ ...base, PLEX_SERVER_ID: 'it is a secret to everyone' })).toThrow(
      /machineIdentifier/,
    );
  });

  it('refuses a secret that the notify hub would refuse, and reads an empty one as unset', () => {
    expect(() => loadConfig({ ...base, NOTIFY_SECRET: 'short' })).toThrow(/at least 32/);
    expect(loadConfig({ ...base, NOTIFY_SECRET: '' }).NOTIFY_SECRET).toBeUndefined();
  });

  // The whole arc is unbuildable without these, and a 500 on the first login
  // attempt is a worse way to find that out than a process that will not start.
  it('refuses to start without the credentials the login flow needs', () => {
    for (const key of [
      'GITHUB_OAUTH_CLIENT_ID',
      'GITHUB_OAUTH_CLIENT_SECRET',
      'OAUTH_STATE_SECRET',
      // Literal types, so the destructure below knows these are keys of `base`
      // rather than any string.
    ] as const) {
      const { [key]: _omitted, ...without } = base;
      expect(() => loadConfig(without), key).toThrow(new RegExp(key));
    }
  });

  it('refuses a state secret short enough to brute force', () => {
    expect(() => loadConfig({ ...base, OAUTH_STATE_SECRET: 'b'.repeat(63) })).toThrow(
      /at least 64/,
    );
  });

  // The image sets NODE_ENV. What the environment still says about the site is
  // from before the settings were in the code, and counts for nothing.
  it('has the settings of the live site in the image, and needs no id for its sign-in', () => {
    const { GITHUB_OAUTH_CLIENT_ID: _omitted, ...secrets } = base;
    const config = loadConfig({
      ...secrets,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://elsewhere.example',
    });
    expect(config).toMatchObject({
      WEB_ORIGIN: 'https://engram-next.vyoh.gg',
      GITHUB_OAUTH_CLIENT_ID: expect.stringMatching(/^Ov23/),
    });
  });

  // With only one of the two changed, a sign-in would end on another site.
  it('comes back from a sign-in to the address that the platform has', () => {
    const project = readFileSync('platform.jsonc', 'utf8');
    const address = /^\s*"address": "([^"]+)"/m.exec(project)?.[1];
    expect(LIVE.WEB_ORIGIN).toBe(`https://${address}`);
  });

  it('has those of a laptop everywhere else', () => {
    expect(loadConfig({ ...base })).toMatchObject({
      WEB_ORIGIN: 'http://localhost:2011',
      GITHUB_OAUTH_CLIENT_ID: base.GITHUB_OAUTH_CLIENT_ID,
    });
  });

  // `platform contract` and `pnpm dev` start the app with the examples alone.
  it('needs no id for the sign-in where the secrets are examples', () => {
    const { GITHUB_OAUTH_CLIENT_ID: _omitted, ...secrets } = base;
    const config = loadConfig({ ...secrets, EXAMPLE_SECRETS: 'true' });
    expect(config.GITHUB_OAUTH_CLIENT_ID).toBe('example');
  });

  it('never echoes secret values in validation errors', () => {
    const secret = 'super-secret-value-here';
    try {
      loadConfig({
        WEBHOOK_SECRET: secret,
        OAUTH_STATE_SECRET: secret,
        GITHUB_OAUTH_CLIENT_SECRET: secret,
      });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});

describe('loadDatabaseUrl', () => {
  // `db:migrate` and `import:plex` read nothing else, and a fresh deploy should
  // not have to register an OAuth app before it can create its tables.
  it('reads the database without the credentials the login flow needs', () => {
    expect(loadDatabaseUrl({ DATABASE_URL: base.DATABASE_URL })).toBe(base.DATABASE_URL);
  });

  it('still refuses to run with no database at all', () => {
    expect(() => loadDatabaseUrl({})).toThrow(/DATABASE_URL/);
  });
});
