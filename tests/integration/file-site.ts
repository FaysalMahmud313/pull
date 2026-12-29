import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export function sampleBytes(size: number, seed = 1): Buffer {
  const data = Buffer.alloc(size);
  let state = seed;
  for (let at = 0; at + 4 <= size; at += 4) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    data.writeUInt32LE(state, at);
  }
  return data;
}

export const hashOf = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

export interface FileOptions {
  data: Buffer;
  type?: string;
  disposition?: string;
  ranges?: boolean;
  unknownSize?: boolean;
  version?: string;
  bytesPerSecond?: number;
  dropAfter?: number;
  redirect?: string;
}

export function fileSite(files: Record<string, FileOptions>) {
  const requests: { path: string; start: number; sent: number }[] = [];
  const handler = (message: IncomingMessage, response: ServerResponse) => {
    const path = new URL(message.url ?? '/', 'http://x').pathname;
    const file = files[path];
    if (!file) return void response.writeHead(404).end();
    if (file.redirect) return void response.writeHead(302, { Location: file.redirect }).end();
    const { data, ranges = true } = file;
    const range = ranges ? /^bytes=(\d+)-(\d*)$/.exec(message.headers.range ?? '') : null;
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    const entry = { path, start, sent: 0 };
    requests.push(entry);
    response.writeHead(range ? 206 : 200, {
      'Content-Type': file.type ?? 'application/octet-stream',
      ...(file.unknownSize ? {} : { 'Content-Length': end - start + 1 }),
      ...(ranges ? { 'Accept-Ranges': 'bytes' } : {}),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {}),
      ...(file.version ? { ETag: file.version } : {}),
      ...(file.disposition ? { 'Content-Disposition': file.disposition } : {}),
    });
    let at = start;
    const dropAt = file.dropAfter;
    if (dropAt !== undefined) delete file.dropAfter;
    const step = file.bytesPerSecond ? Math.max(1, Math.round(file.bytesPerSecond / 20)) : 65_536;
    const send = () => {
      if (response.destroyed) return;
      while (at <= end) {
        const next = data.subarray(at, Math.min(end + 1, at + step));
        at += next.length;
        entry.sent += next.length;
        const more = response.write(next);
        if (dropAt !== undefined && entry.sent >= dropAt) return void response.destroy();
        if (file.bytesPerSecond) return void setTimeout(send, 50);
        if (!more) return void response.once('drain', send);
      }
      response.end();
    };
    send();
  };
  return { files, requests, handler };
}
