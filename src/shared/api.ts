import type { DownloadView, FileKind } from './downloads';
import type { SpeedLimitValue } from './limits';

export const CHANNELS = {
  submitLink: 'pull:submit-link',
  cancelCheck: 'pull:cancel-check',
  startDownload: 'pull:start-download',
  pauseDownload: 'pull:pause-download',
  resumeDownload: 'pull:resume-download',
  downloadAgain: 'pull:download-again',
  removeDownload: 'pull:remove-download',
  recycleFile: 'pull:recycle-file',
  openFile: 'pull:open-file',
  showInFolder: 'pull:show-in-folder',
  pauseAll: 'pull:pause-all',
  resumeAll: 'pull:resume-all',
  readDetails: 'pull:read-details',
  copyDetails: 'pull:copy-details',
  listDownloads: 'pull:list-downloads',
  downloadsChanged: 'pull:downloads-changed',
  readStatus: 'pull:read-status',
  statusChanged: 'pull:status-changed',
  changeSetting: 'pull:change-setting',
  chooseFolder: 'pull:choose-folder',
  clearHistory: 'pull:clear-history',
  updateVideoTool: 'pull:update-video-tool',
  restoreVideoTool: 'pull:restore-video-tool',
  showLicences: 'pull:show-licences',
  linkCopied: 'pull:link-copied',
  linkSent: 'pull:link-sent',
  copyExtensionFolder: 'pull:copy-extension-folder',
} as const;

export const QUALITY_IDS = ['2160p', '1080p', '720p', 'best', 'audio', 'file'] as const;
export type QualityId = (typeof QUALITY_IDS)[number];

export interface QualityView {
  id: QualityId;
  label: string;
  bytes: number | null;
  estimated: boolean;
}

export interface VideoView {
  id: string;
  title: string;
  kind: FileKind;
  durationSeconds: number | null;
  thumbnail: string | null;
  qualities: QualityView[];
  notes: string[];
}

export type LinkResult =
  | { status: 'ready'; video: VideoView }
  | { status: 'problem'; message: string; details?: string }
  | { status: 'cancelled' };

export type ActionResult = { ok: true } | { ok: false; message: string };

export const SWITCHES = ['subfolders', 'clipboard', 'notifications', 'tray', 'history', 'updates', 'browser'] as const;
export type SwitchName = (typeof SWITCHES)[number];

export type SettingChange =
  | { name: SwitchName; value: boolean }
  | { name: 'simultaneous'; value: number }
  | { name: 'speedLimit'; value: SpeedLimitValue };

export type SettingsView = Record<SwitchName, boolean> & {
  folder: string;
  simultaneous: number;
  speedLimit: SpeedLimitValue;
};

export interface VideoToolView {
  version: string;
  previous: string | null;
  busy: boolean;
  message: string;
}

export interface AppStatus {
  appVersion: string;
  settings: SettingsView;
  notices: string[];
  videoTool: VideoToolView;
}

export interface PullApi {
  submitLink(link: string): Promise<LinkResult>;
  cancelCheck(): Promise<void>;
  startDownload(videoId: string, quality: QualityId): Promise<ActionResult>;
  pauseDownload(id: string): Promise<ActionResult>;
  resumeDownload(id: string): Promise<ActionResult>;
  downloadAgain(id: string): Promise<ActionResult>;
  removeDownload(id: string): Promise<ActionResult>;
  recycleFile(id: string): Promise<ActionResult>;
  openFile(id: string): Promise<ActionResult>;
  showInFolder(id: string): Promise<ActionResult>;
  pauseAll(): Promise<void>;
  resumeAll(): Promise<void>;
  readDetails(id: string): Promise<string>;
  copyDetails(id: string): Promise<void>;
  listDownloads(): Promise<DownloadView[]>;
  onDownloadsChanged(listener: (downloads: DownloadView[]) => void): () => void;
  readStatus(): Promise<AppStatus>;
  onStatusChanged(listener: (status: AppStatus) => void): () => void;
  changeSetting(change: SettingChange): Promise<ActionResult>;
  chooseFolder(): Promise<ActionResult>;
  clearHistory(): Promise<void>;
  updateVideoTool(): Promise<void>;
  restoreVideoTool(): Promise<void>;
  showLicences(): Promise<void>;
  onLinkCopied(listener: (link: string) => void): () => void;
  onLinkSent(listener: (link: string) => void): () => void;
  copyExtensionFolder(): Promise<void>;
}
