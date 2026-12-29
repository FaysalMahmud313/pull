import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { buildBrowser } from './build-browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KINDS = ['dev', 'test', 'release'];

export async function buildApp(kind) {
  if (!KINDS.includes(kind)) throw new Error(`Build kind must be one of: ${KINDS.join(', ')}`);
  const outDir = join(root, 'out', kind);
  const define = { __BUILD_KIND__: JSON.stringify(kind) };
  const shared = { configFile: false, envDir: false, logLevel: 'warn', define, mode: 'production' };
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const node = (entry, file) =>
    build({
      ...shared,
      root,
      publicDir: false,
      ssr: { noExternal: true },
      build: {
        ssr: join(root, entry),
        outDir,
        emptyOutDir: false,
        target: 'node24',
        minify: false,
        rolldownOptions: {
          external: ['electron', /^node:/],
          output: { format: 'cjs', entryFileNames: file, codeSplitting: false },
        },
      },
    });

  const renderer = join(root, 'src', 'renderer');
  const input = { main: join(renderer, 'index.html') };
  if (kind === 'dev') input.animation = join(renderer, 'animation', 'index.html');

  await Promise.all([
    node('src/main/index.ts', 'main.cjs'),
    node('src/preload/index.ts', 'preload.cjs'),
    build({
      ...shared,
      root: renderer,
      publicDir: false,
      build: {
        outDir: join(outDir, 'renderer'),
        emptyOutDir: false,
        target: 'chrome156',
        assetsInlineLimit: 0,
        modulePreload: { polyfill: false },
        rolldownOptions: { input },
      },
    }),
  ]);
  await buildBrowser();
  await writeFile(join(outDir, 'build.json'), JSON.stringify({ kind }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildApp(process.argv[2]);
}
