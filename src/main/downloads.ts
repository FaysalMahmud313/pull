import { randomUUID } from 'node:crypto';
import { access, constants, mkdir, stat, statfs } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { ActionResult, LinkResult, QualityId, SettingsView } from '../shared/api';
import type { DownloadState, DownloadView } from '../shared/downloads';
import { checkLink } from '../shared/link';
import type { DownloadEngine, EngineProgress } from './engine';
import { deliver } from './files/deliver';
import { folderOf, isReadByWindows, judge, kindOf } from './files/kinds';
import { cleanFileName, cleanText } from './files/names';
import { syncService } from './files/synced';
import type { Job, Workspace } from './files/workspace';
import { fetchProblem, inspectLink, isPage, isPlaylist, type FoundFile } from './inspect';
import { Refusal, type Dialer } from './net/dialer';
import { FetchFailure } from './net/fetch';
import { Problem, refusalProblem } from './problem';
import { canMove, move } from './state';
import type { SavedDownload, Store } from './store';
import { ToolProblem } from './tools/toolbox';
import { CombinedProgress } from './video/progress';
import { findQualities, type Choice } from './video/qualities';
import { loadThumbnail } from './video/thumbnail';
import type { YtDlpEngine } from './video/yt-dlp';

const MAX_LIST = 500;
const PUSH_MS = 200;
const TICK_MS = 1000;
const SAVE_MS = 3000;
const QUIET_MS = 3000;
const STALLED_MS = 12_000;
const SPARE_BYTES = 200_000_000;
const MAX_ATTEMPTS = 40;
const RETRY_SECONDS = [1, 2, 4, 8, 15, 30];

export interface Risk {
  insecure: string | null;
  server: string | null;
}

interface Checked {
  id: string;
  link: string;
  provider: boolean;
  title: string;
  extension: string;
  choices: Choice[];
  file: FoundFile | null;
}

interface Item {
  saved: SavedDownload;
  progress: CombinedProgress;
  parts: number[];
  speed: number;
  canOpen: boolean;
  abort: AbortController | null;
  finished: Promise<void> | null;
  attempts: number;
  grewAt: number;
  savedAt: number;
  server: string | null;
}

export interface DownloadsOptions {
  engines: { video: YtDlpEngine; file: DownloadEngine };
  dialer: Dialer;
  workspace: Workspace;
  store: Store;
  settings: Readonly<Pick<SettingsView, 'folder' | 'subfolders' | 'simultaneous' | 'history'>>;
  checkRoot: string;
  onChange(downloads: DownloadView[]): void;
  onEnd?(download: DownloadView): void;
  reveal(path: string): void;
  open(path: string): Promise<string>;
  recycle(path: string): Promise<void>;
  confirmRecycle(name: string): Promise<boolean>;
  confirmRisk(risk: Risk, signal?: AbortSignal): Promise<boolean>;
  retrySeconds?: readonly number[];
}

const no = (message: string): ActionResult => ({ ok: false, message });
const YES: ActionResult = { ok: true };
const GONE = 'This download is no longer in the list.';

function toProblem(error: unknown): Problem {
  if (error instanceof Problem) return error;
  if (error instanceof Refusal) return refusalProblem(error);
  if (error instanceof FetchFailure) return fetchProblem(error);
  if (error instanceof ToolProblem) {
    return new Problem('A tool that Pull uses is missing or was changed, so Pull stopped. Install Pull again.', { details: error.message });
  }
  const { code = '', message = '' } = (error ?? {}) as NodeJS.ErrnoException;
  const details = `${code} ${message}`.trim();
  if (code === 'ENOSPC') return new Problem('The disk is full. Free some space and try again.', { details });
  if (['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR'].includes(code)) {
    return new Problem('Pull cannot save to this folder. Check that it exists and that you can save files there.', { details });
  }
  return new Problem('Something went wrong while saving. Try again.', { details });
}

const isFile = (path: string): Promise<boolean> => stat(path).then((info) => info.isFile(), () => false);

export class Downloads {
  private readonly items = new Map<string, Item>();
  private checked: Checked | null = null;
  private checking: AbortController | null = null;
  private pushTimer: NodeJS.Timeout | null = null;
  private readonly ticker = setInterval(() => this.tick(), TICK_MS);
  private closed = false;

