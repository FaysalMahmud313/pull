import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import config from '../../app.config.json';
import { BrowserLink } from '../../src/main/browser';
import { cleanUp } from './clean-up';

const ORIGIN = `chrome-extension://${config.extension.id}/`;
const LINK = 'https://example.com/watch?v=1';
const message = (link: string = LINK) => JSON.stringify({ type: 'link', link });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

let root = '';
let folder = '';
let profile = '';
let record = '';
let links: string[] = [];
let link: BrowserLink;

interface Built {
  buildBrowser(options: { outDir: string; profile: string }): Promise<string>;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'pull-browser-'));
  folder = join(root, 'resources', 'browser');
  profile = join(root, 'profile');
  record = join(profile, 'browser-link.txt');
  await mkdir(profile);
  const path = '../../scripts/build-browser.mjs';
  const { buildBrowser } = (await import(path)) as Built;
  await buildBrowser({ outDir: folder, profile });
}, 60_000);

afterAll(() => cleanUp(root));

beforeEach(async () => {
  await link?.set(false);
  links = [];
  link = new BrowserLink(record, (sent) => links.push(sent));
  return () => link.set(false);
});

function frame(text: string | Buffer, length?: number): Buffer {
  const body = Buffer.from(text);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(length ?? body.length);
  return Buffer.concat([size, body]);
}

