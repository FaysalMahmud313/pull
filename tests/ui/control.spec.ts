import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { toolProcesses } from '../integration/processes';
import { expect, test } from './fixture';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

const FIELD = 'Video or file link';

test.setTimeout(90_000);

async function begin(page: Page, link: string) {
  await page.getByLabel(FIELD).fill(link);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: / found$/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /^Download/ }).first().click();
  await expect(page.getByLabel(FIELD)).toHaveValue('');
}

const look = (page: Page) => page.locator('.scene');
const panel = (page: Page) => page.locator('.main-panel');
const amount = async (page: Page) => Number(await page.locator('[data-part="amount"]').textContent());

test('downloads a file, pauses, closes, opens and continues', async ({ launch, site, saveFolder }) => {
  const first = await launch();
  await first.page.getByLabel(FIELD).fill(site.link('/big.zip'));
  await first.page.keyboard.press('Enter');
  await expect(first.page.getByRole('group', { name: 'Archive found' })).toContainText('big.zip', { timeout: 20_000 });
  await expect(first.page.getByRole('radio', { name: '1080p' })).toHaveCount(0);
  await first.page.getByRole('button', { name: 'Download, 9.0 MB' }).click();
  await expect(look(first.page)).toHaveAttribute('data-look', 'active', { timeout: 20_000 });
  await expect.poll(() => amount(first.page), { timeout: 20_000 }).toBeGreaterThan(2);
  await panel(first.page).getByRole('button', { name: 'Pause' }).click();
  await expect(look(first.page)).toHaveAttribute('data-look', 'paused');
  await expect(panel(first.page)).toContainText('Paused, ');
  const before = await amount(first.page);
  await first.app.close();

  const { page } = await launch();
  await expect(look(page)).toHaveAttribute('data-look', 'paused');
  expect(await amount(page)).toBeGreaterThanOrEqual(before);
  await panel(page).getByRole('button', { name: 'Resume' }).click();
  await expect(look(page)).toHaveAttribute('data-look', 'done', { timeout: 30_000 });
  expect((await stat(join(saveFolder, 'Archives', 'big.zip'))).size).toBe(9_000_000);
  await expect(page.locator('[data-part="amount"]')).toHaveText('9.0');
  await expect(panel(page).getByRole('button', { name: 'Download again' })).toBeVisible();
});

const profileOf = (app: ElectronApplication) => app.evaluate(({ app: electron }) => electron.getPath('userData'));

test('leaves no tool running after closing', async ({ launch, site, saveFolder }) => {
  const { app, page } = await launch();
  const profile = await profileOf(app);
  await begin(page, site.link('/slow-film'));
  await begin(page, site.link('/huge.zip'));
  await expect(page.locator('.row').getByText(/MB\/s/)).toHaveCount(2, { timeout: 30_000 });
  expect((await toolProcesses(profile)) + (await toolProcesses(saveFolder))).toBeGreaterThan(0);
  await app.close();
  expect((await toolProcesses(profile)) + (await toolProcesses(saveFolder))).toBe(0);
});

test('recovers after a crash and ends what was left running', async ({ launch, site, saveFolder }) => {
  const first = await launch();
  const profile = await profileOf(first.app);
  await begin(first.page, site.link('/huge.zip'));
  await expect(look(first.page)).toHaveAttribute('data-look', 'active', { timeout: 20_000 });
  await expect.poll(() => amount(first.page), { timeout: 20_000 }).toBeGreaterThan(2);
  await expect.poll(() => readFile(join(profile, 'Local State'), 'utf8').catch(() => ''), { timeout: 20_000 }).toContain('encrypted_key');
  process.kill(await first.app.evaluate(() => process.pid), 'SIGKILL');
  await expect.poll(() => toolProcesses(profile), { timeout: 15_000 }).toBe(0);
  const { page } = await launch();
  await expect(look(page)).toHaveAttribute('data-look', 'done', { timeout: 40_000 });
  expect(await readdir(saveFolder)).toEqual(['Archives']);
  expect((await stat(join(saveFolder, 'Archives', 'huge.zip'))).size).toBe(30_000_000);
});

