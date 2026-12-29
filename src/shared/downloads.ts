export const DOWNLOAD_STATES = [
  'queued',
  'probing',
  'downloading',
  'paused',
  'reconnecting',
  'processing',
  'done',
  'failed',
] as const;
export type DownloadState = (typeof DOWNLOAD_STATES)[number];

export const FILE_KINDS = ['video', 'audio', 'document', 'archive', 'other'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export type DownloadAction = 'pause' | 'resume' | 'retry' | 'again' | 'remove' | 'show' | 'open' | 'recycle';

export interface DownloadView {
  id: string;
  name: string;
  kind: FileKind;
  state: DownloadState;
  doneBytes: number;
  totalBytes: number | null;
  bytesPerSecond: number;
  parts: readonly number[];
  error?: string;
  warning?: string;
  hasDetails?: boolean;
  canOpen?: boolean;
}

export const isRunning = (state: DownloadState): boolean =>
  state !== 'done' && state !== 'failed' && state !== 'paused';

export const isUnfinished = (state: DownloadState): boolean =>
  state !== 'done' && state !== 'failed';
