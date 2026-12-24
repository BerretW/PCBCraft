import { expect, test } from './fixtures';

test('web installer confirms origin and requires GitHub credentials before first login', async ({ page, baseURL }) => {
  await page.goto('/');
  await expect(page.getByText(baseURL!, { exact: true })).toBeVisible();
  const next = page.getByRole('button', { name: 'Pokračovat' });
  await expect(next).toBeDisabled();
  await page.getByLabel('Potvrzuji adresu instalace').check();
  await next.click();
  await expect(page.getByText(baseURL + '/auth/github/callback', { exact: true })).toBeVisible();
  await page.getByLabel('GitHub Client ID').fill('fixture-client');
  await next.click();
  await expect(page.getByLabel('GitHub Client Secret')).toBeFocused();
  await page.getByLabel('GitHub Client Secret').fill('example-oauth-fixture');
  await next.click();
  await page.getByLabel('Jméno').fill('Správce');
  await page.getByLabel('E-mail').fill('admin@example.test');
  await page.getByLabel('Heslo').fill('example-password-for-test');
  await page.getByRole('button', { name: 'Dokončit instalaci' }).click();
  await expect(page.getByRole('button', { name: 'Odhlásit' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Odhlásit' })).toBeVisible();
});