  constructor(private readonly options: DownloadsOptions) {}

  async restore(): Promise<void> {
    const { store, workspace } = this.options;
    for (const saved of store.downloads()) {
      if (!['done', 'failed', 'paused'].includes(saved.state)) saved.state = 'queued';
      const item = this.add(saved);
      if (saved.state === 'done') item.canOpen = saved.warning === null && judge(saved.extension, Buffer.alloc(0)).canOpen;
    }
    await workspace.removeAbandoned(new Set([...this.items.values()].flatMap(({ saved }) => saved.job ?? [])));
    this.push();
    this.startNext();
  }

  list(): DownloadView[] {
    return [...this.items.values()].map((item) => this.view(item)).reverse();
  }

  cancelCheck(): void {
    this.checking?.abort();
    this.checking = null;
    this.checked = null;
  }

  async check(link: string): Promise<LinkResult> {
    this.cancelCheck();
    const checked = checkLink(link);
    if (!checked.ok) return { status: 'problem', message: checked.message };
    const checking = new AbortController();
    this.checking = checking;
    const { signal } = checking;
    try {
      const risk = await this.riskOf(checked.url);
      if (risk && !(await this.options.confirmRisk(risk, signal))) return { status: 'cancelled' };
      if (signal.aborted) return { status: 'cancelled' };
      const provider = Boolean(risk?.server);
      try {
        return await this.look(checked.url, provider, signal);
      } catch (error) {
        const { server } = toProblem(error);
        if (provider || !server || signal.aborted) throw error;
        if (!(await this.options.confirmRisk({ insecure: null, server }, signal)) || signal.aborted) return { status: 'cancelled' };
        return await this.look(checked.url, true, signal);
      }
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' };
      const problem = toProblem(error);
      return { status: 'problem', message: problem.message, ...(problem.details ? { details: problem.details } : {}) };
    } finally {
      if (this.checking === checking) this.checking = null;
    }
  }

  private async look(link: string, provider: boolean, signal: AbortSignal): Promise<LinkResult> {
    const id = randomUUID();
    const notes = this.notes();
    const dialer = this.dialerFor(provider);
    const file = await this.inspect(dialer, link, signal);
    const fileChoice = (quality: QualityId, label: string): Choice => ({
      id: quality,
      label,
      bytes: file?.bytes ?? null,
      estimated: false,
      parts: [{ id: 'file', bytes: file?.bytes ?? null }],
    });
    const isVideoFile = file !== null && file.type.startsWith('video/') && !isPlaylist(file);
    const isOtherFile = file !== null && !isVideoFile && !isPlaylist(file) && (file.attachment || !isPage(file));

    if (file && isOtherFile) {
      const title = cleanText(file.title, 300) || 'Download';
      if (signal.aborted) return { status: 'cancelled' };
      if (isReadByWindows(title, file.extension)) {
        throw new Problem('This is a Windows shortcut or settings file. Windows can act on it without a click, so Pull does not save it.');
      }
      const { warning } = judge(file.extension, Buffer.alloc(0));
      const choices = [fileChoice('file', 'File')];
      this.checked = { id, link, provider, title, extension: file.extension, choices, file };
      return {
        status: 'ready',
        video: {
          id,
          title: cleanFileName(title, file.extension),
          kind: kindOf(file.extension),
          durationSeconds: null,
          thumbnail: null,
          qualities: choices.map(({ id: quality, label, bytes, estimated }) => ({ id: quality, label, bytes, estimated })),
          notes: warning ? [warning, ...notes] : notes,
        },
      };
    }

    const info = await this.probe(link, provider, signal).catch((error: unknown) => {
      if (!isVideoFile || signal.aborted || toProblem(error).server) throw error;
      return {} as Record<string, unknown>;
    });
    const duration = typeof info.duration === 'number' && info.duration > 0 && info.duration < 1e7 ? info.duration : null;
    let choices = findQualities(info.formats, duration);
    if (info._type === 'playlist') throw new Problem('This link is a list of videos. Paste the link of one video.');
    if (info.is_live === true) throw new Problem('Live videos cannot be saved yet. Try again when it has ended.');
    if (file && isVideoFile) {
      const audio = choices.filter((choice) => choice.id === 'audio');
      const label = choices.find((choice) => choice.id !== 'audio')?.label ?? 'Original';
      choices = [fileChoice('best', label), ...audio];
    }
    if (choices.length === 0) {
      throw new Problem(
        info._has_drm === true ? 'This video is protected, so it cannot be saved.' : 'Pull found no video at this link.',
      );
    }
    const named = typeof info.title === 'string' && !isVideoFile ? info.title : (file?.title ?? '');
    const title = cleanText(named, 300) || 'Video';
    const thumbnail = await loadThumbnail(dialer, info.thumbnail, signal);
    if (signal.aborted) return { status: 'cancelled' };
    this.checked = { id, link, provider, title, extension: isVideoFile ? file.extension : 'mp4', choices, file: isVideoFile ? file : null };
    return {
      status: 'ready',
      video: {
        id,
        title,
        kind: 'video',
        durationSeconds: duration,
        thumbnail,
        qualities: choices.map(({ id: quality, label, bytes, estimated }) => ({ id: quality, label, bytes, estimated })),
        notes,
      },
    };
  }

