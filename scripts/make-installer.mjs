import { readFile, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { build } from 'electron-builder';
import config from '../electron-builder.config.mjs';
import { sha256 } from './fetch-tools.mjs';
import { fingerprint } from './fingerprint.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'dist', 'win-unpacked');
const checked = await readFile(join(root, 'dist', 'checked.json'), 'utf8').then(JSON.parse, () => null);
if (!checked || !isDeepStrictEqual(checked, await fingerprint(app))) {
  throw new Error('Run npm run check:release first. The installer is only made from a checked release.');
}
const made = await build({ config, projectDir: root, prepackaged: app, win: ['nsis'], x64: true, publish: 'never' });
for (const file of made.filter((name) => name.endsWith('.exe'))) {
  const visible = join(root, basename(file));
  await rename(file, visible);
  console.log(`${visible}\nSHA-256 ${await sha256(visible)}`);
}
