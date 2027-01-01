import { afterEach, describe, expect, it, vi } from 'vitest';
import { githubStub, testConfig } from './app.fixture.ts';
import { buildApp } from './app.ts';
import { sessionDb } from './auth/session.fixture.ts';

afterEach(() => vi.unstubAllEnvs());

/** Everything that the log says while `ask` runs. */
async function logged(urls: string[]): Promise<string> {
  vi.stubEnv('LOG_LEVEL', 'info');
  const app = buildApp({
    config: testConfig,
    db: sessionDb().db,
    tmdb: null,
    github: githubStub,
    // With both there is nothing to warn about at the start.
    notify: { post: async () => ({ outcome: 'taken', duplicate: false }) },
    tautulliStatus: async () => 'connected',
  });
  // The server makes its own logger, and pino keeps where it writes under a symbol.
  const key = Object.getOwnPropertySymbols(app.log).find((s) => s.description === 'pino.stream');
  if (!key) throw new Error('pino has no stream');
  const lines: string[] = [];
  const log = app.log as unknown as Record<symbol, { write: (line: string) => void }>;
  log[key] = { write: (line) => lines.push(line) };
  for (const url of urls) await app.inject(url);
  await app.close();
  return lines.join('');
}

describe('the log', () => {
  it('leaves the code and the state of a sign-in out', async () => {
    const log = await logged([
      '/api/auth/github/callback?code=a-live-code&state=a-signed-state',
      '/auth/github/callback?code=a-live-code&state=a-signed-state',
      // No route of the sign-in, as when the address is set wrong at GitHub.
      '/api/auth/github/callback/?code=a-live-code&state=a-signed-state',
      '/api/titles?sort=name',
    ]);

    expect(log).toContain('"url":"/api/auth/github/callback"');
    expect(log).not.toContain('a-live-code');
    expect(log).not.toContain('a-signed-state');
    // The rest is logged whole.
    expect(log).toContain('/api/titles?sort=name');
  });
});

describe('the app without given dependencies', () => {
  const examples = {
    WEBHOOK_SECRET: 'x'.repeat(16),
    GITHUB_OAUTH_CLIENT_SECRET: 'example',
    OAUTH_STATE_SECRET: 'b'.repeat(64),
    EXAMPLE_SECRETS: 'true',
    DATABASE_URL: '',
  };
  const stub = (env: Record<string, string>) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  };

  // `platform contract` does this to read the routes.
  it('starts with the examples of the secrets and no database', async () => {
    stub(examples);
    const beforeRoutes = vi.fn();
    const app = buildApp({ logger: false, beforeRoutes });
    await app.ready();
    expect(beforeRoutes).toHaveBeenCalledOnce();
    expect(app.hasRoute({ method: 'GET', url: '/api/titles' })).toBe(true);
    await app.close();
  });

  it('refuses to start without a database url in the image', () => {
    stub({ ...examples, NODE_ENV: 'production' });
    expect(() => buildApp({ logger: false })).toThrow(/DATABASE_URL/);
  });
});
