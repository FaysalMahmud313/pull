import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from './fixture';

const API = [
  'submitLink',
  'cancelCheck',
  'startDownload',
  'pauseDownload',
  'resumeDownload',
  'downloadAgain',
  'removeDownload',
  'recycleFile',
  'openFile',
  'showInFolder',
  'pauseAll',
  'resumeAll',
  'readDetails',
  'copyDetails',
  'listDownloads',
  'onDownloadsChanged',
  'readStatus',
  'onStatusChanged',
  'changeSetting',
  'chooseFolder',
  'clearHistory',
  'updateVideoTool',
  'restoreVideoTool',
  'showLicences',
  'onLinkCopied',
  'onLinkSent',
  'copyExtensionFolder',
];

test('keeps the page isolated and sandboxed', async ({ app, page }) => {
  const settings = await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents as unknown as {
      getLastWebPreferences(): Record<string, unknown>;
    };
    return contents.getLastWebPreferences();
  });
  expect(settings).toMatchObject({
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
  });
  const developerTools = await app.evaluate(async ({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!;
    webContents.openDevTools({ mode: 'detach' });
    await new Promise((done) => setTimeout(done, 1000));
    return webContents.isDevToolsOpened();
  });
  expect(developerTools).toBe(false);
  const globals = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    api: Object.keys(window.pull).sort(),
    frozen: Object.isFrozen(window.pull),
  }));
  expect(globals).toEqual({ require: 'undefined', process: 'undefined', api: [...API].sort(), frozen: true });
});

test('rejects malformed messages', async ({ page }) => {
  const outcomes = await page.evaluate(async () => {
    const submit = window.pull.submitLink as (value: unknown) => Promise<unknown>;
    const start = window.pull.startDownload as (...values: unknown[]) => Promise<unknown>;
    const show = window.pull.showInFolder as (value: unknown) => Promise<unknown>;
    const change = window.pull.changeSetting as (value: unknown) => Promise<unknown>;
    const byId = ['pauseDownload', 'resumeDownload', 'downloadAgain', 'removeDownload', 'recycleFile', 'openFile', 'readDetails', 'copyDetails'] as const;
    const id = '00000000-0000-0000-0000-000000000000';
    const attempts = [
      ...[undefined, null, 5, {}, ['https://example.com'], 'a'.repeat(100_000)].map((value) => submit(value)),
      ...[[id, '--exec'], [id, undefined], ['../x', '1080p'], [{ id }, '1080p']].map((values) => start(...values)),
      ...byId.map((name) => (window.pull[name] as (value: unknown) => Promise<unknown>)('C:\\Windows\\win.ini')),
      ...[
        { name: 'folder', value: 'C:\\Windows' },
        { name: 'tray', value: 'yes' },
        { name: 'simultaneous', value: 999 },
        { name: '__proto__', value: true },
      ].map((value) => change(value)),
      ...['C:\\Windows\\win.ini', '', null, id.toUpperCase() + 'x'].map((value) => show(value)),
    ];
    return Promise.all(attempts.map((attempt) => attempt.then(() => 'accepted', () => 'rejected')));
  });
  expect(outcomes).toEqual(Array(26).fill('rejected'));
});

test('checks links again in the main process', async ({ page }) => {
  const statuses = await page.evaluate(() =>
    Promise.all(
      ['file:///C:/Windows/win.ini', 'https://a.example/\n--exec calc', 'https://user:pass@a.example/'].map(
        async (link) => (await window.pull.submitLink(link)).status,
      ),
    ),
  );
  expect(statuses).toEqual(['problem', 'problem', 'problem']);
});

test('ignores messages from a window it did not open', async ({ app, page }) => {
  await page.title();
  const outcome = await app.evaluate(async ({ BrowserWindow }, preload) => {
    const main = BrowserWindow.getAllWindows()[0]!;
    const other = new BrowserWindow({
      show: false,
      webPreferences: {
        preload,
        session: main.webContents.session,
        sandbox: true,
      },
    });
    await other.loadURL('app://pull/index.html');
    return other.webContents.executeJavaScript(
      "window.pull.submitLink('https://example.com').then(() => 'accepted', () => 'rejected')",
    ) as Promise<string>;
  }, resolve('out/test/preload.cjs'));
  expect(outcome).toBe('rejected');
});

test('blocks scripts, eval and injected markup', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const state = globalThis as Record<string, unknown>;
    const attempt = (action: () => void) => {
      try {
        action();
        return 'allowed';
      } catch {
        return 'blocked';
      }
    };
    const markup = attempt(() => {
      document.createElement('div').innerHTML = '<img src=x onerror="window.injected=1">';
    });
    const button = document.createElement('button');
    const handler = attempt(() => button.setAttribute('onclick', 'window.injected = 1'));
    document.body.append(button);
    button.click();
    button.remove();
    const script = document.createElement('script');
    const inline = attempt(() => {
      script.textContent = 'window.injected = 1';
      document.body.append(script);
    });
    await new Promise((done) => setTimeout(done, 100));
    return { markup, handler, inline, injected: state.injected ?? null };
  });
  expect(result).toEqual({
    markup: 'blocked',
    handler: 'blocked',
    inline: 'blocked',
    injected: null,
  });
});

test('blocks eval for scripts on the page', async ({ app, page }) => {
  await page.title();
  const outcome = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(
      "(() => { try { return String((0, eval)('1 + 1')); } catch (error) { return error.name; } })()",
    ),
  );
  expect(outcome).toBe('EvalError');
});

test('blocks network requests, navigation and new windows', async ({ app, page }) => {
  let hits = 0;
  const server = createServer((_request, response) => {
    hits += 1;
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.end('reached');
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const target = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    const result = await page.evaluate(async (url) => {
      const fetched = await fetch(url).then(() => 'allowed', () => 'blocked');
      const image = await new Promise((done) => {
        const element = new Image();
        element.onload = () => done('allowed');
        element.onerror = () => done('blocked');
        element.src = url;
      });
      const opened = window.open(url) === null ? 'blocked' : 'allowed';
      const frame = document.createElement('iframe');
      frame.src = url;
      document.body.append(frame);
      const link = document.createElement('a');
      link.href = url;
      document.body.append(link);
      link.click();
      await new Promise((done) => setTimeout(done, 500));
      frame.remove();
      link.remove();
      return { fetched, image, opened };
    }, target);
    expect(result).toEqual({ fetched: 'blocked', image: 'blocked', opened: 'blocked' });
    const direct = await app.evaluate(
      ({ BrowserWindow }, url) =>
        BrowserWindow.getAllWindows()[0]!.webContents.session.fetch(url).then(() => 'allowed', () => 'blocked'),
      target,
    );
    expect(direct).toBe('blocked');
    expect(page.url()).toBe('app://pull/index.html');
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
    expect(hits).toBe(0);
  } finally {
    server.close();
  }
});

test('refuses every permission', async ({ page }) => {
  const states = await page.evaluate(async () => {
    const names = ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read'];
    return Promise.all(
      names.map(async (name) => (await navigator.permissions.query({ name: name as PermissionName })).state),
    );
  });
  expect(new Set(states)).toEqual(new Set(['denied']));
});

test('does not include the animation page', async ({ app, page }) => {
  await page.title();
  const status = await app.evaluate(async ({ BrowserWindow }) => {
    const { session } = BrowserWindow.getAllWindows()[0]!.webContents;
    return (await session.fetch('app://pull/animation/index.html')).status;
  });
  expect(status).toBe(404);
});
