import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

// The router's plugin in vite.config.ts writes this file when Vitest starts, and the
// pipeline starts from what is committed. On a laptop a new route may still be open.
it.runIf(process.env.CI)('routeTree.gen.ts is committed as the routes make it', () => {
  const changes = execFileSync('git', ['diff', '--stat', '--', 'src/web/routeTree.gen.ts']);
  expect(changes.toString()).toBe('');
});
