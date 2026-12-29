import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QualityId } from '../../src/shared/api';
import { cleanUp } from './clean-up';
import { closeAll, openPull } from './kit';
import { webServer } from './servers';

let base = '';
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-hostile-'));
});
afterAll(async () => {
  await closeAll();
  await cleanUp(base);
}, 30_000);

const manifest = (sets: string) =>
  `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT6S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period>${sets}</Period></MPD>`;
const set = (kind: string, codec: string, size: string, link: string) =>
  `<AdaptationSet mimeType="${kind}/mp4"><Representation id="${kind}" bandwidth="100000" codecs="${codec}" ${size}><BaseURL>${link}</BaseURL></Representation></AdaptationSet>`;
const playlist = (link: string) => `#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n${link}\n#EXT-X-ENDLIST\n`;

async function trap() {
  const path = `\\\\.\\pipe\\pull-${randomUUID()}.mp4`;
  let opened = 0;
  const server: Server = createServer((socket) => {
    opened += 1;
    socket.on('error', () => undefined);
    socket.end();
  });
  await new Promise<void>((done) => server.listen(path, done));
  return { path, opened: () => opened, close: () => server.close() };
}

async function attack(name: string, start: string, quality: QualityId) {
  const alarm = await trap();
  const decoy = manifest(set('video', 'avc1.64001f', 'width="1920" height="1080"', `file:${alarm.path}`));
  const locked = `#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="/key"\n#EXTINF:6,\n/segment.ts\n#EXT-X-ENDLIST\n`;
  const files: Record<string, [string, string]> = {
    '/film.mpd': [
      'application/dash+xml',
      manifest(set('video', 'avc1.64001f', 'width="1920" height="1080"', '/decoy.mp4') + set('audio', 'mp4a.40.2', 'audioSamplingRate="48000"', '/decoy.mp4')),
    ],
    '/decoy.mp4': ['video/mp4', decoy],
    '/decoy.ts': ['video/mp2t', decoy],
    '/plain.m3u8': ['application/vnd.apple.mpegurl', playlist('/decoy.ts')],
    '/locked.m3u8': ['application/vnd.apple.mpegurl', locked],
    '/page': ['text/html', '<title>Film</title><video><source src="/decoy.mp4" type="video/mp4"></video>'],
  };
  const site = await webServer((message, response) => {
    const path = new URL(message.url ?? '/', 'http://x').pathname;
    const [type, text] = files[path] ?? ['text/plain', 'x'];
    response.writeHead(files[path] ? 200 : 404, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(text) }).end(message.method === 'HEAD' ? '' : text);
  });
  const pull = await openPull(base, name, () => site.port);
  const end = await pull
    .begin(start, quality)
    .then(() => pull.until('done', { ms: 40_000 }))
    .then(({ warning, canOpen }) => (canOpen ? 'opened normally' : `marked: ${warning}`), (error: Error) => error.message);
  await pull.close();
  await site.close();
  alarm.close();
  return { opened: alarm.opened(), end };
}

describe.concurrent('videos that are really playlists', () => {
  it.concurrent.each<[string, string, QualityId, string]>([
    ['merge', '/film.mpd', '1080p', 'is not a video'],
    ['audio', '/film.mpd', 'audio', 'is not a video'],
    ['page', '/page', 'best', 'marked: The content of this file does not match'],
    ['page-audio', '/page', 'audio', 'is not a video'],
    ['plain', '/plain.m3u8', 'best', 'marked: The content of this file does not match'],
    ['locked', '/locked.m3u8', 'best', 'cannot save safely'],
  ])('cannot open other paths: %s', async (name, start, quality, expected) => {
    const result = await attack(name, start, quality);
    expect(result.opened).toBe(0);
    expect(result.end).toContain(expected);
  }, 80_000);
});