function helper(input: Buffer, args: string[] = [ORIGIN, '--parent-window=0']): Promise<{ code: number | null; answer: string }> {
  return new Promise((done, fail) => {
    const child = spawn(join(folder, 'pull-link.exe'), args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const output: Buffer[] = [];
    child.stdout.on('data', (data: Buffer) => output.push(data));
    child.stdin.on('error', () => undefined);
    child.once('error', fail);
    child.once('close', (code) => done({ code, answer: Buffer.concat(output).subarray(4).toString() }));
    child.stdin.end(input);
  });
}

async function place(): Promise<{ path: string; password: string }> {
  const [name, password] = (await readFile(record, 'utf8')).split(' ');
  return { path: `\\\\.\\pipe\\${name}`, password: password! };
}

async function pipe(data: string | Buffer, target?: string): Promise<string> {
  const path = target ?? (await place()).path;
  return new Promise((done) => {
    const socket = connect(path);
    let answer = '';
    socket.on('data', (chunk) => (answer += chunk));
    socket.on('error', () => undefined);
    socket.once('close', () => done(answer.trim() || 'closed'));
    socket.write(data);
  });
}

describe('link helper', () => {
  it('passes one link to the app', async () => {
    await link.set(true);
    expect(await helper(frame(message()))).toEqual({ code: 0, answer: '{"status":"ok"}' });
    expect(links).toEqual([LINK]);
  });

  it('answers only our own extension', async () => {
    await link.set(true);
    const strangers = [[], ['chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'], [`${ORIGIN}x`], ['https://example.com/'], ['--x', ORIGIN]];
    const results = await Promise.all(strangers.map((args) => helper(frame(message()), args)));
    expect(results).toEqual(strangers.map(() => ({ code: 2, answer: '' })));
    expect(links).toEqual([]);
  });

  it('drops messages that are too big, cut off or split over lines', async () => {
    await link.set(true);
    const inputs = [
      Buffer.alloc(0),
      Buffer.from([1, 0]),
      frame('', 0),
      frame('x', 0xffffffff),
      frame('a'.repeat(16_385)),
      frame(message(), 500),
      frame(`${message()}\n${message()}`),
    ];
    const results = await Promise.all(inputs.map((input) => helper(input)));
    expect(results).toEqual(inputs.map(() => ({ code: 3, answer: '' })));
    expect(links).toEqual([]);
  });

  it('refuses wrong types, extra fields and unsafe links', async () => {
    await link.set(true);
    const inputs = [
      'null',
      '[]',
      '{"type":"link"}',
      'not json',
      JSON.stringify({ type: 'run', link: LINK }),
      JSON.stringify({ type: 'link', link: LINK, quality: '1080p' }),
      JSON.stringify({ type: 'link', link: [LINK] }),
      `{"type":"link","link":"${LINK}","__proto__":{"a":1}}`,
      message('file:///C:/Windows/win.ini'),
      message('javascript:alert(1)'),
      message('https://user:pass@example.com/'),
      message('https://example.com/\n--exec calc'),
      message(`https://example.com/${'a'.repeat(5000)}`),
    ];
    for (const input of inputs) expect(await helper(frame(input)), input.slice(0, 80)).toEqual({ code: 0, answer: '{"status":"refused"}' });
    expect(links).toEqual([]);
  });

  it('says so when the app is closed and cannot be started', async () => {
    expect(await helper(frame(message()))).toEqual({ code: 0, answer: '{"status":"closed"}' });
    await writeFile(record, '..\\..\\evil 00');
    expect(await helper(frame(message()))).toEqual({ code: 0, answer: '{"status":"closed"}' });
  });

  it('starts the app without putting the link on its command line', async () => {
    const source = join(root, 'Fake.cs');
    const marker = join(root, 'started.txt');
    await writeFile(source, `static class Fake { static void Main() { System.IO.File.WriteAllText(@"${marker}", System.Environment.CommandLine); } }`);
    const compiler = join(process.env.SystemRoot!, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    await promisify(execFile)(compiler, ['/nologo', '/target:winexe', `/out:${join(root, 'Pull.exe')}`, source]);
    const answer = helper(frame(message()));
    while (!existsSync(marker)) await wait(50);
    await link.set(true);
    expect(await answer).toEqual({ code: 0, answer: '{"status":"ok"}' });
    expect(links).toEqual([LINK]);
    expect((await readFile(marker, 'utf8')).trim()).toBe(`"${join(root, 'Pull.exe')}"`);
  }, 40_000);
});

describe('private pipe', () => {
  it('needs the password, one line and a known shape', async () => {
    await link.set(true);
    const { password } = await place();
    const inputs = [
      `${'0'.repeat(64)} ${message()}\n`,
      `${password.slice(0, 63)} ${message()}\n`,
      `${password}x${message()}\n`,
      `${message()}\n`,
      '\n',
      `${password} ${message()}\n${password} ${message()}\n`,
      'x'.repeat(200_000),
    ];
    for (const input of inputs) expect(await pipe(input), input.slice(0, 20)).toBe('closed');
    expect(links).toEqual([]);
    expect(await pipe(`${password} ${message()}\n`)).toBe('ok');
  });

  it('is new every time and gone when switched off', async () => {
    await link.set(true);
    const first = await place();
    await link.set(false);
    expect(existsSync(record)).toBe(false);
    expect(await pipe(`${first.password} ${message()}\n`, first.path)).toBe('closed');
    await link.set(true);
    const second = await place();
    expect(second.path).not.toBe(first.path);
    expect(second.password).not.toBe(first.password);
    expect(links).toEqual([]);
  });

  it('lets go of silent callers and holds back floods', async () => {
    await link.set(true);
    const { path, password } = await place();
    const started = Date.now();
    expect(await Promise.all([1, 2, 3].map(() => pipe('x')))).toEqual(['closed', 'closed', 'closed']);
    expect(Date.now() - started).toBeLessThan(6000);
    const answers: string[] = [];
    for (let k = 0; k < 10; k++) answers.push(await pipe(`${password} ${message()}\n`, path));
    expect(answers[0]).toBe('ok');
    expect(links.length).toBeLessThan(4);
  }, 15_000);
});

describe('extension', () => {
  const read = (file: string) => readFile(join(folder, 'extension', file), 'utf8');

  it('asks only for the allowed permissions and keeps its fixed ID', async () => {
    const manifest = JSON.parse(await read('manifest.json')) as Record<string, unknown>;
    expect(manifest.permissions).toEqual(['nativeMessaging', 'contextMenus', 'activeTab']);
    expect(Object.keys(manifest).sort()).toEqual(
      ['action', 'background', 'description', 'icons', 'key', 'manifest_version', 'minimum_chrome_version', 'name', 'permissions', 'version'].sort(),
    );
    const digest = createHash('sha256').update(Buffer.from(String(manifest.key), 'base64')).digest('hex').slice(0, 32);
    const id = [...digest].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
    const host = JSON.parse(await readFile(join(folder, 'host.json'), 'utf8')) as Record<string, unknown>;
    expect(host).toMatchObject({ name: config.appId, path: 'pull-link.exe', type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] });
    expect(id).toBe(config.extension.id);
  });

  it('sends only the web link the user picked', async () => {
    const sent: unknown[] = [];
    const listeners: Record<string, (value: unknown) => void> = {};
    const event = (name: string) => ({ addListener: (listener: (value: unknown) => void) => (listeners[name] = listener) });
    const nothing = async () => undefined;
    runInNewContext(await read('worker.js'), {
      setTimeout: () => 0,
      chrome: {
        action: { onClicked: event('button'), setBadgeBackgroundColor: nothing, setBadgeText: nothing, setTitle: nothing },
        contextMenus: { onClicked: event('menu'), create: nothing, removeAll: nothing },
        runtime: {
          onInstalled: event('installed'),
          sendNativeMessage: async (host: string, value: unknown) => {
            sent.push([host, { ...(value as object) }]);
            return { status: 'ok' };
          },
        },
      },
    });
    const pageUrl = 'https://page.example/';
    const picks: [string, unknown, string | null][] = [
      ['button', { url: pageUrl }, pageUrl],
      ['button', { url: 'chrome://settings' }, null],
      ['button', {}, null],
      ['menu', { pageUrl }, pageUrl],
      ['menu', { pageUrl, linkUrl: LINK }, LINK],
      ['menu', { pageUrl, mediaType: 'video', srcUrl: 'https://v.example/a.mp4', linkUrl: LINK }, 'https://v.example/a.mp4'],
      ['menu', { pageUrl, mediaType: 'video', srcUrl: 'blob:https://page.example/1' }, pageUrl],
      ['menu', { pageUrl, linkUrl: 'javascript:alert(1)' }, pageUrl],
    ];
    for (const [name, value, expected] of picks) {
      sent.length = 0;
      listeners[name]!(value);
      await wait(5);
      expect(sent).toEqual(expected === null ? [] : [[config.appId, { type: 'link', link: expected }]]);
    }
  });
});
