import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { cleanUp } from '../integration/clean-up';
import { fileSite, sampleBytes, type FileOptions } from '../integration/file-site';
import { makeMedia, mediaSite } from '../integration/media';
import { webServer } from '../integration/servers';

export { expect } from '@playwright/test';

interface Site {
  link(path: string): string;
  port: number;
  files: Record<string, FileOptions>;
}

type Launch = () => Promise<{ app: ElectronApplication; page: Page }>;

export const test = base.extend<{ app: ElectronApplication; page: Page; saveFolder: string; launch: Launch }, { site: Site }>({
  site: [
    async ({}, use) => {
      const folder = await mkdtemp(join(tmpdir(), 'pull-site-'));
      await makeMedia(folder);
      const media = mediaSite(folder);
      const own = fileSite({
        '/big.zip': { data: sampleBytes(9_000_000), bytesPerSecond: 300_000, version: '"1"' },
        '/huge.zip': { data: sampleBytes(30_000_000, 4), bytesPerSecond: 200_000, version: '"1"' },
        '/other.zip': { data: sampleBytes(9_000_000, 2), bytesPerSecond: 300_000, version: '"1"' },
        '/slow.mp4': { data: Buffer.concat([Buffer.from('\0\0\0\x18ftypmp42'), sampleBytes(9_000_000, 3)]), bytesPerSecond: 200_000, type: 'video/mp4' },
        '/slow-film': { data: Buffer.from('<html><title>Slow film</title><body><video src="/slow.mp4"></video></body></html>'), type: 'text/html' },
        '/report.pdf': { data: Buffer.from('%PDF-1.7 hello') },
        '/setup.exe': { data: Buffer.from('MZ hello') },
      });
      const server = await webServer((message, response) => {
        const { pathname } = new URL(message.url ?? '/', 'http://x');
        if (own.files[pathname]) own.handler(message, response);
        else void media(message, response);
      });
      await use({ port: server.port, files: own.files, link: (path) => `http://media.test:${server.port}${path}` });
      await server.close();
      await cleanUp(folder);
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  saveFolder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'pull-save-'));
    await mkdir(join(folder, 'save'));
    await use(join(folder, 'save'));
    await cleanUp(folder);
  },
  launch: async ({ site, saveFolder }, use) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'ELECTRON_RUN_AS_NODE'));
    const profile = await mkdtemp(join(tmpdir(), 'pull-test-'));
    const started: ElectronApplication[] = [];
    await use(async () => {
      const app = await _electron.launch({
        args: ['out/test/main.cjs'],
        env: {
          ...(env as Record<string, string>),
          PULL_TEST_PORT: String(site.port),
          PULL_TEST_FOLDER: saveFolder,
          PULL_TEST_PROFILE: profile,
        },
      });
      started.push(app);
      const page = await app.firstWindow();
      await app.evaluate(({ dialog }) => {
        const state = globalThis as unknown as { asked: unknown[]; answer: number };
        Object.assign(state, { asked: [], answer: 0 });
        dialog.showMessageBox = (async (_window: unknown, options: unknown) => {
          state.asked.push(options);
          return { response: state.answer, checkboxChecked: false };
        }) as typeof dialog.showMessageBox;
      });
      await page.getByRole('heading', { name: 'Pull', exact: true }).waitFor();
      return { app, page };
    });
    for (const app of started) await app.close().catch(() => undefined);
    await cleanUp(profile);
  },
  app: async ({ launch }, use) => {
    await use((await launch()).app);
  },
  page: async ({ app }, use) => {
    await use(await app.firstWindow());
  },
});