test('stays smooth with three downloads running', async ({ page, site }) => {
  for (const path of ['/huge.zip', '/big.zip', '/slow.mp4']) await begin(page, site.link(path));
  await expect(page.locator('.row').getByText(/MB\/s/)).toHaveCount(3, { timeout: 30_000 });
  const gaps = await page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const found: number[] = [];
        let last = performance.now();
        const frame = (now: number) => {
          found.push(now - last);
          last = now;
          if (found.length < 180) requestAnimationFrame(frame);
          else done(found.slice(1).sort((a, b) => a - b));
        };
        requestAnimationFrame(frame);
      }),
  );
  const [middle, most, longest] = [0.5, 0.95, 1].map((share) => gaps[Math.ceil(gaps.length * share) - 1]!);
  console.log(`frames: middle ${middle!.toFixed(1)} ms, 95% ${most!.toFixed(1)} ms, longest ${longest!.toFixed(1)} ms`);
  expect(most).toBeLessThan(50);
  expect(longest).toBeLessThan(250);
});

test('runs two together, pauses all and resumes all', async ({ page, site }) => {
  await begin(page, site.link('/big.zip'));
  await begin(page, site.link('/other.zip'));
  await expect(page.getByRole('button', { name: /^Pause .*zip/ })).toHaveCount(2, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Pause all' }).click();
  await expect(page.getByRole('button', { name: /^Resume .*zip/ })).toHaveCount(2);
  await expect(page.locator('.total-speed')).toHaveText('0.0 MB/s');
  await page.getByRole('button', { name: 'Resume all' }).click();
  await expect(page.locator('.row').getByText(/^Finished/)).toHaveCount(2, { timeout: 40_000 });
});

test('explains a failure, shows details and tries again', async ({ app, page, site }) => {
  await app.evaluate(({ clipboard }) => {
    const state = globalThis as Record<string, unknown>;
    clipboard.writeText = (async (text: string) => void (state.copied = text)) as typeof clipboard.writeText;
  });
  site.files['/late.zip'] = { data: Buffer.from('PK\x03\x04 hello') };
  await page.getByLabel(FIELD).fill(site.link('/late.zip'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Archive found' })).toBeVisible({ timeout: 20_000 });
  const file = site.files['/late.zip']!;
  delete site.files['/late.zip'];
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('This file no longer exists at this link.', { timeout: 20_000 });
  await panel(page).getByText('Show details').click();
  await expect(panel(page).locator('pre')).toHaveText('Request: status 404');
  await panel(page).getByRole('button', { name: 'Copy' }).click();
  expect(await app.evaluate(() => (globalThis as Record<string, unknown>).copied)).toBe('Request: status 404');
  await expect(page.locator('.scene')).toHaveCount(1);
  site.files['/late.zip'] = file;
  await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(look(page)).toHaveAttribute('data-look', 'done', { timeout: 20_000 });
});

test('offers Open only for safe files and warns about programs', async ({ app, page, site, saveFolder }) => {
  await app.evaluate(({ shell }) => {
    const state = globalThis as unknown as { opened: string[] };
    state.opened = [];
    shell.openPath = async (path) => {
      state.opened.push(path);
      return '';
    };
  });
  const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
  await begin(page, site.link('/report.pdf'));
  await panel(page).getByRole('button', { name: 'Open', exact: true }).click({ timeout: 20_000 });
  await expect.poll(opened).toEqual([join(saveFolder, 'Documents', 'report.pdf')]);
  await page.getByLabel(FIELD).fill(site.link('/setup.exe'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'File found' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('alert')).toContainText('can run commands');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('can run commands', { timeout: 20_000 });
  await expect(page.locator('.scene')).toHaveCount(1);
  await expect(panel(page).getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: 'Show in folder' })).toBeVisible();
  expect(await opened()).toHaveLength(1);
});

test('asks before moving a file to the Recycle Bin', async ({ app, page, site, saveFolder }) => {
  const answer = (response: number) =>
    app.evaluate(({ dialog, shell }, value) => {
      dialog.showMessageBox = (async () => ({ response: value, checkboxChecked: false })) as typeof dialog.showMessageBox;
      shell.trashItem = async () => undefined;
    }, response);
  await begin(page, site.link('/report.pdf'));
  const button = page.getByRole('button', { name: 'Move report.pdf to the Recycle Bin' });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await answer(1);
  await button.click();
  await page.waitForTimeout(500);
  await expect(button).toBeVisible();
  await answer(0);
  await button.click();
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  expect(await readdir(join(saveFolder, 'Documents'))).toEqual(['report.pdf']);
});

const setting = (page: Page, name: string) => page.getByRole('switch', { name });

test('keeps settings, and works with the keyboard', async ({ launch }) => {
  const first = await launch();
  const { page } = first;
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(setting(page, 'Offer copied links')).not.toBeChecked();
  await expect(setting(page, 'Keep running when I close the window')).not.toBeChecked();
  await expect(setting(page, 'Save history')).toBeChecked();
  await setting(page, 'Sort into folders').press('Space');
  await expect(setting(page, 'Sort into folders')).not.toBeChecked();
  await page.getByLabel('Downloads at once').selectOption('5');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  await page.getByLabel('Speed limit').press('Home');
  await expect(page.getByText('0.5 MB/s')).toBeVisible();
  await first.app.close();
  const second = await launch();
  await expect(second.page.getByText('0.5 MB/s')).toBeVisible();
  await second.page.getByRole('button', { name: 'Settings' }).click();
  await expect(setting(second.page, 'Sort into folders')).not.toBeChecked();
  await expect(second.page.getByLabel('Downloads at once')).toHaveValue('5');
  await expect(second.page.getByText(/^yt-dlp \d{4}/)).toBeVisible();
  await expect(second.page.getByText(`Pull ${version}`)).toBeVisible();
});

const choose = (app: ElectronApplication, folder: string) =>
  app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as unknown as typeof dialog.showOpenDialog;
  }, folder);

