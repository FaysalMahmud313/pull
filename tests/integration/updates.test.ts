import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, createSign } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanUp } from './clean-up';
import { Store } from '../../src/main/store';
import { ProcessLog } from '../../src/main/tools/leftovers';
import { checksumFrom, isSignedByYtDlp } from '../../src/main/tools/signature';
import { Toolbox } from '../../src/main/tools/toolbox';
import { isAllowedUpdateUrl, isNewer, VideoToolUpdates, type UpdateSource } from '../../src/main/tools/updates';
import { testVault } from './kit';
import { toolsFolder } from './media';

const NEW = '2026.12.12';
const OLD = '2026.01.01';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' }) as { kty: string; n: string; e: string };

function sign(data: Buffer): Buffer {
  const head = Buffer.from([4, 0, 1, 10, 0, 0]);
  const trailer = Buffer.from([4, 0xff, 0, 0, 0, head.length]);
  const digest = createHash('sha512').update(data).update(head).update(trailer).digest();
  const number = createSign('sha512').update(data).update(head).update(trailer).sign(privateKey);
  const bits = Buffer.alloc(2);
  bits.writeUInt16BE(number.length * 8);
  const body = Buffer.concat([head, Buffer.from([0, 0]), digest.subarray(0, 2), bits, number]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([Buffer.from([0xc2, 255]), size, body]);
}

let base = '';
let program: Buffer;
let official: [Buffer, Buffer];
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-updates-'));
  program = await readFile(join(toolsFolder, 'yt-dlp.exe'));
  official = [await readFile('tests/data/yt-dlp-sums'), await readFile('tests/data/yt-dlp-sums.sig')];
});
afterAll(() => cleanUp(base), 30_000);

const sumsOf = (data: Buffer) => Buffer.from(`${createHash('sha256').update(data).digest('hex')}  yt-dlp.exe\n`);

async function setup(name: string, version: string, files: Partial<Record<string, Buffer>> = {}) {
  const sums = files['SHA2-256SUMS'] ?? sumsOf(program);
  const all: Partial<Record<string, Buffer>> = { 'yt-dlp.exe': program, 'SHA2-256SUMS': sums, 'SHA2-256SUMS.sig': sign(sums), ...files };
  const source: UpdateSource = { latest: async () => version, file: async (_version, file) => all[file]! };
  const folder = join(base, name, 'video-tool');
  const toolbox = new Toolbox(toolsFolder);
  const store = new Store(join(base, name, 'history.db'), testVault);
  const make = () => new VideoToolUpdates({ folder, bundled: OLD, toolbox, store, source, onChange: () => undefined, jwk });
  const updates = make();
  await updates.load();
  return { folder, toolbox, store, updates, make };
}

