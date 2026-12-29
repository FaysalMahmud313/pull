import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

export async function buildBrowser({ outDir = join(root, 'out', 'browser'), profile } = {}) {
  const app = JSON.parse(await readFile(join(root, 'app.config.json'), 'utf8'));
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const values = {
    NAME: app.name,
    SLUG: app.slug,
    HOST: app.appId,
    ID: app.extension.id,
    KEY: app.extension.key,
    VERSION: version,
    PROFILE: (profile ?? app.name).replaceAll('\\', '\\\\'),
  };
  const filled = async (file) => (await readFile(join(root, 'browser', file), 'utf8')).replace(/@([A-Z]+)@/g, (_all, name) => values[name]);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'extension', 'icons'), { recursive: true });
  for (const file of ['manifest.json', 'worker.js']) await writeFile(join(outDir, 'extension', file), await filled(join('extension', file)));
  for (const file of await readdir(join(root, 'browser', 'extension', 'icons'))) {
    await copyFile(join(root, 'browser', 'extension', 'icons', file), join(outDir, 'extension', 'icons', file));
  }
  const program = `${app.slug}-link.exe`;
  const source = join(outDir, 'Link.cs');
  await writeFile(source, await filled('Link.cs'));
  await run(compiler, ['/nologo', '/optimize+', '/warnaserror+', '/target:winexe', '/platform:anycpu', `/win32icon:${join(root, 'build', 'icon.ico')}`, `/out:${join(outDir, program)}`, source]);
  await rm(source);
  await writeFile(
    join(outDir, 'host.json'),
    JSON.stringify({ name: app.appId, description: `Sends links to ${app.name}`, path: program, type: 'stdio', allowed_origins: [`chrome-extension://${app.extension.id}/`] }, null, 2),
  );
  return outDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildBrowser();
