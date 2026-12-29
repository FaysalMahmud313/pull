import { constants } from 'node:fs';
import { access, mkdir, stat } from 'node:fs/promises';
import { join, parse, resolve } from 'node:path';
import { app, clipboard, dialog, Notification, safeStorage, session, shell, type BrowserWindow } from 'electron';
import { version } from '../../package.json';
import { CHANNELS, type ActionResult, type AppStatus, type SettingChange } from '../shared/api';
import { BUILD_KIND } from '../shared/build-kind';
import { APP_NAME } from '../shared/config';
import type { DownloadView } from '../shared/downloads';
import { BrowserLink, registerWithChrome } from './browser';
import { ClipboardWatch } from './clipboard';
import { Downloads, type Risk } from './downloads';
import { isInside } from './files/inside';
import { syncService } from './files/synced';
import { Workspace } from './files/workspace';
import { Dialer } from './net/dialer';
import { NetworkFilter } from './net/filter';
import { FileEngine } from './ordinary/files';
import { browserFolder, dialerOptions, licencesFolder, saveFolder, toolsFolder } from './places';
import { Settings } from './settings';
import { Store, type Vault } from './store';
import { ProcessLog } from './tools/leftovers';
import { recordProcesses } from './tools/process';
import { BUNDLED_YT_DLP, Toolbox } from './tools/toolbox';
import { githubSource, VideoToolUpdates } from './tools/updates';
import { YtDlpEngine } from './video/yt-dlp';

const MB = 1_000_000;
const UPDATE_LOOK_MS = 3_600_000;

const windowsVault = (): Vault | null =>
  safeStorage.isEncryptionAvailable()
    ? { encrypt: (text) => safeStorage.encryptString(text), decrypt: (data) => safeStorage.decryptString(data) }
    : null;

async function folderProblem(folder: string): Promise<string | null> {
  const chosen = resolve(folder);
  if (chosen === parse(chosen).root) return 'Choose a folder, not a whole disk.';
  const forbidden = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData, app.getPath('userData')];
  if (forbidden.some((place) => place && (resolve(place).toLowerCase() === chosen.toLowerCase() || isInside(place, chosen)))) {
    return 'Windows and apps use this folder. Choose another one.';
  }
  try {
    if (!(await stat(chosen)).isDirectory()) return 'Choose a folder.';
    await access(chosen, constants.W_OK);
    return null;
  } catch {
    return 'Pull cannot save to this folder. Choose another one.';
  }
}

export class Services {
  readonly downloads: Downloads;
  private readonly filter: NetworkFilter;
  private readonly settings: Settings;
  private readonly store: Store;
  private readonly updates: VideoToolUpdates;
  private readonly clipboardWatch: ClipboardWatch;
  private readonly processes: ProcessLog;
  private readonly workspace: Workspace;
  private readonly browserLink: BrowserLink;
  private browserProblem = false;
  private isShown = false;
  private updateTimer: NodeJS.Timeout | null = null;

  constructor(private readonly getWindow: () => BrowserWindow | null) {
    const profile = app.getPath('userData');
    this.store = new Store(join(profile, 'history.db'), windowsVault());
    this.settings = new Settings(this.store, saveFolder());
    this.processes = new ProcessLog(join(profile, 'processes.json'));
    this.workspace = new Workspace(join(profile, 'jobs.json'));
    const dialer = new Dialer(dialerOptions(session.defaultSession));
    const toolbox = new Toolbox(toolsFolder());
    this.filter = new NetworkFilter(dialer);
    this.updates = new VideoToolUpdates({
      folder: join(profile, 'video-tool'),
      bundled: BUNDLED_YT_DLP,
      toolbox,
      store: this.store,
      source: githubSource(dialer),
      onChange: () => this.pushStatus(),
    });
    this.clipboardWatch = new ClipboardWatch((link) => this.send(CHANNELS.linkCopied, link));
    this.browserLink = new BrowserLink(join(profile, 'browser-link.txt'), (link) => {
      this.showWindow();
      this.send(CHANNELS.linkSent, link);
    });
    this.downloads = new Downloads({
      engines: { video: new YtDlpEngine(toolbox, this.filter), file: new FileEngine(this.filter) },
      dialer,
      workspace: this.workspace,
      store: this.store,
      settings: this.settings.values,
      checkRoot: join(profile, 'checks'),
      onChange: (list) => this.send(CHANNELS.downloadsChanged, list),
      onEnd: (download) => this.notify(download),
      reveal: (path) => shell.showItemInFolder(path),
      open: (path) => shell.openPath(path),
      recycle: (path) => shell.trashItem(path),
      confirmRecycle: (name) => this.confirmRecycle(name),
      confirmRisk: (risk, signal) => this.confirmRisk(risk, signal),
    });
  }

  async start(): Promise<void> {
    recordProcesses(this.processes);
    await mkdir(join(app.getPath('userData'), 'checks'), { recursive: true });
    await Promise.all([this.processes.endLeftovers(), this.workspace.load(), this.updates.load()]);
    await this.filter.start();
    this.applyLimit();
    await this.downloads.restore();
    this.clipboardWatch.set(this.settings.values.clipboard);
    if (BUILD_KIND !== 'test') {
      this.updateTimer = setInterval(() => this.updateIfDue(), UPDATE_LOOK_MS);
      setTimeout(() => this.updateIfDue(), 15_000);
    }
  }

  get keepInTray(): boolean {
    return this.settings.values.tray;
  }

