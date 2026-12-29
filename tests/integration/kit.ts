import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { QualityId, SettingsView } from '../../src/shared/api';
import type { DownloadState, DownloadView } from '../../src/shared/downloads';
import { Downloads, type Risk } from '../../src/main/downloads';
import { Workspace } from '../../src/main/files/workspace';
import { Dialer, type DialerOptions } from '../../src/main/net/dialer';
import { NetworkFilter } from '../../src/main/net/filter';
import { FileEngine } from '../../src/main/ordinary/files';
import { Store, type Vault } from '../../src/main/store';
import { Toolbox } from '../../src/main/tools/toolbox';
import { YtDlpEngine } from '../../src/main/video/yt-dlp';
import { toolsFolder } from './media';

const scramble = (data: Buffer): Buffer => Buffer.from(data.map((byte) => byte ^ 0x5a));
export const testVault: Vault = {
  encrypt: (text) => scramble(Buffer.from(text)),
  decrypt: (data) => scramble(data).toString(),
};

export type Options = Partial<Pick<SettingsView, 'subfolders' | 'simultaneous' | 'history'>> & {
  dialer?: DialerOptions;
  vault?: Vault | null;
};

const open = new Set<() => Promise<void>>();
export const closeAll = () => Promise.all([...open].map((close) => close()));

export async function openPull(base: string, name: string, port: () => number, options: Options = {}) {
  const root = join(base, name, 'save');
  const profile = join(base, name, 'profile');
  const checkRoot = join(profile, 'checks');
  await Promise.all([mkdir(root, { recursive: true }), mkdir(checkRoot, { recursive: true })]);
  const dialer = new Dialer(
    options.dialer ?? {
      resolve: async (host) => (host === 'media.test' ? ['127.0.0.1'] : host === 'inside.test' ? ['192.168.0.10'] : host === 'isp.test' ? ['127.0.0.2'] : []),
      isAllowed: (address, target) => address === '127.0.0.1' && target === port(),
      isProvider: (address, target) => address === '127.0.0.2' && target === port(),
    },
  );
  const filter = new NetworkFilter(dialer);
  await filter.start();
  const workspace = new Workspace(join(profile, 'jobs.json'));
  await workspace.load();
  const store = new Store(join(profile, 'history.db'), options.vault === undefined ? testVault : options.vault);
  const toolbox = new Toolbox(toolsFolder);
  const history: DownloadView[] = [];
  const revealed: string[] = [];
  const opened: string[] = [];
  const recycled: string[] = [];
  const risks: Risk[] = [];
  const answers: boolean[] = [];
  const ended: DownloadView[] = [];
  const settings = { folder: root, subfolders: true, simultaneous: 3, history: true, ...options };
  const downloads = new Downloads({
    engines: { video: new YtDlpEngine(toolbox, filter), file: new FileEngine(filter) },
    dialer,
    workspace,
    store,
    settings,
    checkRoot,
    retrySeconds: [0.3],
    onChange: (list) => history.push(...list),
    onEnd: (download) => ended.push(download),
    reveal: (path) => revealed.push(path),
    open: async (path) => {
      opened.push(path);
      return '';
    },
    recycle: async (path) => void recycled.push(path),
    confirmRecycle: async () => true,
    confirmRisk: async (risk) => {
      risks.push(risk);
      return answers.shift() ?? true;
    },
  });
  await downloads.restore();
  const link = (path: string) => `http://media.test:${port()}${path}`;
  const view = (id?: string) => (id ? downloads.list().find((item) => item.id === id) : downloads.list()[0]);
  const until = async (state: DownloadState, { id, ms = 60_000 }: { id?: string; ms?: number } = {}): Promise<DownloadView> => {
    const end = Date.now() + ms;
    for (;;) {
      const now = view(id);
      if (now?.state === state) return now;
      if (now?.state === 'failed' || Date.now() > end) throw new Error(`stopped at ${now?.state}: ${now?.error} [${now ? downloads.details(now.id) : ''}]`);
      await new Promise((done) => setTimeout(done, 20));
    }
  };
  const begin = async (path: string, quality: QualityId) => {
    const result = await downloads.check(link(path));
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    const started = downloads.start(result.video.id, quality);
    if (!started.ok) throw new Error(started.message);
    return { ...result.video, download: downloads.list()[0]!.id };
  };
  let closing: Promise<void> | null = null;
  const shut = async () => {
    await downloads.close();
    filter.stop();
    store.close();
  };
  const close = () => (closing ??= shut());
  open.add(close);
  return { root, profile, checkRoot, downloads, filter, workspace, store, settings, history, ended, revealed, opened, recycled, risks, answers, link, view, until, begin, close };
}
