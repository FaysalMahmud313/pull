import { lstat, mkdir, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Problem } from '../problem';
import { MEDIA } from './kinds';
import { cleanFileName } from './names';
import { isInside, isReallyInside } from './inside';

const MAX_PATH = 250;

export interface Delivery {
  file: string;
  jobFolder: string;
  root: string;
  subfolder: string | null;
  title: string;
  extension?: string;
}

export interface Delivered {
  path: string;
  bytes: number;
  extension: string;
  head: Buffer;
}

async function patiently<T>(action: () => Promise<T>): Promise<T> {
  for (let turn = 1; ; turn++) {
    try {
      return await action();
    } catch (error) {
      if (turn >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await wait(250);
    }
  }
}

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function deliver({ file, jobFolder, root, subfolder, title, extension: wantedExtension }: Delivery): Promise<Delivered> {
  const info = await lstat(file);
  if (!info.isFile() || !(await isReallyInside(jobFolder, file))) throw new Error('The finished file is not where it should be');
  const extension = wantedExtension ?? extname(file).slice(1).toLowerCase();
  if (wantedExtension === undefined && !MEDIA.has(extension)) throw new Error('The finished file has an unexpected type');

  const base = await realpath(root);
  const wanted = subfolder === null ? base : join(base, subfolder);
  await mkdir(wanted, { recursive: true });
  const folder = await realpath(wanted);
  if (subfolder === null ? folder !== base : !isInside(base, folder)) throw new Error('The save folder leads somewhere else');

  await patiently(() => writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')).catch(() => {
    throw new Problem('This disk cannot store the Windows safety mark for downloads. Choose a folder on another disk.');
  });

  const head = await readHead(file);
  const room = Math.min(150, MAX_PATH - folder.length - 1);
  if (room < 20) throw new Error('The save folder path is too long');
  for (let copy = 1; copy <= 999; copy++) {
    const suffix = copy === 1 ? '' : ` (${copy})`;
    const clean = cleanFileName(title, extension, room - suffix.length);
    const name = `${clean.slice(0, -extension.length - 1)}${suffix}.${extension}`;
    const path = join(folder, name);
    if (dirname(path) !== folder) throw new Error('The file name is not safe');
    try {
      await (await open(path, 'wx')).close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      await patiently(() => rename(file, path));
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
    return { path, bytes: info.size, extension, head };
  }
  throw new Error('Too many files have this name');
}
