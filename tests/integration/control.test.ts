import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from './clean-up';
import { fileSite, sampleBytes } from './file-site';
import { closeAll, openPull, type Options } from './kit';
import { toolProcesses } from './processes';
import { inspectMedia, makeMedia, mediaSite } from './media';
import { webServer, type TestServer } from './servers';

let base = '';
let slow: TestServer;
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-control-'));
  const media = join(base, 'media');
  await mkdir(media);
  await makeMedia(media);
  slow = await webServer(mediaSite(media, { bytesPerSecond: 1_000_000 }));
}, 60_000);
afterAll(async () => {
  await closeAll();
  await slow?.close();
  await cleanUp(base);
}, 30_000);

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function files(name: string, bytesPerSecond: number, options: Options = {}) {
  const site = fileSite({ '/a.bin': { data: sampleBytes(900_000), bytesPerSecond } });
  const server = await webServer(site.handler);
  return { server, open: () => openPull(base, name, () => server.port, options) };
}

describe.concurrent('control', () => {
  it('pauses a video, closes, opens and continues from the same point', async ({ expect }) => {
    const open = () => openPull(base, 'video-resume', () => slow.port);
    const first = await open();
    const { download } = await first.begin('/watch', 'best');
    await first.until('downloading');
    while (first.view()!.doneBytes < 3_000_000) await pause(50);
    first.downloads.pause(download);
    await first.close();
    expect(await toolProcesses(first.root)).toBe(0);
    const kept = first.view()!.doneBytes;
    const second = await open();
    expect(second.view()).toMatchObject({ state: 'paused', doneBytes: kept });
    second.downloads.resume(download);
    await second.until('downloading');
    expect(second.view()!.doneBytes).toBeGreaterThan(kept * 0.8);
    const done = await second.until('done');
    expect((await inspectMedia(join(second.root, 'Videos', done.name))).duration).toBeGreaterThan(5.5);
    await second.close();
  }, 110_000);

  it('goes on by itself when Pull was closed during a download', async ({ expect }) => {
    const { server, open } = await files('closed', 150_000);
    const first = await open();
    await first.begin('/a.bin', 'file');
    await first.until('downloading');
    await first.close();
    const second = await open();
    expect((await second.until('done')).doneBytes).toBe(900_000);
    await second.close();
    await server.close();
  }, 60_000);

  for (const path of ['/a.bin', '/watch']) it(`recovers when the internet goes away and comes back: ${path}`, async ({ expect }) => {
    let online = true;
    const { server } = await files(`offline-files`, 100_000);
    const target = path === '/watch' ? slow : server;
    const pull = await openPull(base, `offline-${path.replace(/\W/g, '')}`, () => target.port, {
      dialer: {
        resolve: async () => (online ? ['127.0.0.1'] : []),
        isAllowed: (address, port) => address === '127.0.0.1' && port === target.port,
      },
    });
    const { download } = await pull.begin(path, path === '/watch' ? 'best' : 'file');
    await pull.until('downloading');
    await pause(1000);
    online = false;
    (pull.filter as unknown as { sockets: Set<{ destroy(): void }> }).sockets.forEach((socket) => socket.destroy());
    await pull.until('reconnecting', { id: download });
    await pause(3000);
    expect(pull.view()!.state).toBe('reconnecting');
    online = true;
    await pull.until('done');
    expect(pull.view()!.error).toBeUndefined();
    await pull.close();
    await server.close();
  }, 110_000);

  it('runs only as many downloads as allowed, and pauses and resumes all', async ({ expect }) => {
    const { server, open } = await files('queue', 1_000_000, { simultaneous: 2 });
    const pull = await open();
    const ids: string[] = [];
    for (let k = 0; k < 4; k++) ids.push((await pull.begin('/a.bin', 'file')).download);
    expect(pull.downloads.list().filter(({ state }) => state === 'queued')).toHaveLength(2);
    pull.downloads.pauseAll();
    expect(pull.downloads.list().every(({ state }) => state === 'paused')).toBe(true);
    await expect.poll(() => pull.downloads.active, { timeout: 8000 }).toBe(0);
    let most = 0;
    const watch = setInterval(() => (most = Math.max(most, pull.downloads.active)), 10);
    pull.downloads.resumeAll();
    for (const id of ids) await pull.until('done', { id });
    clearInterval(watch);
    expect(most).toBe(2);
    const names = pull.downloads.list().map(({ name }) => name).sort();
    expect(names).toEqual(['a (2).bin', 'a (3).bin', 'a (4).bin', 'a.bin']);
    await pull.close();
    expect(await toolProcesses(pull.profile)).toBe(0);
    await server.close();
  }, 60_000);

  it('retries, downloads again, recycles and clears', async ({ expect }) => {
    const site = fileSite({ '/a.bin': { data: sampleBytes(500_000), bytesPerSecond: 200_000 } });
    const server = await webServer(site.handler);
    const pull = await openPull(base, 'actions', () => server.port);
    const { download } = await pull.begin('/a.bin', 'file');
    await pull.until('downloading');
    pull.downloads.pause(download);
    const file = site.files['/a.bin']!;
    delete site.files['/a.bin'];
    pull.downloads.resume(download);
    await pull.until('failed', { id: download });
    expect(pull.view()).toMatchObject({ error: 'This file no longer exists at this link.', hasDetails: true });
    expect(pull.downloads.details(download)).toBe('Request: status 404');
    site.files['/a.bin'] = { data: file.data };
    pull.downloads.resume(download);
    await pull.until('done');
    expect(pull.downloads.pause(download).ok).toBe(false);
    pull.downloads.again(download);
    expect((await pull.until('done')).name).toBe('a (2).bin');
    await pull.downloads.recycle(download);
    expect(pull.recycled).toEqual([join(pull.root, 'Other', 'a (2).bin')]);
    expect(pull.downloads.list()).toEqual([]);
    await pull.begin('/a.bin', 'file');
    await pull.until('done');
    await pull.downloads.clearHistory();
    expect(pull.downloads.list()).toEqual([]);
    expect((await readFile(join(pull.root, 'Other', 'a.bin'))).length).toBe(500_000);
    await pull.close();
    await server.close();
  }, 60_000);

  it('stores the list encrypted, and follows the history setting', async ({ expect }) => {
    const { server, open } = await files('history', 5_000_000);
    const first = await open();
    await first.begin('/a.bin', 'file');
    await first.until('done');
    await first.close();
    const stored = await readFile(join(first.profile, 'history.db'));
    for (const secret of ['media.test', 'a.bin', 'http:']) expect(stored.includes(secret)).toBe(false);
    const second = await open();
    expect(second.view()).toMatchObject({ state: 'done', name: 'a.bin' });
    second.settings.history = false;
    second.downloads.applyHistorySetting();
    await second.close();
    const third = await open();
    expect(third.downloads.list()).toEqual([]);
    await third.close();

    await writeFile(join(first.profile, 'history.db'), 'not a database, just some text that is long enough to be read');
    const fourth = await open();
    expect(fourth.store.damaged).toBe(true);
    await fourth.close();
    const plain = await openPull(base, 'history', () => server.port, { vault: null });
    await plain.begin('/a.bin', 'file');
    await plain.until('done');
    await plain.close();
    const last = await open();
    expect(last.downloads.list()).toEqual([]);
    await last.close();
    await server.close();
  }, 60_000);
});