  start(checkedId: string, quality: QualityId): ActionResult {
    const checked = this.checked;
    if (this.closed || !checked || checked.id !== checkedId) return no('Check the link again first.');
    const choice = checked.choices.find(({ id }) => id === quality);
    if (!choice) return no('This quality is not available.');
    if (this.items.size >= MAX_LIST) return no('The list is full. Clear the history in Settings first.');
    this.checked = null;
    const engine = checked.file && choice.id !== 'audio' ? 'file' : 'video';
    const extension = choice.id === 'audio' ? 'mp3' : checked.extension;
    const item = this.add({
      id: randomUUID(),
      created: Date.now(),
      link: checked.link,
      provider: checked.provider,
      engine,
      title: checked.title,
      name: cleanFileName(checked.title, extension),
      extension,
      kind: engine === 'file' ? kindOf(extension) : choice.id === 'audio' ? 'audio' : 'video',
      choice,
      state: 'queued',
      partsDone: {},
      doneBytes: 0,
      totalBytes: choice.parts.reduce<number | null>((sum, { bytes }) => (sum === null || bytes === null ? null : sum + bytes), 0),
      root: this.options.settings.folder,
      job: null,
      path: null,
      version: engine === 'file' ? (checked.file?.version ?? null) : null,
      error: null,
      details: null,
      warning: null,
    });
    this.save(item);
    this.push();
    this.startNext();
    return YES;
  }

  pause(id: string): ActionResult {
    const item = this.items.get(id);
    if (!item) return no(GONE);
    if (item.saved.state === 'paused') return YES;
    if (!canMove(item.saved.state, 'paused')) return no('This download is almost finished.');
    item.speed = 0;
    this.setState(item, 'paused');
    item.abort?.abort();
    return YES;
  }

  async retry(id: string): Promise<ActionResult> {
    const item = this.items.get(id);
    if (item?.server && item.saved.state === 'failed') {
      if (!(await this.options.confirmRisk({ insecure: null, server: item.server }))) return YES;
      item.saved.provider = true;
    }
    return this.resume(id);
  }

  resume(id: string): ActionResult {
    const item = this.items.get(id);
    if (!item) return no(GONE);
    if (item.saved.state !== 'paused' && item.saved.state !== 'failed') return YES;
    item.attempts = 0;
    item.server = null;
    Object.assign(item.saved, { error: null, details: null });
    this.setState(item, 'queued');
    this.startNext();
    return YES;
  }

  async askAgain(id: string): Promise<ActionResult> {
    const saved = this.items.get(id)?.saved;
    if (saved?.state !== 'done') return this.again(id);
    const { protocol, hostname } = new URL(saved.link);
    const found = await this.riskOf(saved.link).catch(() => null);
    const insecure = protocol === 'http:' ? hostname : null;
    const server = found?.server ?? (saved.provider ? hostname : null);
    if ((insecure || server) && !(await this.options.confirmRisk({ insecure, server }))) return YES;
    saved.provider = server !== null;
    return this.again(id);
  }

  again(id: string): ActionResult {
    const item = this.items.get(id);
    if (!item) return no(GONE);
    if (item.saved.state !== 'done') return no('This download has not finished yet.');
    Object.assign(item.saved, { warning: null, path: null, root: this.options.settings.folder });
    this.reset(item);
    item.attempts = 0;
    this.setState(item, 'queued');
    this.startNext();
    return YES;
  }

