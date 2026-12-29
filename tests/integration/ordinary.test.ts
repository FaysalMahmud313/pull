import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from './clean-up';
import { fileSite, hashOf, sampleBytes, type FileOptions } from './file-site';
import { closeAll, openPull } from './kit';
import { toolProcesses } from './processes';
import { webServer } from './servers';

let base = '';
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-files-'));
});
afterAll(async () => {
  await closeAll();
  await cleanUp(base);
}, 30_000);

async function setup(name: string, files: Record<string, FileOptions>) {
  const site = fileSite(files);
  const server = await webServer(site.handler);
  const open = () => openPull(base, name, () => server.port);
  return { ...site, server, open, pull: await open() };
}

const SIZE = 12_000_000;

describe.concurrent('ordinary files', () => {
  it('uses several connections and saves the exact file', async ({ expect }) => {
    const data = sampleBytes(SIZE);
    const { pull, requests, server } = await setup('ranges', {
      '/dl': { data, bytesPerSecond: 1_500_000, disposition: "attachment; filename*=UTF-8''%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE.zip" },
    });
    const video = await pull.begin('/dl', 'file');
    expect(video).toMatchObject({ title: 'বাংলা.zip', kind: 'archive', qualities: [{ id: 'file', bytes: SIZE, estimated: false }] });
    const done = await pull.until('done');
    const path = join(pull.root, 'Archives', 'বাংলা.zip');
    expect(hashOf(await readFile(path))).toBe(hashOf(data));
    expect(await readFile(`${path}:Zone.Identifier`, 'utf8')).toContain('ZoneId=3');
    expect(done).toMatchObject({ doneBytes: SIZE, totalBytes: SIZE, parts: Array(8).fill(1), canOpen: false });
    expect(new Set(requests.map(({ start }) => start)).size).toBeGreaterThan(4);
    const shapes = pull.history.filter(({ state }) => state === 'downloading').map(({ parts }) => parts);
    expect(shapes.some((parts) => parts[0]! < 1 && parts[7]! > 0)).toBe(true);
    expect(await readdir(pull.root)).toEqual(['Archives']);
    await pull.close();
    await server.close();
  }, 60_000);

  it('continues from the same point after closing and opening Pull', async ({ expect }) => {
    const data = sampleBytes(SIZE, 2);
    const { pull, open, requests, server } = await setup('resume', { '/a.bin': { data, bytesPerSecond: 300_000, version: '"v1"' } });
    const { download } = await pull.begin('/a.bin', 'file');
    while ((pull.view()?.doneBytes ?? 0) < 4_000_000) await new Promise((done) => setTimeout(done, 50));
    expect(pull.downloads.pause(download)).toEqual({ ok: true });
    await pull.close();
    const kept = pull.view()!.doneBytes;
    const before = requests.reduce((sum, { sent }) => sum + sent, 0);
    const again = await open();
    expect(again.view()).toMatchObject({ id: download, state: 'paused', name: 'a.bin' });
    expect(again.view()!.doneBytes).toBe(kept);
    again.downloads.resume(download);
    await again.until('done');
    const after = requests.reduce((sum, { sent }) => sum + sent, 0) - before;
    expect(after).toBeLessThan(SIZE - kept + 3_000_000);
    expect(hashOf(await readFile(join(again.root, 'Other', 'a.bin')))).toBe(hashOf(data));
    await again.close();
    await server.close();
  }, 60_000);

  it('starts over when the file on the website changed', async ({ expect }) => {
    const { pull, files, server } = await setup('changed', { '/a.bin': { data: sampleBytes(SIZE, 3), bytesPerSecond: 200_000, version: '"v1"' } });
    const { download } = await pull.begin('/a.bin', 'file');
    while ((pull.view()?.doneBytes ?? 0) < 2_000_000) await new Promise((done) => setTimeout(done, 50));
    pull.downloads.pause(download);
    const fresh = sampleBytes(SIZE, 4);
    files['/a.bin'] = { data: fresh, version: '"v2"' };
    pull.downloads.resume(download);
    await pull.until('done');
    expect(hashOf(await readFile(join(pull.root, 'Other', 'a.bin')))).toBe(hashOf(fresh));
    await pull.close();
    await server.close();
  }, 60_000);

  it('works without ranges, without a known size and after a dropped connection', async ({ expect }) => {
    const data = sampleBytes(5_000_000, 5);
    const { pull, server } = await setup('servers', {
      '/plain.pdf': { data, ranges: false },
      '/unknown.txt': { data, ranges: false, unknownSize: true, type: 'text/plain', bytesPerSecond: 3_000_000 },
      '/drop.bin': { data, dropAfter: 1_000_000 },
    });
    for (const [path, place] of [['/plain.pdf', 'Documents'], ['/unknown.txt', 'Documents'], ['/drop.bin', 'Other']] as const) {
      const { download } = await pull.begin(path, 'file');
      await pull.until('done', { id: download });
      expect(hashOf(await readFile(join(pull.root, place, path.slice(1))))).toBe(hashOf(data));
    }
    const unknown = pull.history.filter(({ name, state }) => name === 'unknown.txt' && state === 'downloading');
    expect(unknown.some(({ totalBytes }) => totalBytes === null)).toBe(true);
    expect(unknown.every(({ totalBytes, doneBytes }) => totalBytes === null || totalBytes === doneBytes)).toBe(true);
    expect(pull.downloads.list().find(({ name }) => name === 'plain.pdf')?.warning).toContain('does not match');
    await pull.close();
    await server.close();
  }, 60_000);

  it('warns about programs, disguises and pages, and never opens them', async ({ expect }) => {
    const program = Buffer.concat([Buffer.from('MZ'), sampleBytes(5000)]);
    const { pull, files, server } = await setup('danger', {
      '/setup.exe': { data: program },
      '/photo': { data: program, disposition: 'attachment; filename="photo\u202Egpj.exe"'.replace('\u202E', '%E2%80%AE') },
      '/invoice.pdf': { data: program },
      '/up': { data: sampleBytes(5000), disposition: 'attachment; filename="..\\\\..\\\\Startup\\\\run.bat"' },
      '/report.pdf': { data: Buffer.from('%PDF-1.7 hello') },
      '/old.zip': { data: sampleBytes(3_000_000), bytesPerSecond: 200_000 },
    });
    const save = async (path: string) => {
      const { download, notes } = await pull.begin(path, 'file');
      return { ...(await pull.until('done', { id: download })), notes };
    };
    const exe = await save('/setup.exe');
    expect(exe.notes.join()).toContain('run commands');
    expect(exe).toMatchObject({ canOpen: false, warning: expect.stringContaining('run commands') });
    expect((await save('/photo')).name).toMatch(/\.exe$/);
    expect(await save('/invoice.pdf')).toMatchObject({ canOpen: false, warning: expect.stringContaining('really a program') });
    expect((await save('/up')).name).toBe('run.bat');
    const report = await save('/report.pdf');
    expect(report).toMatchObject({ canOpen: true });
    expect(report.warning).toBeUndefined();
    expect((await pull.downloads.open(exe.id)).ok).toBe(false);
    expect(pull.opened).toEqual([]);
    expect(await pull.downloads.open(report.id)).toEqual({ ok: true });
    expect(pull.opened).toEqual([join(pull.root, 'Documents', 'report.pdf')]);

    const { download } = await pull.begin('/old.zip', 'file');
    await pull.until('downloading', { id: download });
    pull.downloads.pause(download);
    files['/old.zip'] = { data: Buffer.from('<html>Sign in</html>'), type: 'text/html' };
    pull.downloads.resume(download);
    await pull.until('failed', { id: download }).catch(() => undefined);
    expect(pull.view(download)).toMatchObject({ state: 'failed', error: expect.stringContaining('page instead of the file') });
    await pull.close();
    await server.close();
  }, 60_000);

  it('refuses files that Windows reads without a click', async ({ expect }) => {
    const data = Buffer.from('[InternetShortcut]\r\nIconFile=\\\\media.test\\x\\y.ico\r\n');
    const names = ['/a.url', '/b.lnk', '/c.scf', '/desktop.ini', '/AutoRun.inf'];
    const { pull, server } = await setup('shortcuts', {
      ...Object.fromEntries(names.map((name) => [name, { data }])),
      '/get': { data, disposition: 'attachment; filename="film.mp4.url"' },
    });
    for (const name of [...names, '/get']) {
      expect(await pull.downloads.check(pull.link(name))).toMatchObject({ status: 'problem', message: expect.stringContaining('without a click') });
    }
    await pull.close();
    await server.close();
  }, 60_000);

  it('blocks a file that moves to a private address after the check', async ({ expect }) => {
    const data = sampleBytes(3_000_000);
    const { pull, files, server } = await setup('moved', { '/a.bin': { data, bytesPerSecond: 200_000 }, '/b.bin': { data } });
    const inside = `http://inside.test:${server.port}/b.bin`;
    const { download } = await pull.begin('/a.bin', 'file');
    await pull.until('downloading');
    files['/a.bin'] = { data, redirect: inside };
    (pull.filter as unknown as { sockets: Set<{ destroy(): void }> }).sockets.forEach((socket) => socket.destroy());
    await expect(pull.until('done', { id: download, ms: 30_000 })).rejects.toThrow('stopped at failed: This link leads to this PC or your local network');
    await pull.close();
    await server.close();
  }, 60_000);

  it('survives servers that lie about ranges', async ({ expect }) => {
    const data = sampleBytes(6_000_000, 9);
    const answers: Record<string, (start: number, end: number) => [number, Record<string, string | number>, Buffer]> = {
      '/shifted.bin': (start, end) => [206, { 'Content-Range': `bytes ${start + 1}-${end}/${data.length}` }, data.subarray(start, end + 1)],
      '/ignored.bin': () => [200, { 'Content-Length': data.length }, data],
      '/growing.bin': (start, end) => [206, { 'Content-Range': `bytes ${start}-${end}/${data.length + start}` }, data.subarray(start, end + 1)],
      '/extra.bin': (start, end) => [206, { 'Content-Range': `bytes ${start}-${end}/${data.length}` }, data.subarray(start)],
      '/short.bin': (start, end) => [206, { 'Content-Range': `bytes ${start}-${end}/${data.length}` }, data.subarray(start, Math.min(end + 1, start + 400_000))],
      '/crowded.bin': (start, end) => (start > 0 && start < 3_000_000 ? [503, {}, Buffer.alloc(0)] : [206, { 'Content-Range': `bytes ${start}-${end}/${data.length}` }, data.subarray(start, end + 1)]),
    };
    let refusals = 0;
    const server = await webServer((message, response) => {
      const range = /^bytes=(\d+)-(\d*)$/.exec(message.headers.range ?? '');
      const path = message.url ?? '';
      if (!range) return void response.writeHead(200, { 'Content-Length': data.length, 'Content-Type': 'application/octet-stream' }).end(data);
      const [start, end] = [Number(range[1]), range[2] ? Number(range[2]) : data.length - 1];
      let [status, headers, body] = answers[path]!(start, end);
      if (status === 503 && ++refusals > 12) [status, headers, body] = [206, { 'Content-Range': `bytes ${start}-${end}/${data.length}` }, data.subarray(start, end + 1)];
      response.writeHead(status, { 'Content-Type': 'application/octet-stream', ...headers }).end(body);
    });
    const pull = await openPull(base, 'liars', () => server.port);
    const ends: Record<string, string> = {};
    for (const path of Object.keys(answers)) {
      const { download } = await pull.begin(path, 'file');
      ends[path] = await pull.until('done', { id: download, ms: 25_000 }).then(
        async ({ name }) => (hashOf(await readFile(join(pull.root, 'Other', name))) === hashOf(data) ? 'exact' : 'WRONG'),
        (error: Error) => (error.message.includes('changed during') ? 'refused' : error.message),
      );
      await pull.downloads.remove(download);
    }
    expect(ends).toEqual({ '/shifted.bin': 'exact', '/ignored.bin': 'exact', '/growing.bin': 'refused', '/extra.bin': 'exact', '/short.bin': 'exact', '/crowded.bin': 'exact' });
    await pull.close();
    await server.close();
  }, 100_000);

  it('starts over when its own record was damaged', async ({ expect }) => {
    const data = sampleBytes(SIZE, 6);
    const { pull, open, server } = await setup('damaged', { '/a.bin': { data, bytesPerSecond: 400_000, version: '"v1"' } });
    const { download } = await pull.begin('/a.bin', 'file');
    while ((pull.view()?.doneBytes ?? 0) < 2_000_000) await new Promise((done) => setTimeout(done, 50));
    pull.downloads.pause(download);
    await pull.close();
    const jobs = join(pull.root, '.pull-temp');
    const record = join(jobs, (await readdir(jobs))[0]!, 'media.ranges');
    expect(JSON.parse(await readFile(record, 'utf8'))).toMatchObject({ total: SIZE });
    await writeFile(record, JSON.stringify({ total: SIZE, ranges: [{ from: 0, at: SIZE * 2, to: SIZE }] }));
    const again = await open();
    again.downloads.resume(download);
    await again.until('done');
    expect(hashOf(await readFile(join(again.root, 'Other', 'a.bin')))).toBe(hashOf(data));
    await again.close();
    await server.close();
  }, 60_000);

  it('starts no program, and removes everything when cancelled', async ({ expect }) => {
    const { pull, server } = await setup('private', { '/a.bin': { data: sampleBytes(4_000_000), bytesPerSecond: 100_000 } });
    const { download } = await pull.begin('/a.bin', 'file');
    await pull.until('downloading');
    expect(await toolProcesses(pull.root)).toBe(0);
    await pull.downloads.remove(download);
    expect(await readdir(pull.root)).toEqual([]);
    await pull.close();
    await server.close();
  }, 60_000);
});
