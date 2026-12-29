import { expect, test } from './fixture';

const FIELD = 'Video or file link';

test('starts empty and honest', async ({ app, page }) => {
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  await expect(page.getByText('Only download content you have permission to save.')).toBeVisible();
  await expect(page.getByText('0.0 MB/s')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause all' })).toBeDisabled();
  await expect(page.getByLabel(FIELD)).toBeFocused();
  const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle());
  expect(title).toBe('Pull (test build)');
});

test('explains a bad link under the field', async ({ page }) => {
  await page.getByLabel(FIELD).fill('not a link');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('This link contains a space. Paste one complete link.');
  await page.getByLabel(FIELD).fill('https://');
  await expect(page.getByRole('alert')).toBeEmpty();
  await page.getByRole('button', { name: 'Check link' }).click();
  await expect(page.getByRole('alert')).toHaveText('This does not look like a complete link.');
});

test('refuses several pasted links instead of joining them', async ({ page }) => {
  await page.getByLabel(FIELD).evaluate((field) => {
    const data = new DataTransfer();
    data.setData('text', 'https://a.example/\nhttps://b.example/');
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toHaveText('Paste one link at a time.');
  await expect(page.getByLabel(FIELD)).toHaveValue('');
});

test('works with the keyboard', async ({ page }) => {
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: '1080p' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '720p' })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Check link' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Nothing is downloading.')).toBeVisible();
});

test('fits the smallest window', async ({ app, page }) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(420, 600));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(420);
  const overflow = await page.evaluate(() => {
    const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement;
    const list = document.querySelector('.list')!.getBoundingClientRect();
    return { x: scrollWidth - clientWidth, y: scrollHeight - clientHeight, list: list.height };
  });
  expect(overflow.x).toBeLessThanOrEqual(0);
  expect(overflow.y).toBeLessThanOrEqual(0);
  expect(overflow.list).toBeGreaterThan(40);
});

test('follows light and dark mode', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await background()).toBe('rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe('rgb(31, 31, 31)');
});