  pauseAll(): void {
    for (const id of this.items.keys()) this.pause(id);
  }

  resumeAll(): void {
    for (const [id, { saved }] of this.items) if (saved.state === 'paused') this.resume(id);
  }

  async remove(id: string): Promise<ActionResult> {
    const item = this.items.get(id);
    if (!item) return no(GONE);
    this.items.delete(id);
    this.options.store.remove(id);
    item.abort?.abort();
    this.push();
    await item.finished;
    if (item.saved.job) await this.options.workspace.remove(item.saved.job);
    this.startNext();
    return YES;
  }

  async clearHistory(): Promise<void> {
    const ended = [...this.items.values()].filter(({ saved }) => saved.state === 'done' || saved.state === 'failed');
    await Promise.all(ended.map(({ saved }) => this.remove(saved.id)));
  }

  applyHistorySetting(): void {
    for (const item of this.items.values()) this.save(item);
  }

  async show(id: string): Promise<ActionResult> {
    return this.withFile(id, async (path) => {
      this.options.reveal(path);
      return YES;
    });
  }

  async open(id: string): Promise<ActionResult> {
    const item = this.items.get(id);
    if (item && !item.canOpen) return no('Pull does not open this type of file. Use Show in folder.');
    return this.withFile(id, async (path) => {
      const problem = await this.options.open(path);
      return problem ? no('Windows could not open this file. Use Show in folder.') : YES;
    });
  }

  async recycle(id: string): Promise<ActionResult> {
    return this.withFile(id, async (path) => {
      if (!(await this.options.confirmRecycle(basename(path)))) return YES;
      try {
        await this.options.recycle(path);
      } catch {
        return no('Windows could not move this file to the Recycle Bin. It may be open in another app.');
      }
      return this.remove(id);
    });
  }

  details(id: string): string {
    return this.items.get(id)?.saved.details ?? '';
  }

  settingsChanged(): void {
    this.startNext();
  }

  get active(): number {
    return [...this.items.values()].filter(({ finished }) => finished !== null).length;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.cancelCheck();
    clearInterval(this.ticker);
    for (const { abort } of this.items.values()) abort?.abort();
    await Promise.all([...this.items.values()].map(({ finished }) => finished));
    for (const item of this.items.values()) this.save(item);
  }

  private add(saved: SavedDownload): Item {
    const parts = saved.choice.parts.map((part) => ({ ...part }));
    const item: Item = {
      saved,
      progress: new CombinedProgress(parts, saved.partsDone),
      parts: Array<number>(8).fill(saved.state === 'done' ? 1 : 0),
      speed: 0,
      canOpen: false,
      abort: null,
      finished: null,
      attempts: 0,
      grewAt: 0,
      savedAt: 0,
      server: null,
    };
    if (saved.state !== 'done') this.fillParts(item);
    this.items.set(saved.id, item);
    return item;
  }

  private view({ saved, speed, parts, canOpen }: Item): DownloadView {
    return {
      id: saved.id,
      name: saved.name,
      kind: saved.kind,
      state: saved.state,
      doneBytes: saved.doneBytes,
      totalBytes: saved.totalBytes,
      bytesPerSecond: speed,
      parts: [...parts],
      canOpen,
      ...(saved.error ? { error: saved.error } : {}),
      ...(saved.warning ? { warning: saved.warning } : {}),
      ...(saved.details ? { hasDetails: true } : {}),
    };
  }

  private notes(): string[] {
    const service = syncService(this.options.settings.folder);
    return service ? [`Your save folder is synced by ${service}, so downloads are also uploaded there.`] : [];
  }

  private dialerFor(provider: boolean): Dialer {
    return provider ? this.options.dialer.withProvider() : this.options.dialer;
  }

  private async riskOf(link: string): Promise<Risk | null> {
    const url = new URL(link);
    const insecure = url.protocol === 'http:';
    const server = await this.options.dialer.findProviderServer(url.hostname, Number(url.port || (insecure ? 80 : 443)));
    return insecure || server ? { insecure: insecure ? url.hostname : null, server } : null;
  }

  private async inspect(dialer: Dialer, link: string, signal: AbortSignal): Promise<FoundFile | null> {
    try {
      return await inspectLink(dialer, link, signal);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      return null;
    }
  }

