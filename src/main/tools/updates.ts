import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VideoToolView } from '../../shared/api';
import type { Dialer } from '../net/dialer';
import { safeFetch } from '../net/fetch';
import type { Store } from '../store';
import { toolEnvironment } from './environment';
import { runTool } from './process';
import { checksumFrom, isSignedByYtDlp } from './signature';
import type { Toolbox } from './toolbox';

const NAME = 'yt-dlp.exe';
const HOME = 'https://github.com/yt-dlp/yt-dlp/releases';
const HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const VERSION = /^\d{4}\.\d{2}\.\d{2}(?:\.\d{1,6})?$/;
const DAY = 86_400_000;
const NOBODY = 'http://127.0.0.1:1';

export const isAllowedUpdateUrl = (url: URL): boolean => url.protocol === 'https:' && url.port === '' && HOSTS.has(url.hostname);

export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [candidate, current].map((version) => version.split('.').map(Number)) as [number[], number[]];
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if ((a[k] ?? 0) !== (b[k] ?? 0)) return (a[k] ?? 0) > (b[k] ?? 0);
  }
  return false;
}

export interface UpdateSource {
  latest(): Promise<string>;
  file(version: string, name: string, maxBytes: number): Promise<Buffer>;
}

export function githubSource(dialer: Dialer): UpdateSource {
  return {
    async latest() {
      const { url } = await safeFetch(dialer, `${HOME}/latest`, { maxBytes: 0, headersOnly: true, isAllowed: isAllowedUpdateUrl });
      return /\/releases\/tag\/([^/?#]+)$/.exec(url)?.[1] ?? '';
    },
    async file(version, name, maxBytes) {
      const link = `${HOME}/download/${version}/${name}`;
      return (await safeFetch(dialer, link, { maxBytes, timeoutMs: 600_000, isAllowed: isAllowedUpdateUrl })).body;
    },
  };
}

export class VideoToolUpdates {
  private installed: string[] = [];
  private busy = false;
  private message = '';

  constructor(
    private readonly options: {
      folder: string;
      bundled: string;
      toolbox: Toolbox;
      store: Store;
      source: UpdateSource;
      onChange(): void;
      jwk?: { kty: string; n: string; e: string };
    },
  ) {}

  view(): VideoToolView {
    return { version: this.current, previous: this.previous, busy: this.busy, message: this.message };
  }

  private get current(): string {
    return this.installed[0] ?? this.options.bundled;
  }

  private get previous(): string | null {
    return this.installed.length === 0 ? null : (this.installed[1] ?? this.options.bundled);
  }

  async load(): Promise<void> {
    const { folder, bundled } = this.options;
    await mkdir(folder, { recursive: true });
    const names = await readdir(folder);
    for (const name of names) if (name.endsWith('.new')) await rm(join(folder, name), { recursive: true, force: true });
    const versions = names.filter((name) => VERSION.test(name) && isNewer(name, bundled)).sort((a, b) => (isNewer(a, b) ? -1 : 1));
    this.installed = [];
    for (const version of versions) if (await this.checksum(version)) this.installed.push(version);
    await this.apply();
  }

  get isDue(): boolean {
    const last = this.options.store.settings().videoToolChecked;
    return typeof last !== 'number' || Date.now() - last > DAY || last > Date.now();
  }

  async update(asked: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.say('Checking for a newer video tool.');
    const { source, store, toolbox } = this.options;
    try {
      const latest = await source.latest();
      if (!VERSION.test(latest)) throw new Error('Unexpected version');
      store.saveSetting('videoToolChecked', Date.now());
      if (!asked && store.settings().videoToolSkipped === latest) {
        this.message = '';
        return;
      }
      if (!isNewer(latest, this.current)) {
        this.message = 'You have the latest version.';
        return;
      }
      this.say(`Downloading version ${latest}.`);
      await this.install(latest);
      this.installed.unshift(latest);
      await this.apply();
      for (const old of this.installed.splice(2)) await rm(join(this.options.folder, old), { recursive: true, force: true }).catch(() => undefined);
      await toolbox.verify(NAME);
      this.message = `Updated to version ${latest}.`;
    } catch {
      this.message = `The update did not work, so Pull keeps version ${this.current}.`;
    } finally {
      this.busy = false;
      this.options.onChange();
    }
  }

  async restorePrevious(): Promise<void> {
    if (this.busy) return;
    const bad = this.installed.shift();
    if (!bad) return;
    this.options.store.saveSetting('videoToolSkipped', bad);
    await rm(join(this.options.folder, bad, 'sums'), { force: true }).catch(() => undefined);
    await this.apply();
    await rm(join(this.options.folder, bad), { recursive: true, force: true }).catch(() => undefined);
    this.say(`Went back to version ${this.current}.`);
  }

  private say(message: string): void {
    this.message = message;
    this.options.onChange();
  }

  private async checksum(version: string): Promise<string | null> {
    const folder = join(this.options.folder, version);
    try {
      const [sums, signature] = await Promise.all([readFile(join(folder, 'sums')), readFile(join(folder, 'sums.sig'))]);
      return isSignedByYtDlp(sums, signature, this.options.jwk) ? checksumFrom(sums, NAME) : null;
    } catch {
      return null;
    }
  }

  private async apply(): Promise<void> {
    const { toolbox, folder } = this.options;
    while (this.installed.length > 0) {
      const version = this.installed[0]!;
      const checksum = await this.checksum(version);
      if (checksum) {
        toolbox.replace(NAME, join(folder, version, NAME), checksum);
        if (await toolbox.verify(NAME).then(() => true, () => false)) return;
      }
      this.installed.shift();
    }
    toolbox.restore(NAME);
  }

  private async install(version: string): Promise<void> {
    const { source, folder, jwk } = this.options;
    const [sums, signature] = await Promise.all([
      source.file(version, 'SHA2-256SUMS', 100_000),
      source.file(version, 'SHA2-256SUMS.sig', 10_000),
    ]);
    if (!isSignedByYtDlp(sums, signature, jwk)) throw new Error('Wrong signature');
    const expected = checksumFrom(sums, NAME);
    if (!expected) throw new Error('No checksum');
    const program = await source.file(version, NAME, 100_000_000);
    if (createHash('sha256').update(program).digest('hex') !== expected) throw new Error('Wrong checksum');

    const partial = join(folder, `${version}.new`);
    const target = join(folder, version);
    await rm(partial, { recursive: true, force: true });
    try {
      const temp = join(partial, 'temp');
      await mkdir(temp, { recursive: true });
      await Promise.all([
        writeFile(join(partial, NAME), program, { flag: 'wx' }),
        writeFile(join(partial, 'sums'), sums),
        writeFile(join(partial, 'sums.sig'), signature),
      ]);
      await this.options.toolbox.verifyFile(join(partial, NAME), expected);
      const { code, output } = await runTool({
        file: join(partial, NAME),
        args: ['--ignore-config', '--no-plugin-dirs', '--version'],
        input: '',
        env: toolEnvironment(NOBODY, temp),
        cwd: temp,
        signal: AbortSignal.timeout(60_000),
        maxOutput: 1000,
        silenceMs: 60_000,
      });
      if (code !== 0 || output.trim() !== version) throw new Error('The new version does not start');
      await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      await rm(target, { recursive: true, force: true });
      await rename(partial, target);
    } catch (error) {
      await rm(partial, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
      throw error;
    }
  }
}
