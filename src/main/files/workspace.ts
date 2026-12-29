import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { ID } from '../schema';
import { isReallyInside } from './inside';

const run = promisify(execFile);
const PARENT = '.pull-temp';
const MARKER = 'pull-job.json';
const OWN_ENTRY = /^(?:media\.[\w.+-]+|pull-job\.json|tools)$/;

export interface Job {
  id: string;
  folder: string;
  tools: string;
}

interface JobRecord {
  id: string;
  root: string;
  token: string;
}

const isRecord = (value: unknown): value is JobRecord => {
  if (typeof value !== 'object' || value === null) return false;
  const { id, root, token } = value as Record<string, unknown>;
  return typeof id === 'string' && ID.test(id) && typeof root === 'string' && typeof token === 'string' && token.length === 64;
};

export class Workspace {
  private records: JobRecord[] = [];
  private saving: Promise<void> = Promise.resolve();
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly recordFile: string) {}

  async load(): Promise<void> {
    try {
      const saved: unknown = JSON.parse(await readFile(this.recordFile, 'utf8'));
      this.records = Array.isArray(saved) ? saved.filter(isRecord) : [];
    } catch {
      this.records = [];
    }
  }

  create(root: string): Promise<Job> {
    return this.oneAtATime(() => this.make(root));
  }

  remove(id: string): Promise<boolean> {
    return this.oneAtATime(() => this.discard(id));
  }

  private oneAtATime<T>(action: () => Promise<T>): Promise<T> {
    const result = this.turn.then(action, action);
    this.turn = result.catch(() => undefined);
    return result;
  }

  private async make(root: string): Promise<Job> {
    const base = await realpath(root);
    const parent = join(base, PARENT);
    await mkdir(parent).then(
      () => run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'attrib.exe'), ['+H', parent], { windowsHide: true }),
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      },
    );
    if ((await lstat(parent)).isSymbolicLink() || !(await isReallyInside(base, parent))) {
      throw new Error('The temporary folder is not safe to use');
    }
    const record: JobRecord = { id: randomUUID(), root: base, token: randomBytes(32).toString('hex') };
    this.records.push(record);
    await this.save();
    const folder = join(parent, record.id);
    await mkdir(folder);
    await writeFile(join(folder, MARKER), JSON.stringify({ id: record.id, token: record.token }), { flag: 'wx' });
    const tools = join(folder, 'tools');
    await mkdir(tools);
    return { id: record.id, folder, tools };
  }

  async reopen(id: string): Promise<Job | null> {
    const record = this.records.find((candidate) => candidate.id === id);
    if (!record || !(await this.isOwn(record).catch(() => false))) return null;
    const folder = join(resolve(record.root), PARENT, id);
    const tools = join(folder, 'tools');
    await rm(tools, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    await mkdir(tools);
    return { id, folder, tools };
  }

  private async discard(id: string): Promise<boolean> {
    const record = this.records.find((candidate) => candidate.id === id);
    if (!record) return false;
    const removed = await this.clean(record).catch(() => false);
    if (removed) {
      this.records = this.records.filter((candidate) => candidate !== record);
      await this.save();
    }
    return removed;
  }

  async removeAbandoned(keep: ReadonlySet<string> = new Set()): Promise<void> {
    for (const { id } of [...this.records]) if (!keep.has(id)) await this.remove(id);
  }

  private async isOwn({ id, root, token }: JobRecord): Promise<boolean> {
    const parent = join(resolve(root), PARENT);
    const folder = join(parent, id);
    for (const path of [parent, folder]) {
      const info = await lstat(path);
      if (!info.isDirectory() || info.isSymbolicLink()) return false;
    }
    if ((await realpath(folder)).toLowerCase() !== join(await realpath(dirname(parent)), PARENT, id).toLowerCase()) return false;

    const marker: unknown = JSON.parse(await readFile(join(folder, MARKER), 'utf8'));
    if (typeof marker !== 'object' || marker === null) return false;
    const proof = marker as Record<string, unknown>;
    return proof.id === id && proof.token === token;
  }

  private async clean(record: JobRecord): Promise<boolean> {
    const parent = join(resolve(record.root), PARENT);
    const folder = join(parent, record.id);
    const missing = await lstat(folder).then(
      () => false,
      (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
    );
    if (missing) return lstat(resolve(record.root)).then(() => true, () => false);
    if (!(await this.isOwn(record))) return false;

    const entries = await readdir(folder);
    const own = entries.filter((name) => OWN_ENTRY.test(name) && name !== MARKER);
    for (const name of own) {
      await rm(join(folder, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    if (entries.length > own.length + 1) return false;
    await rm(join(folder, MARKER));
    await rmdir(folder);
    await rmdir(parent).catch(() => undefined);
    return true;
  }

  private save(): Promise<void> {
    this.saving = this.saving
      .catch(() => undefined)
      .then(async () => {
        const partial = `${this.recordFile}.new`;
        await mkdir(dirname(this.recordFile), { recursive: true });
        await writeFile(partial, JSON.stringify(this.records));
        await rename(partial, this.recordFile);
      });
    return this.saving;
  }
}
