import { configDefaults, defineConfig } from 'vitest/config';

const POSTGRES_TESTS = 'apps/api/src/db/postgres.test.ts';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['apps/api/src/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, POSTGRES_TESTS],
          env: { LOG_LEVEL: 'fatal' },
        },
      },
      // On a real Postgres, which the fixture starts in Docker.
      {
        test: {
          name: 'postgres',
          include: [POSTGRES_TESTS],
          env: { LOG_LEVEL: 'fatal' },
          globalSetup: ['apps/api/src/db/postgres.fixture.ts'],
        },
      },
      { test: { name: 'tools', include: ['tools/*.test.mjs'] } },
      // Brings its own environment (happy-dom) and Vite plugins from its config.
      'apps/web',
    ],
  },
});
