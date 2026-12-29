import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'vendor');
export const toolsFolder = join(vendor, 'tools');

export const readPins = async () => JSON.parse(await readFile(join(root, 'tools.json'), 'utf8'));

export async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

const matches = async (file, expected) => {
  try {
    return (await sha256(file)) === expected;
  } catch {
    return false;
  }
};

export async function toolsAreVerified(folder = toolsFolder) {
  const pins = await readPins();
  const checks = Object.values(pins).flatMap(({ files }) =>
    Object.entries(files).map(([name, expected]) => matches(join(folder, name), expected)),
  );
  return (await Promise.all(checks)).every(Boolean);
}

async function fetchTool(name, { url, sha256: expected, files }) {
  const wanted = Object.entries(files);
  const ready = await Promise.all(wanted.map(([file, hash]) => matches(join(toolsFolder, file), hash)));
  if (ready.every(Boolean)) return `${name}: already verified`;

  const folder = join(vendor, 'downloads', name);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const archive = join(folder, basename(new URL(url).pathname));
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok || !response.url.startsWith('https://')) throw new Error(`${name}: download failed`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
    if (!(await matches(archive, expected))) throw new Error(`${name}: the checksum does not match`);

    let source = folder;
    if (archive.endsWith('.zip')) {
      source = join(folder, 'files');
      await mkdir(source);
      const tar = join(process.env.SystemRoot, 'System32', 'tar.exe');
      const members = (await run(tar, ['-tf', archive])).stdout.split(/\r?\n/);
      for (const [file] of wanted) {
        const found = members.filter((member) => member === file || member.endsWith(`/${file}`));
        if (found.length !== 1 || !/^[\w./-]+$/.test(found[0]) || found[0].includes('..')) {
          throw new Error(`${name}: unexpected archive contents`);
        }
        const depth = found[0].split('/').length - 1;
        await run(tar, ['-xf', archive, '-C', source, `--strip-components=${depth}`, found[0]]);
      }
    }
    await mkdir(toolsFolder, { recursive: true });
    for (const [file, hash] of wanted) {
      if (!(await matches(join(source, file), hash))) throw new Error(`${name}: ${file} does not match its checksum`);
      const partial = join(toolsFolder, `${file}.new`);
      await copyFile(join(source, file), partial);
      await rename(partial, join(toolsFolder, file));
    }
    return `${name}: verified`;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pins = await readPins();
  const results = await Promise.allSettled(Object.entries(pins).map(([name, pin]) => fetchTool(name, pin)));
  for (const result of results) console.log(result.status === 'fulfilled' ? result.value : `FAILED ${result.reason.message}`);
  process.exit(results.every(({ status }) => status === 'fulfilled') ? 0 : 1);
}
