import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TautulliStatus } from './alerts/outage.js';
import { githubStub, testConfig } from './app.fixture.js';
import { type AppDeps, buildApp } from './app.js';
import { sessionDb } from './auth/session.fixture.js';

let app: ReturnType<typeof buildApp> | undefined;

function build(over: Partial<AppDeps> = {}) {
  const stub = sessionDb();
  const post = vi.fn(async () => ({ outcome: 'taken' as const, duplicate: false }));
  const tautulliStatus = vi.fn(async (): Promise<TautulliStatus> => 'connected');
  const execute = vi.spyOn(stub.db, 'execute');
  app = buildApp({
    config: testConfig,
    db: stub.db,
    tmdb: null,
    github: githubStub,
    notify: { post },
    tautulliStatus,
    ...over,
  });
  return { app, stub, tautulliStatus, execute };
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllEnvs();
});

describe('the background work', () => {
  it('starts when the server listens, and not before', async () => {
    const { app, tautulliStatus, execute } = build();
    await app.ready();
    expect(tautulliStatus).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();

    await app.listen({ port: 0 });
    // The alert check and the delivery each ask the database.
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(tautulliStatus).toHaveBeenCalledTimes(1);
  });

  it('stays off in the check of a new version', async () => {
    vi.stubEnv('DEPLOY_CHECK', 'true');
    const { app, tautulliStatus, execute } = build();
    await app.listen({ port: 0 });
    await app.inject('/health');

    expect(tautulliStatus).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('calls nobody with the example secrets', async () => {
    vi.stubEnv('EXAMPLE_SECRETS', 'true');
    const { app, stub, tautulliStatus, execute } = build({ tmdb: {} as never });
    // The backfill would begin by asking the table when it ran last.
    const select = vi.spyOn(stub.db, 'select');
    await app.listen({ port: 0 });
    // The alert check, which only reads and writes the database.
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));

    expect(tautulliStatus).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  // A stop cuts the question off, which reads as Tautulli being down.
  it('writes nothing down about a check that the stop cut off', async () => {
    const transaction = vi.fn();
    const tautulliStatus = vi.fn(
      (stop?: AbortSignal) =>
        new Promise<TautulliStatus>((resolve) =>
          stop?.addEventListener('abort', () => resolve('tautulli-down'), { once: true }),
        ),
    );
    const { app, stub } = build({ tautulliStatus });
    stub.db.transaction = transaction;
    await app.listen({ port: 0 });
    await app.close();

    expect(tautulliStatus).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('counts failed checks on, so that the third in a row is an outage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const tautulliStatus = vi.fn(async (): Promise<TautulliStatus> => 'plex-lost');
      const { app, stub } = build({ tautulliStatus });
      // No check and no outage on record.
      vi.spyOn(stub.db, 'select').mockImplementation((() => ({
        from: () => ({
          where: () => Object.assign(Promise.resolve([]), { orderBy: async () => [] }),
        }),
      })) as never);
      const outages = () =>
        stub.inserted.filter(({ values }) => JSON.stringify(values).includes('plex-lost'));
      await app.listen({ port: 0 });
      for (const time of [1, 2]) {
        await vi.waitFor(() => expect(stub.inserted).toHaveLength(time));
        expect(outages()).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(5 * 60_000);
      }
      await vi.waitFor(() => expect(outages()).toHaveLength(1));
      expect(tautulliStatus).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
