import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { sha256 } from './fetch-tools.mjs';

export async function fingerprint(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const pairs = await Promise.all(files.map(async (file) => [relative(folder, file).replaceAll('\\', '/'), await sha256(file)]));
  return Object.fromEntries(pairs.sort(([a], [b]) => (a < b ? -1 : 1)));
}
