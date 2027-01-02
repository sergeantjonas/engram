import { expect, test } from '@playwright/test';

// On an empty database, so these show that the page and the API find each other.
// What the page does with data is in src/web/app.test.tsx.

test('the wall, the year and a reload on either work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.getByText('Nothing on record yet.')).toBeVisible();

  await page.goto('/year');
  await expect(page.getByRole('main')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a title that is not on record says so', async ({ page }) => {
  const answer = page.waitForResponse('**/api/titles/7b0c3a52-6d0f-4a7e-9f0e-2f4f5c0a1b11');
  await page.goto('/titles/7b0c3a52-6d0f-4a7e-9f0e-2f4f5c0a1b11');
  expect((await answer).status()).toBe(404);
  await expect(page.getByRole('main')).not.toBeEmpty();
});

test('signing in starts on the same address', async ({ page }) => {
  await page.goto('/login');
  const link = page.getByRole('link', { name: 'Continue with GitHub' });
  await expect(link).toHaveAttribute('href', /^\/api\/auth\/github\/login\?next=/);
});

test('a change without a session is refused', async ({ request }) => {
  const response = await request.post('/api/titles', { data: {} });
  expect(response.status()).toBe(401);
});