  private async probe(link: string, provider: boolean, signal: AbortSignal): Promise<Record<string, unknown>> {
    const { workspace, engines, checkRoot } = this.options;
    const work = await workspace.create(checkRoot);
    try {
      return await engines.video.probe(link, work.tools, work.id, signal, provider);
    } finally {
      await workspace.remove(work.id);
    }
  }

  private async withFile(id: string, action: (path: string) => Promise<ActionResult>): Promise<ActionResult> {
    const item = this.items.get(id);
    if (!item) return no(GONE);
    const { path } = item.saved;
    if (!path) return no('This download has no finished file yet.');
    if (!(await isFile(path))) return no('The file was moved or deleted.');
    return action(path);
  }

  private startNext(): void {
    if (this.closed) return;
    let free = this.options.settings.simultaneous - this.active;
    for (const item of this.items.values()) {
      if (free <= 0) return;
      if (item.saved.state !== 'queued' || item.finished) continue;
      free -= 1;
      this.setState(item, 'probing');
      const abort = new AbortController();
      item.abort = abort;
      item.finished = this.run(item, abort.signal).finally(() => {
        item.abort = null;
        item.finished = null;
        item.speed = 0;
        this.startNext();
      });
    }
  }

  private async run(item: Item, signal: AbortSignal): Promise<void> {
    const waits = this.options.retrySeconds ?? RETRY_SECONDS;
    for (;;) {
      try {
        await this.attempt(item, signal);
        return;
      } catch (error) {
        if (signal.aborted) return;
        const problem = toProblem(error);
        item.speed = 0;
        const canRetry = item.saved.state === 'reconnecting' || canMove(item.saved.state, 'reconnecting');
        if (!problem.temporary || item.attempts >= MAX_ATTEMPTS || !canRetry) {
          item.server = problem.server;
          Object.assign(item.saved, { error: problem.message, details: problem.details || null });
          this.setState(item, 'failed');
          this.options.onEnd?.(this.view(item));
          return;
        }
        if (item.saved.state !== 'reconnecting') this.setState(item, 'reconnecting');
        const seconds = waits[Math.min(item.attempts, waits.length - 1)]!;
        item.attempts += 1;
        await wait(seconds * 1000, undefined, { signal }).catch(() => undefined);
        if (signal.aborted) return;
      }
    }
  }

  private async attempt(item: Item, signal: AbortSignal): Promise<void> {
    const { engines, workspace, settings } = this.options;
    const { saved } = item;
    await mkdir(saved.root, { recursive: true });
    await access(saved.root, constants.W_OK);
    if (saved.engine === 'file') await this.compareWithServer(item, signal);
    await this.checkSpace(item);
    signal.throwIfAborted();
    const work = await this.openJob(item);
    item.progress.startRun();
    item.grewAt = Date.now();
    const file = await engines[saved.engine].download(
      {
        id: saved.id,
        link: saved.link,
        parts: saved.choice.parts.map(({ id }) => id),
        audio: saved.choice.id === 'audio',
        folder: work.folder,
        toolFolder: work.tools,
        provider: saved.provider ?? false,
      },
      {
        onProgress: (progress) => {
          if (!signal.aborted) this.onProgress(item, progress);
        },
        onProcessing: () => {
          if (!signal.aborted) this.onProcessing(item);
        },
      },
      signal,
    );
    signal.throwIfAborted();
    if (saved.state !== 'processing') this.setState(item, 'processing');
    const delivered = await deliver({
      file,
      jobFolder: work.folder,
      root: saved.root,
      subfolder: settings.subfolders ? folderOf(saved.kind) : null,
      title: saved.title,
      ...(saved.engine === 'file' ? { extension: saved.extension } : {}),
    });
    const { warning, canOpen } = judge(delivered.extension, delivered.head);
    Object.assign(saved, {
      path: delivered.path,
      name: basename(delivered.path),
      extension: delivered.extension,
      doneBytes: delivered.bytes,
      totalBytes: delivered.bytes,
      warning,
      job: null,
    });
    Object.assign(item, { canOpen, speed: 0, parts: Array<number>(8).fill(1) });
    this.setState(item, 'done');
    await workspace.remove(work.id);
    if (this.items.has(saved.id)) this.options.onEnd?.(this.view(item));
  }

