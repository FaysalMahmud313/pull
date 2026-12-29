import { mkdir, mkdtemp, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from './clean-up';
import { closeAll, openPull } from './kit';
import { toolProcesses } from './processes';
import { inspectMedia, makeMedia, mediaSite } from './media';
import { webServer, type TestServer } from './servers';

let base = '';
let media = '';
let fast: TestServer;
let slow: TestServer;

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-video-'));
  media = join(base, 'media');
  await mkdir(media);
  await makeMedia(media);
  fast = await webServer(mediaSite(media));
  slow = await webServer(mediaSite(media, { bytesPerSecond: 200_000 }));
}, 60_000);
afterAll(async () => {
  await closeAll();
  await Promise.all([fast?.close(), slow?.close()]);
  await cleanUp(base);
}, 30_000);

const setup = (name: string, server: TestServer) => openPull(base, name, () => server.port);

describe.concurrent('real downloads from a local website', () => {
  it('downloads and merges 1080p with honest numbers', async ({ expect }) => {
    const { root, checkRoot, downloads, history, revealed, risks, until, begin } = await setup('merge', fast);
    const video = await begin('/film.mpd', '1080p');
    expect(video.qualities.map(({ label }) => label)).toEqual(['1080p', '720p', 'Audio only']);
    expect(risks).toEqual([{ insecure: 'media.test', server: null }]);
    const done = await until('done');
    const file = join(root, 'Videos', done.name);
    const info = await inspectMedia(file);
    expect(info.kinds).toEqual(['audio', 'video']);
    expect(info.duration).toBeGreaterThan(5.5);
    expect(done.doneBytes).toBe((await stat(file)).size);
    const amounts = history.filter(({ state }) => state === 'downloading').map(({ doneBytes }) => doneBytes);
    expect(amounts).toEqual([...amounts].sort((a, b) => a - b));
    expect([...new Set(history.map(({ state }) => state))]).toEqual(['queued', 'probing', 'downloading', 'processing', 'done']);
    expect(await downloads.show(done.id)).toEqual({ ok: true });
    expect(revealed).toEqual([file]);
    expect(await readdir(root)).toEqual(['Videos']);
    expect(await readdir(checkRoot)).toEqual([]);
    expect(await downloads.remove(done.id)).toEqual({ ok: true });
    expect((await stat(file)).isFile()).toBe(true);
  }, 90_000);

  it('makes a working MP3', async ({ expect }) => {
    const { root, until, begin } = await setup('audio', fast);
    await begin('/film.mpd', 'audio');
    const done = await until('done');
    const info = await inspectMedia(join(root, 'Music', done.name));
    expect(info.codecs).toEqual(['mp3']);
    expect(info.duration).toBeGreaterThan(5.5);
  }, 90_000);

  it('turns a stream into a normal video', async ({ expect }) => {
    const { root, until, begin } = await setup('stream', fast);
    await begin('/stream.m3u8', 'best');
    const done = await until('done');
    expect(done.canOpen).toBe(true);
    expect(done.warning ?? null).toBeNull();
    expect(done.name).toMatch(/\.mp4$/);
    const info = await inspectMedia(join(root, 'Videos', done.name));
    expect(info.codecs).toEqual(['aac', 'h264']);
    expect(info.duration).toBeGreaterThan(5.5);
  }, 90_000);

  it('saves a page with a hostile title safely', async ({ expect }) => {
    const { root, until, begin } = await setup('hostile', fast);
    const video = await begin('/watch', 'best');
    expect(video.thumbnail).toMatch(/^data:image\/jpeg;base64,/);
    const done = await until('done');
    expect(done.name).not.toMatch(/[<>:"/\\|?*]/);
    expect(await readdir(join(root, 'Videos'))).toEqual([done.name]);
    expect((await inspectMedia(join(root, 'Videos', done.name))).kinds).toEqual(['audio', 'video']);
  }, 90_000);

  it('explains links it cannot use', async ({ expect }) => {
    const { downloads, link } = await setup('problems', fast);
    const message = async (target: string) => {
      const result = await downloads.check(target);
      return result.status === 'problem' ? result.message : result.status;
    };
    expect(await message(link('/inside'))).toContain('Pull blocked it');
    expect(await message('http://127.0.0.1:80/')).toContain('Pull blocked it');
    expect(await message('http://missing.test/')).toContain('could not find this website');
    expect(await message(link('/page'))).toBe('Pull found no video at this link.');
    expect(downloads.start('00000000-0000-0000-0000-000000000000', '1080p').ok).toBe(false);
  }, 90_000);

  it('stops every process and cleans up when removed', async ({ expect }) => {
    const { root, downloads, until, begin } = await setup('cancel', slow);
    await begin('/watch', 'best');
    const view = await until('downloading');
    expect(await toolProcesses(root)).toBeGreaterThan(0);
    await downloads.remove(view.id);
    expect(await toolProcesses(root)).toBe(0);
    expect(downloads.list()).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  }, 90_000);

  it('fails closed when the network filter stops', async ({ expect }) => {
    const { root, filter, until, begin } = await setup('closed', slow);
    await begin('/watch', 'best');
    await until('downloading');
    filter.stop();
    const before = slow.connections();
    await expect(until('done')).rejects.toThrow('stopped at failed');
    expect(slow.connections()).toBe(before);
    expect(await toolProcesses(root)).toBe(0);
  }, 110_000);
});
