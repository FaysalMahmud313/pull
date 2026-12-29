import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';

export function isInside(folder: string, target: string): boolean {
  const path = relative(folder, target);
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export async function isReallyInside(folder: string, target: string): Promise<boolean> {
  return isInside(await realpath(folder), await realpath(target));
}
