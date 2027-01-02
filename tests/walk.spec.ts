import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const MB = 1024 * 1024;
const secret = /"INGEST_SECRET": "([^"]+)"/.exec(readFileSync('platform.jsonc', 'utf8'))?.[1];

/** A library walk of `size` bytes or a little more, of a server that is not ours. */
function walkOf(size: number) {
  const item = {
    ratingKey: '1',
    title: 'A made-up film',
    year: 2001,
    guid: 'plex://movie/made-up',
    summary: 'x'.repeat(1000),
  };
  const items = Array.from({ length: Math.ceil(size / JSON.stringify(item).length) }, () => item);
  return {
    server: 'made-up',
    machineIdentifier: 'f'.repeat(40),
    summary: { items: items.length },
    sections: [{ key: '2', type: 'movie', title: 'Films', items }],
  };
}

// The server takes 1 MB when a route says nothing, and a real walk is about 3.
test('a library walk of 4 MB arrives', async ({ request }) => {
  const data = JSON.stringify(walkOf(4 * MB));
  expect(data.length).toBeGreaterThanOrEqual(4 * MB);

  const response = await request.post('/api/ingest/plex-library', {
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    data,
  });

  // It says this only after reading all of it, and stores nothing.
  expect(await response.json()).toMatchObject({ error: 'wrong_server' });
  expect(response.status()).toBe(422);
});
