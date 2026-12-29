import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deliver } from '../../src/main/files/deliver';
import { Workspace } from '../../src/main/files/workspace';
import { Toolbox } from '../../src/main/tools/toolbox';

let base = '';
let save = '';
let outside = '';
let records = '';
const text = (path: string) => readFile(path, 'utf8').catch(() => null);

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'pull-files-'));
  save = join(base, 'save');
  outside = join(base, 'outside');
  records = join(base, 'profile', 'jobs.json');
  await Promise.all([mkdir(save), mkdir(outside)]);
  await writeFile(join(outside, 'precious.txt'), 'keep');
});
afterEach(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('temporary files', () => {
  it('removes its own abandoned work after a restart', async () => {
    const job = await new Workspace(records).create(save);
    await writeFile(join(job.folder, 'media.f137.mp4.part'), 'partial');
    await writeFile(join(job.tools, 'x.tmp'), 'x');
    const later = new Workspace(records);
    await later.load();
    await later.removeAbandoned();
    expect(await readdir(save)).toEqual([]);
  });

  it('keeps files it did not create', async () => {
    const workspace = new Workspace(records);
    const job = await workspace.create(save);
    await writeFile(join(job.folder, 'my notes.txt'), 'keep');
    await writeFile(join(save, '.pull-temp', 'other.txt'), 'keep');
    expect(await workspace.remove(job.id)).toBe(false);
    expect(await text(join(job.folder, 'my notes.txt'))).toBe('keep');
    expect(await text(join(save, '.pull-temp', 'other.txt'))).toBe('keep');
  });

  it('deletes nothing without a matching marker', async () => {
    const workspace = new Workspace(records);
    const job = await workspace.create(save);
    await writeFile(join(job.folder, 'media.mp4'), 'data');
    await writeFile(join(job.folder, 'pull-job.json'), JSON.stringify({ id: job.id, token: '0'.repeat(64) }));
    expect(await workspace.remove(job.id)).toBe(false);
    expect(await text(join(job.folder, 'media.mp4'))).toBe('data');
  });

  it('never follows links while cleaning', async () => {
    const workspace = new Workspace(records);
    const job = await workspace.create(save);
    await rm(job.tools, { recursive: true });
    await symlink(outside, job.tools, 'junction');
    await symlink(outside, join(job.folder, 'media.link'), 'junction');
    expect(await workspace.remove(job.id)).toBe(true);
    expect(await text(join(outside, 'precious.txt'))).toBe('keep');
  });

  it('leaves a job folder that was replaced by a link', async () => {
    const workspace = new Workspace(records);
    const job = await workspace.create(save);
    await copyFile(join(job.folder, 'pull-job.json'), join(outside, 'pull-job.json'));
    await writeFile(join(outside, 'media.mp4'), 'keep');
    await rm(job.folder, { recursive: true });
    await symlink(outside, job.folder, 'junction');
    expect(await workspace.remove(job.id)).toBe(false);
    expect(await text(join(outside, 'media.mp4'))).toBe('keep');
  });

  it('refuses a temporary folder that leads elsewhere', async () => {
    await symlink(outside, join(save, '.pull-temp'), 'junction');
    await expect(new Workspace(records).create(save)).rejects.toThrow();
    expect(await readdir(outside)).toEqual(['precious.txt']);
  });

  it('ignores forged records', async () => {
    await mkdir(join(base, 'profile'));
    await writeFile(records, JSON.stringify([{ id: '../../outside', root: save, token: '0'.repeat(64) }, { id: 5 }, null]));
    const workspace = new Workspace(records);
    await workspace.load();
    await workspace.removeAbandoned();
    expect(await text(join(outside, 'precious.txt'))).toBe('keep');
  });
});

describe('finished files', () => {
  const finished = async (name = 'media.mp4', data = 'video') => {
    const job = await new Workspace(records).create(save);
    const file = join(job.folder, name);
    await writeFile(file, data);
    return { file, jobFolder: job.folder, root: save, subfolder: 'Videos' };
  };

  it('saves with a safe name and the Windows safety mark', async () => {
    const { path, bytes } = await deliver({ ...(await finished()), title: '../../evil:name' });
    expect(path).toBe(join(save, 'Videos', '-..-evil-name.mp4'));
    expect(bytes).toBe(5);
    expect(await text(`${path}:Zone.Identifier`)).toContain('ZoneId=3');
  });

  it('never overwrites', async () => {
    await mkdir(join(save, 'Videos'));
    await writeFile(join(save, 'Videos', 'Film.mp4'), 'mine');
    const { path } = await deliver({ ...(await finished()), title: 'Film' });
    expect(path).toBe(join(save, 'Videos', 'Film (2).mp4'));
    expect(await text(join(save, 'Videos', 'Film.mp4'))).toBe('mine');
  });

  it('refuses a save folder that leads elsewhere', async () => {
    await symlink(outside, join(save, 'Videos'), 'junction');
    await expect(deliver({ ...(await finished()), title: 'Film' })).rejects.toThrow();
    expect(await readdir(outside)).toEqual(['precious.txt']);
  });

  it('refuses unexpected types and files outside the job', async () => {
    await expect(deliver({ ...(await finished('media.exe')), title: 'Film' })).rejects.toThrow();
    const job = await finished();
    await writeFile(join(outside, 'media.mp4'), 'x');
    await expect(deliver({ ...job, file: join(outside, 'media.mp4'), title: 'Film' })).rejects.toThrow();
  });
});

describe('tool checksums', () => {
  it('refuses a changed or missing tool', async () => {
    const toolbox = new Toolbox(base);
    await expect(toolbox.verify('yt-dlp.exe')).rejects.toThrow('missing');
    await writeFile(join(base, 'yt-dlp.exe'), 'tampered');
    await expect(toolbox.verify('yt-dlp.exe')).rejects.toThrow('changed');
  });
});
