import { testDatabase } from '@vyoh/platform/vitest';
import { configDefaults, defineConfig } from 'vitest/config';

const POSTGRES_TESTS = 'src/server/db/postgres.test.ts';
// `platform verify` sets EXAMPLE_SECRETS, with which the work in the background never
// starts. The suites that test that work have stubs for whatever it calls.
const env = { LOG_LEVEL: 'fatal', EXAMPLE_SECRETS: '' };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          include: ['src/{server,contract}/**/*.test.ts'],
          exclude: [...configDefaults.exclude, POSTGRES_TESTS],
          env,
        },
      },
      // On a real Postgres. Every other suite stubs the database.
      { test: { name: 'postgres', include: [POSTGRES_TESTS], env, ...testDatabase } },
      { test: { name: 'tools', include: ['tools/*.test.mjs'] } },
      {
        extends: './vite.config.ts',
        test: {
          name: 'web',
          environment: 'happy-dom',
          include: ['src/web/**/*.test.{ts,tsx}', 'tests/route-tree.test.ts'],
          setupFiles: ['src/web/test-setup.ts'],
        },
      },
    ],
  },
});
