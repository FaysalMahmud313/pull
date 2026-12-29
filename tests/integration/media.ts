import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const toolsFolder = resolve('vendor/tools');

const TYPES: Record<string, string> = {
  '.mpd': 'application/dash+xml',
  '.mp4': 'video/mp4',
  '.m4s': 'video/iso.segment',
  '.zip': 'application/zip',
  '.jpg': 'image/jpeg',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
};

export async function makeMedia(folder: string): Promise<void> {
  const ffmpeg = join(toolsFolder, 'ffmpeg.exe');
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=25:duration=6'];
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=6'];
  await run(
    ffmpeg,
    [
      '-hide_banner', '-loglevel', 'error', ...picture, ...sound,
      '-map', '0:v', '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-s:v:1', '1280x720', '-c:a', 'aac', '-b:v', '2M', '-b:a', '128k',
      '-f', 'dash', '-seg_duration', '2', '-adaptation_sets', 'id=0,streams=v id=1,streams=a', 'film.mpd',
    ],
    { cwd: folder },
  );
  await Promise.all([
    run(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...picture, ...sound, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:a', 'aac', '-hls_time', '2', '-hls_playlist_type', 'vod', 'stream.m3u8'], { cwd: folder }),
    run(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...picture, ...sound, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-movflags', '+faststart', 'plain.mp4'], { cwd: folder }),
    run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1', '-update', '1', 'cover.jpg'], { cwd: folder }),
  ]);
}

export const HOSTILE_TITLE = '../../evil" & calc & "<img src=x onerror=alert(1)>';

export function mediaSite(folder: string, options: { bytesPerSecond?: number } = {}) {
  return async (message: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = new URL(message.url ?? '/', 'http://x').pathname;
    if (path === '/watch') {
      const title = HOSTILE_TITLE.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(
        `<html><head><title>${title}</title><meta property="og:title" content="${title}"><meta property="og:image" content="/cover.jpg"></head><body><video src="/plain.mp4" poster="/cover.jpg"></video></body></html>`,
      );
      return;
    }
    if (path === '/inside') return void response.writeHead(302, { Location: 'http://inside.test/secret' }).end();
    if (path === '/page') return void response.setHeader('Content-Type', 'text/html').end('<html><title>Nothing</title></html>');
    if (path === '/files.zip') return void response.setHeader('Content-Type', 'application/zip').end('PK');
    const file = join(folder, basename(path));
    const info = await stat(file).catch(() => null);
    if (!info) return void response.writeHead(404).end();
    const range = /^bytes=(\d+)-(\d*)$/.exec(message.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Number(range[2]) : info.size - 1;
    response.writeHead(range ? 206 : 200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${info.size}` } : {}),
    });
    if (!options.bytesPerSecond || path.endsWith('.mpd') || path.endsWith('.m3u8') || path.endsWith('.jpg')) {
      createReadStream(file, { start, end }).pipe(response);
      return;
    }
    const data = (await readFile(file)).subarray(start, end + 1);
    let at = 0;
    const timer = setInterval(() => {
      if (at >= data.length || response.destroyed) {
        clearInterval(timer);
        response.end();
        return;
      }
      response.write(data.subarray(at, (at += options.bytesPerSecond! / 20)));
    }, 50);
  };
}

export async function inspectMedia(file: string): Promise<{ kinds: string[]; codecs: string[]; duration: number }> {
  const { stdout, stderr } = await run(join(toolsFolder, 'ffmpeg.exe'), ['-hide_banner', '-nostdin', '-i', file, '-map', '0', '-c', 'copy', '-t', '0', '-f', 'framecrc', 'pipe:1']);
  const values = (name: string) => [...stdout.matchAll(new RegExp(`^#${name} \\d+: (\\w+)`, 'gm'))].map((match) => match[1]!).sort();
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr) ?? [];
  await run(join(toolsFolder, 'ffmpeg.exe'), ['-v', 'error', '-xerror', '-nostdin', '-i', file, '-t', '3', '-f', 'null', '-']);
  return { kinds: values('media_type'), codecs: values('codec_id'), duration: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) };
}