test('accepts only sensible save folders', async ({ app, page, saveFolder }) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(saveFolder)).toBeVisible();
  for (const [folder, message] of [
    ['C:\\', 'Choose a folder, not a whole disk.'],
    ['C:\\Windows\\System32', 'Windows and apps use this folder.'],
    ['C:\\Program Files', 'Windows and apps use this folder.'],
    [join(saveFolder, 'missing'), 'Pull cannot save to this folder.'],
  ] as const) {
    await choose(app, folder);
    await dialog.getByRole('button', { name: 'Change' }).click();
    await expect(dialog.getByRole('alert')).toContainText(message);
    await expect(dialog.getByText(saveFolder)).toBeVisible();
  }
  await choose(app, join(saveFolder, '..'));
  await dialog.getByRole('button', { name: 'Change' }).click();
  await expect(dialog.getByRole('alert')).toBeEmpty();
  await expect(dialog.getByText(saveFolder)).toHaveCount(0);
});

test('looks at the clipboard only while allowed, and never starts by itself', async ({ app, page, site }) => {
  await app.evaluate(({ clipboard }) => {
    const state = globalThis as unknown as { copied: string; marked: boolean; reads: number };
    Object.assign(state, { copied: 'https://before.example/', marked: false, reads: 0 });
    clipboard.has = (async () => state.marked) as unknown as typeof clipboard.has;
    clipboard.readText = (async () => {
      state.reads += 1;
      return state.copied;
    }) as unknown as typeof clipboard.readText;
  });
  const copy = (text: string, marked = false) =>
    app.evaluate((_electron, value) => void Object.assign(globalThis, value), { copied: text, marked });
  const reads = () => app.evaluate(() => (globalThis as unknown as { reads: number }).reads);
  const offer = page.getByRole('group', { name: 'Copied link' });
  await page.waitForTimeout(1500);
  expect(await reads()).toBe(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await setting(page, 'Offer copied links').click();
  await expect(setting(page, 'Offer copied links')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect.poll(reads).toBeGreaterThan(1);
  await expect(offer).toHaveCount(0);
  await copy('my secret password');
  await page.waitForTimeout(1300);
  await copy('https://hidden.example/', true);
  await page.waitForTimeout(1300);
  await expect(offer).toHaveCount(0);
  await copy(site.link('/report.pdf'));
  await expect(offer).toContainText('/report.pdf', { timeout: 5000 });
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  await offer.getByRole('button', { name: 'Check it' }).click();
  await expect(page.getByRole('group', { name: 'Document found' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  await expect(offer).toHaveCount(0);
});

test('stays near the clock only when asked', async ({ app, page }) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  await setting(page, 'Keep running when I close the window').click();
  await expect(setting(page, 'Keep running when I close the window')).toBeChecked();
  const visible = await app.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    window.close();
    await new Promise((done) => setTimeout(done, 300));
    return { exists: !window.isDestroyed(), shown: window.isVisible() };
  });
  expect(visible).toEqual({ exists: true, shown: false });
});

test('clears finished downloads and keeps the files', async ({ page, site, saveFolder }) => {
  await begin(page, site.link('/report.pdf'));
  await expect(look(page)).toHaveAttribute('data-look', 'done', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Clear history' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  expect(await readdir(join(saveFolder, 'Documents'))).toEqual(['report.pdf']);
});

test('takes links from Chrome only while allowed, and never starts by itself', async ({ app, page, site }) => {
  const record = join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'browser-link.txt');
  const send = async (link: string) => {
    const [name, password] = (await readFile(record, 'utf8')).split(' ');
    return new Promise<string>((done, fail) => {
      const socket = connect(`\\\\.\\pipe\\${name}`, () => socket.write(`${password} ${JSON.stringify({ type: 'link', link })}\n`));
      socket.once('data', (data) => done(data.toString().trim()));
      socket.once('error', fail);
    });
  };
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(setting(page, 'Chrome button')).not.toBeChecked();
  expect(existsSync(record)).toBe(false);
  await setting(page, 'Chrome button').click();
  await expect.poll(() => existsSync(record) && readFileSync(record, 'utf8').length).toBeGreaterThan(90);
  await expect(page.getByRole('button', { name: 'Copy folder path' })).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize());
  expect(await send('file:///C:/Windows/win.ini')).toBe('refused');
  expect(await send(site.link('/report.pdf'))).toBe('ok');
  await expect(page.getByRole('group', { name: 'Document found' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByText('Your downloads will appear here.')).toBeVisible();
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMinimized())).toBe(false);
  await page.getByRole('button', { name: 'Settings' }).click();
  await setting(page, 'Chrome button').click();
  await expect.poll(() => existsSync(record)).toBe(false);
});

test('asks before links that are not secure or private, and stops when told to', async ({ app, page, site }) => {
  const asked = () => app.evaluate(() => (globalThis as unknown as { asked: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }[] }).asked);
  const answer = (value: number) => app.evaluate((_electron, wanted) => void Object.assign(globalThis, { answer: wanted }), value);
  const found = page.getByRole('group', { name: / found$/ });
  const check = async (link: string) => {
    await page.getByLabel(FIELD).fill(link);
    await page.keyboard.press('Enter');
  };
  await answer(1);
  await check(site.link('/report.pdf'));
  await expect.poll(async () => (await asked()).length).toBe(1);
  await expect(page.getByRole('button', { name: 'Check link' })).toBeVisible();
  await expect(found).toHaveCount(0);
  await check(site.link('/report.pdf').replace('media.test', 'isp.test'));
  await expect.poll(async () => (await asked()).length).toBe(2);
  await expect(found).toHaveCount(0);
  await check(site.link('/report.pdf').replace('media.test', 'inside.test'));
  await expect(page.getByRole('alert')).toContainText('Pull blocked it');
  await answer(0);
  await check(site.link('/report.pdf'));
  await expect(found).toBeVisible({ timeout: 20_000 });
  const questions = await asked();
  expect(questions).toHaveLength(3);
  expect(questions[0]).toMatchObject({ message: 'This link is not secure. Download anyway?', buttons: ['Continue', 'Cancel'], defaultId: 1, cancelId: 1 });
  expect(questions[1]!.message).toBe('Download from this private server?');
  expect(questions[1]!.detail).toContain('isp.test (127.0.0.2) is a private server');
  expect(questions[1]!.detail).toContain('not encrypted');
});