  private async openJob(item: Item): Promise<Job> {
    const { workspace } = this.options;
    const { saved } = item;
    const old = saved.job ? await workspace.reopen(saved.job) : null;
    if (old) return old;
    this.reset(item);
    const work = await workspace.create(saved.root);
    saved.job = work.id;
    this.save(item);
    return work;
  }

  private async compareWithServer(item: Item, signal: AbortSignal): Promise<void> {
    const { saved } = item;
    const found = await inspectLink(this.dialerFor(saved.provider ?? false), saved.link, signal);
    const wasPage = ['html', 'htm', 'xhtml', 'xml', 'json'].includes(saved.extension);
    if (found.type === 'text/html' && !wasPage) {
      throw new Problem('The website sent a page instead of the file. The link may have expired. Copy it again from the website.');
    }
    if (found.version !== saved.version && saved.job) {
      await this.options.workspace.remove(saved.job);
      saved.job = null;
      this.reset(item);
    }
    saved.version = found.version;
    if (found.bytes !== null) saved.totalBytes = found.bytes;
  }

  private async checkSpace({ saved, progress }: Item): Promise<void> {
    const { bavail, bsize } = await statfs(saved.root);
    const size = saved.choice.bytes ?? saved.totalBytes ?? 0;
    const copies = saved.engine === 'video' && (saved.choice.parts.length > 1 || saved.choice.id === 'audio') ? 2 : 1;
    if (bavail * bsize < Math.max(0, size * copies - progress.done) + SPARE_BYTES) {
      throw new Problem('There is not enough free space on this disk. Free some space and try again.');
    }
  }

  private reset(item: Item): void {
    const { saved } = item;
    item.progress = new CombinedProgress(saved.choice.parts);
    Object.assign(saved, { partsDone: {}, doneBytes: 0, totalBytes: item.progress.total ?? null, job: null });
    item.parts = Array<number>(8).fill(0);
  }

  private onProgress(item: Item, { part, done, total, speed, parts }: EngineProgress): void {
    const { saved, progress } = item;
    if (!['probing', 'downloading', 'reconnecting'].includes(saved.state)) return;
    const before = progress.done;
    progress.update(part, done, total);
    const grew = progress.done > before;
    if (grew) {
      item.grewAt = Date.now();
      item.attempts = 0;
    }
    saved.doneBytes = progress.done;
    saved.totalBytes = progress.total;
    saved.partsDone = progress.saved();
    if (speed !== null) item.speed = speed;
    if (parts) item.parts = parts.map((share, k) => Math.max(share, item.parts[k] ?? 0));
    else this.fillParts(item);
    if (saved.state === 'probing' || (saved.state === 'reconnecting' && grew)) this.setState(item, 'downloading');
    else this.pushSoon();
  }

  private fillParts({ saved, parts }: Item): void {
    const share = saved.totalBytes ? saved.doneBytes / saved.totalBytes : 0;
    for (let k = 0; k < 8; k++) parts[k] = Math.min(1, Math.max(0, share * 8 - k));
  }

  private onProcessing(item: Item): void {
    if (!canMove(item.saved.state, 'processing')) return;
    item.speed = 0;
    this.setState(item, 'processing');
  }

  private tick(): void {
    const now = Date.now();
    for (const item of this.items.values()) {
      if (item.saved.state !== 'downloading') continue;
      const quiet = now - item.grewAt;
      if (quiet > QUIET_MS && item.speed !== 0) {
        item.speed = 0;
        this.pushSoon();
      }
      if (quiet > STALLED_MS) this.setState(item, 'reconnecting');
      else if (now - item.savedAt > SAVE_MS) this.save(item);
    }
  }

  private setState(item: Item, state: DownloadState): void {
    item.saved.state = move(item.saved.state, state);
    if (this.items.has(item.saved.id)) this.save(item);
    this.push();
  }

  private save(item: Item): void {
    const { store, settings } = this.options;
    item.savedAt = Date.now();
    if (item.saved.state === 'done' && !settings.history) store.remove(item.saved.id);
    else store.save(item.saved);
  }

  private pushSoon(): void {
    this.pushTimer ??= setTimeout(() => this.push(), PUSH_MS);
  }

  private push(): void {
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = null;
    if (!this.closed) this.options.onChange(this.list());
  }
}