describe.concurrent('video tool updates', () => {
  it('accepts the official signature and nothing else', ({ expect }) => {
    const [sums, signature] = official;
    expect(isSignedByYtDlp(sums, signature)).toBe(true);
    expect(checksumFrom(sums, 'yt-dlp.exe')).toMatch(/^[0-9a-f]{64}$/);
    const changed = Buffer.from(sums);
    changed[0]! ^= 1;
    expect(isSignedByYtDlp(changed, signature)).toBe(false);
    for (let at = 0; at < signature.length; at++) {
      const forged = Buffer.from(signature);
      forged[at]! ^= 0x10;
      const accepted = isSignedByYtDlp(sums, forged);
      const inUnsignedPart = at > 6 + signature.readUInt16BE(signature.length > 0 ? 7 : 0);
      if (!inUnsignedPart) expect(accepted).toBe(false);
    }
    expect(isSignedByYtDlp(sums, sign(sums))).toBe(false);
    expect(isSignedByYtDlp(sums, Buffer.alloc(0))).toBe(false);
    expect(checksumFrom(Buffer.concat([sums, sums]), 'yt-dlp.exe')).toBeNull();
  });

  it('knows newer versions and allowed places', ({ expect }) => {
    expect([isNewer('2026.12.12', '2026.12.11'), isNewer('2026.12.12', '2026.12.12'), isNewer('2025.12.31', '2026.01.01')]).toEqual([true, false, false]);
    expect(isNewer('2026.12.12.1', '2026.12.12')).toBe(true);
    const allowed = (url: string) => isAllowedUpdateUrl(new URL(url));
    expect(allowed('https://github.com/x')).toBe(true);
    for (const url of ['http://github.com/x', 'https://github.com.evil.example/', 'https://github.com:444/', 'https://evil.example/']) {
      expect(allowed(url)).toBe(false);
    }
  });

  it('installs, survives a restart and goes back', async ({ expect }) => {
    const { folder, toolbox, store, updates, make } = await setup('good', NEW);
    await updates.update(true);
    expect(updates.view()).toMatchObject({ version: NEW, previous: OLD, busy: false, message: `Updated to version ${NEW}.` });
    expect(toolbox.path('yt-dlp.exe')).toBe(join(folder, NEW, 'yt-dlp.exe'));
    const again = make();
    await again.load();
    expect(again.view().version).toBe(NEW);
    await again.restorePrevious();
    expect(again.view()).toMatchObject({ version: OLD, previous: null });
    expect(toolbox.path('yt-dlp.exe')).toBe(join(toolsFolder, 'yt-dlp.exe'));
    await again.update(false);
    expect(again.view().version).toBe(OLD);
    store.close();
  }, 60_000);

  it('drops an installed version that was changed later', async ({ expect }) => {
    const { folder, toolbox, store, updates, make } = await setup('changed', NEW);
    await updates.update(true);
    await writeFile(join(folder, NEW, 'yt-dlp.exe'), 'changed');
    await expect(toolbox.verify('yt-dlp.exe')).rejects.toThrow('has changed');
    const again = make();
    await again.load();
    expect(again.view().version).toBe(OLD);
    await toolbox.verify('yt-dlp.exe');
    store.close();
  }, 60_000);

  const evil = Buffer.from('MZ evil');
  it.each([
    ['a wrong signature', NEW, { 'SHA2-256SUMS.sig': Buffer.from('nonsense') }],
    ['the signature of another list', NEW, { 'SHA2-256SUMS.sig': sign(Buffer.from('other')) }],
    ['a changed program', NEW, { 'yt-dlp.exe': evil }],
    ['a program that does not start', NEW, { 'yt-dlp.exe': evil, 'SHA2-256SUMS': sumsOf(evil) }],
    ['an older program sold as new', '2026.12.13', {}],
    ['a strange version name', '..\\..\\evil', {}],
    ['an older version', '2025.01.01', {}],
  ])('refuses %s', async (name, version, files) => {
    const { expect } = await import('vitest');
    const { folder, toolbox, store, updates } = await setup(name.replaceAll(' ', '-'), version, files);
    await updates.update(true);
    expect(updates.view()).toMatchObject({ version: OLD, busy: false });
    expect(await readdir(folder)).toEqual([]);
    expect(toolbox.path('yt-dlp.exe')).toBe(join(toolsFolder, 'yt-dlp.exe'));
    store.close();
  }, 60_000);
});

describe('leftover programs', () => {
  it('ends only programs it can prove it started', async ({ expect }) => {
    const idle = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
    const children = [idle(), idle(), idle()];
    const started = Date.now();
    const [ours, later, other] = children.map(({ pid }) => pid!) as [number, number, number];
    const path = join(base, 'processes.json');
    await writeFile(
      path,
      JSON.stringify([
        { pid: ours, file: process.execPath, started },
        { pid: later, file: process.execPath, started: started - 60_000 },
        { pid: other, file: 'C:\\elsewhere\\yt-dlp.exe', started },
        { pid: 4, file: process.execPath, started },
        { pid: '1 or 1=1', file: process.execPath, started },
      ]),
    );
    const ended = await new ProcessLog(path).endLeftovers();
    await new Promise((done) => setTimeout(done, 300));
    const alive = children.map(({ exitCode, signalCode }) => exitCode === null && signalCode === null);
    children.forEach((child) => child.kill());
    expect(ended).toBe(1);
    expect(alive).toEqual([false, true, true]);
    expect(await readFile(path, 'utf8')).toBe('[]');
  }, 30_000);
});