  firstStatus(): AppStatus {
    if (!this.isShown) {
      this.isShown = true;
      void this.applyBrowser();
    }
    return this.status();
  }

  private status(): AppStatus {
    const notices: string[] = [];
    if (!this.store.encrypted) {
      notices.push('Windows cannot encrypt your links right now, so Pull does not save the list. Downloads are lost when you close Pull.');
    }
    if (this.store.damaged) notices.push('The saved list was damaged, so Pull started a new one. Your finished files are not affected.');
    if (this.browserProblem) notices.push('Pull could not connect to Chrome. Turn the Chrome button off and on again.');
    const service = syncService(this.settings.values.folder);
    if (service) notices.push(`Your save folder is synced by ${service}, so downloads are also uploaded there.`);
    return { appVersion: version, settings: { ...this.settings.values }, notices, videoTool: this.updates.view() };
  }

  changeSetting(change: SettingChange): ActionResult {
    this.settings.change(change);
    if (change.name === 'speedLimit') this.applyLimit();
    if (change.name === 'clipboard') this.clipboardWatch.set(change.value);
    if (change.name === 'simultaneous') this.downloads.settingsChanged();
    if (change.name === 'history') this.downloads.applyHistorySetting();
    if (change.name === 'updates') this.updateIfDue();
    if (change.name === 'browser') void this.applyBrowser();
    this.pushStatus();
    return { ok: true };
  }

  async chooseFolder(): Promise<ActionResult> {
    const window = this.getWindow();
    if (!window) return { ok: true };
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: 'Choose where to save downloads',
      buttonLabel: 'Save here',
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    });
    const folder = filePaths[0];
    if (canceled || !folder) return { ok: true };
    const message = await folderProblem(folder);
    if (message) return { ok: false, message };
    this.settings.setFolder(resolve(folder));
    this.pushStatus();
    return { ok: true };
  }

  copyDetails(id: string): void {
    const details = this.downloads.details(id);
    if (details) void clipboard.writeText(details);
  }

  updateVideoTool(): Promise<void> {
    return this.updates.update(true);
  }

  restoreVideoTool(): Promise<void> {
    return this.updates.restorePrevious();
  }

  copyExtensionFolder(): void {
    void clipboard.writeText(join(browserFolder(), 'extension'));
  }

  showLicences(): void {
    shell.showItemInFolder(join(licencesFolder(), 'README.txt'));
  }

  async stop(): Promise<void> {
    if (this.updateTimer) clearInterval(this.updateTimer);
    this.clipboardWatch.set(false);
    await this.browserLink.set(false).catch(() => undefined);
    await this.downloads.close();
    this.filter.stop();
    this.store.close();
  }

  private async applyBrowser(): Promise<void> {
    const wanted = this.settings.values.browser;
    const failed = await this.connectBrowser(wanted).then(() => false, () => true);
    if (failed === this.browserProblem) return;
    this.browserProblem = failed;
    this.pushStatus();
  }

  private async connectBrowser(enabled: boolean): Promise<void> {
    await this.browserLink.set(enabled);
    if (BUILD_KIND === 'release' && (enabled || this.store.settings().browser !== undefined)) await registerWithChrome(browserFolder(), enabled);
  }

  private showWindow(): void {
    const window = this.getWindow();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.setAlwaysOnTop(true);
    window.show();
    window.focus();
    window.setAlwaysOnTop(false);
  }

  private updateIfDue(): void {
    if (this.settings.values.updates && this.updates.isDue) void this.updates.update(false);
  }

  private applyLimit(): void {
    const { speedLimit } = this.settings.values;
    this.filter.throttle.setLimit(speedLimit === null ? null : speedLimit * MB);
  }

  private send(channel: string, value: unknown): void {
    this.getWindow()?.webContents.send(channel, value);
  }

  private pushStatus(): void {
    this.send(CHANNELS.statusChanged, this.status());
  }

  private notify({ state, name, error }: DownloadView): void {
    const window = this.getWindow();
    if (!this.settings.values.notifications || !Notification.isSupported() || window?.isFocused()) return;
    const notification = new Notification({
      title: state === 'done' ? 'Download finished' : 'Download stopped',
      body: state === 'done' ? name : `${name}\n${error ?? ''}`,
      silent: true,
    });
    notification.on('click', () => {
      this.showWindow();
    });
    notification.show();
  }

  private async confirmRisk({ insecure, server }: Risk, signal?: AbortSignal): Promise<boolean> {
    const window = this.getWindow();
    if (!window || signal?.aborted) return false;
    const reasons = [
      server && `${server} is a private server, for example one run by your internet provider. Websites can misuse links like this to reach devices on a private network. Continue only if you know this server.`,
      insecure && `The connection to ${insecure} is not encrypted. Others on the network could see or change what you download.`,
    ];
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      title: APP_NAME,
      message: server ? 'Download from this private server?' : 'This link is not secure. Download anyway?',
      detail: reasons.filter(Boolean).join('\n\n'),
      buttons: ['Continue', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      ...(signal ? { signal } : {}),
    });
    return response === 0 && !signal?.aborted;
  }

  private async confirmRecycle(name: string): Promise<boolean> {
    const window = this.getWindow();
    if (!window) return false;
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      title: APP_NAME,
      message: 'Move this file to the Recycle Bin?',
      detail: name,
      buttons: ['Move to Recycle Bin', 'Keep file'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return response === 0;
  }
}
