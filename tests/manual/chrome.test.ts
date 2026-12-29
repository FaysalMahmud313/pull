import { execFile, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import config from '../../app.config.json';
import { BrowserLink, registerWithChrome } from '../../src/main/browser';
import { cleanUp } from '../integration/clean-up';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const KEY = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${config.appId}`;
const LINK = 'https://example.com/from-chrome';
const isRegistered = () => promisify(execFile)('reg', ['query', KEY]).then(() => true, () => false);

interface Answer {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

it('works in the installed Chrome with an empty profile', async () => {
  expect(await isRegistered(), 'Pull is already connected to Chrome on this PC').toBe(false);
  const root = await mkdtemp(join(tmpdir(), 'pull-chrome-'));
  const folder = join(root, 'resources', 'browser');
  await mkdir(join(root, 'profile'));
  const path = '../../scripts/build-browser.mjs';
  const { buildBrowser } = (await import(path)) as { buildBrowser(options: object): Promise<string> };
  await buildBrowser({ outDir: folder, profile: join(root, 'profile') });
  const stranger = join(root, 'stranger');
  await cp(join(folder, 'extension'), stranger, { recursive: true });
  const manifest = JSON.parse(await readFile(join(stranger, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  delete manifest.key;
  await writeFile(join(stranger, 'manifest.json'), JSON.stringify(manifest));

  const links: string[] = [];
  const link = new BrowserLink(join(root, 'profile', 'browser-link.txt'), (sent) => links.push(sent));
  await link.set(true);
  await registerWithChrome(folder, true);
  const chrome = spawn(
    CHROME,
    ['--headless=new', '--no-first-run', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${join(root, 'chrome')}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const [, , , input, output] = chrome.stdio as unknown as [null, null, null, Writable, Readable];
  const waiting = new Map<number, (answer: Answer) => void>();
  let buffer = '';
  let count = 0;
  output.on('data', (data: Buffer) => {
    const parts = (buffer + data.toString()).split('\0');
    buffer = parts.pop()!;
    for (const part of parts) {
      const answer = JSON.parse(part) as Answer;
      if (answer.id !== undefined) waiting.get(answer.id)?.(answer);
    }
  });
  const call = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Record<string, any>>((done, fail) => {
      const id = ++count;
      const limit = setTimeout(() => fail(new Error(`${method} did not answer`)), 10_000);
      waiting.set(id, ({ result, error }) => {
        clearTimeout(limit);
        return error ? fail(new Error(`${method}: ${error.message}`)) : done(result!);
      });
      input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });

  try {
    console.log((await call('Browser.getVersion')).product);
    const tryFrom = async (extension: string) => {
      const { id } = await call('Extensions.loadUnpacked', { path: extension });
      let worker: { targetId: string } | undefined;
      for (let k = 0; k < 50 && !worker; k++) {
        const { targetInfos } = await call('Target.getTargets');
        worker = targetInfos.find((target: { type: string; url: string }) => target.type === 'service_worker' && target.url.includes(id));
        if (!worker) await new Promise((done) => setTimeout(done, 100));
      }
      const { sessionId } = await call('Target.attachToTarget', { targetId: worker!.targetId, flatten: true });
      const ask = async (expression: string) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
      for (let k = 0; k < 50 && (await ask('typeof send + self.serviceWorker?.state')) !== 'functionactivated'; k++) await new Promise((done) => setTimeout(done, 100));
      const expression = `(async () => {
        await send(${JSON.stringify(LINK)});
        const { permissions, origins } = await chrome.permissions.getAll();
        return { permissions: permissions.sort(), origins, title: await chrome.action.getTitle({}), badge: await chrome.action.getBadgeText({}) };
      })()`;
      return { id, ...(await ask(expression)) };
    };
    const own = await tryFrom(join(folder, 'extension'));
    console.log(own);
    expect(own).toMatchObject({ id: config.extension.id, permissions: ['activeTab', 'contextMenus', 'nativeMessaging'], origins: [], badge: '✓' });
    expect(links).toEqual([LINK]);
    const other = await tryFrom(stranger);
    console.log(other);
    expect(other.id).not.toBe(config.extension.id);
    expect(other.badge).toBe('!');
    expect(links).toEqual([LINK]);
  } finally {
    await call('Browser.close').catch(() => undefined);
    await registerWithChrome(folder, false);
    await link.set(false);
    await cleanUp(root);
  }
  expect(await isRegistered()).toBe(false);
}, 60_000);
