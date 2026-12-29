import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dialer } from '../../src/main/net/dialer';
import { NetworkFilter } from '../../src/main/net/filter';
import { toolEnvironment } from '../../src/main/tools/environment';
import { tcpServer } from './servers';

const tools = resolve('vendor/tools');
let folder = '';

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pull-bypass-'));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const COMMANDS: Record<string, { file: string; args: (url: string) => string[]; input?: (url: string) => string }> = {
  'yt-dlp': {
    file: 'yt-dlp.exe',
    args: () => ['--ignore-config', '--retries', '0', '--extractor-retries', '0', '--socket-timeout', '5', '-J', '--batch-file', '-'],
    input: (url) => `${url}\n`,
  },
  FFmpeg: { file: 'ffmpeg.exe', args: (url) => ['-nostdin', '-rw_timeout', '5000000', '-i', url, '-f', 'null', '-'] },
  Deno: {
    file: 'deno.exe',
    args: () => ['run', '--allow-net', '--no-config', '--no-lock', '-'],
    input: (url) => `await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).catch(() => 0)`,
  },
};

function run(name: string, url: string, proxy: string): Promise<void> {
  const { file, args, input } = COMMANDS[name]!;
  return new Promise((done, fail) => {
    const child = spawn(join(tools, file), args(url), {
      env: toolEnvironment(proxy, folder),
      cwd: folder,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 40_000,
    });
    child.on('error', fail);
    child.on('close', () => done());
    child.stdin.on('error', () => undefined);
    child.stdin.end(input?.(url) ?? '');
  });
}

describe.concurrent.each(Object.keys(COMMANDS))('%s', (name) => {
  it.concurrent.each(['http', 'https'])('cannot reach a server around the filter over %s', async (scheme) => {
    const server = await tcpServer((socket) => socket.once('data', () => socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')));
    const url = `${scheme}://127.0.0.1:${server.port}/video.mp4`;
    const user = `${name.toLowerCase()}-${scheme}`;
    const open = new NetworkFilter(new Dialer({ isAllowed: () => true }));
    const strict = new NetworkFilter(new Dialer());
    const stopped = new NetworkFilter(new Dialer({ isAllowed: () => true }));
    try {
      await Promise.all([open.start(), strict.start(), stopped.start()]);
      const dead = stopped.addUser(user);
      stopped.stop();

      await run(name, url, strict.addUser(user));
      expect(strict.refusalFor(user)).toBe('private-address');
      expect(server.connections()).toBe(0);

      await run(name, url, dead);
      expect(server.connections()).toBe(0);

      await run(name, url, open.addUser(user));
      expect(server.connections()).toBeGreaterThan(0);
    } finally {
      open.stop();
      strict.stop();
      await server.close();
    }
  }, 110_000);
});
