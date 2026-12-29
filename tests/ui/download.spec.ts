import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './fixture';

const FIELD = 'Video or file link';

test.setTimeout(90_000);

test('checks, offers real qualities, downloads and finishes', async ({ page, site, saveFolder }) => {
  await page.getByLabel(FIELD).fill(site.link('/film.mpd'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Checking' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Video found' })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('radio', { name: '4K' })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: '1080p' })).toBeChecked();
  await expect(page.getByRole('alert')).toContainText('not encrypted');
  await page.getByText('720p', { exact: true }).click();
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page.getByLabel(FIELD)).toHaveValue('');
  await expect(page.locator('.scene')).toHaveAttribute('data-look', 'done', { timeout: 60_000 });
  const files = await readdir(join(saveFolder, 'Videos'));
  expect(files).toHaveLength(1);
  const megabytes = (await stat(join(saveFolder, 'Videos', files[0]!))).size / 1_000_000;
  await expect(page.locator('[data-part="amount"]')).toHaveText(megabytes.toFixed(1));
  await expect(page.locator('.visually-hidden[role="status"]')).toContainText('finished');
  await expect(page.locator('.main-panel').getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Show in folder / })).toBeVisible();
  await page.getByRole('button', { name: /^Remove / }).click();
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  expect(await readdir(join(saveFolder, 'Videos'))).toEqual(files);
});

test('shows a hostile title as plain text', async ({ page, site }) => {
  await page.getByLabel(FIELD).fill(site.link('/watch'));
  await page.keyboard.press('Enter');
  const card = page.getByRole('group', { name: 'Video found' });
  await expect(card).toContainText('<img src=x onerror=alert(1)>', { timeout: 40_000 });
  await expect(card.locator('img')).toHaveCount(1);
  await expect(card.locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await page.keyboard.press('Enter');
  await expect(page.locator('.scene')).toHaveAttribute('data-look', 'done', { timeout: 60_000 });
});

test('explains blocked and unsupported links', async ({ page, site }) => {
  await page.getByLabel(FIELD).fill(site.link('/inside'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Pull blocked it', { timeout: 20_000 });
  await page.getByLabel(FIELD).fill(site.link('/nothing.zip'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).not.toContainText('Checking', { timeout: 40_000 });
  await expect(page.getByRole('alert')).toHaveClass(/error/);
  await expect(page.getByRole('button', { name: 'Check link' })).toBeVisible();
});

test('editing the link cancels the check', async ({ page, site }) => {
  await page.getByLabel(FIELD).fill(site.link('/film.mpd'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Checking' })).toBeVisible();
  await page.getByLabel(FIELD).fill('https://');
  await expect(page.getByRole('button', { name: 'Check link' })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByRole('group', { name: 'Video found' })).toHaveCount(0);
});
