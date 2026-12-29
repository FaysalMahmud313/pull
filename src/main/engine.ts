export interface EngineJob {
  id: string;
  link: string;
  parts: readonly string[];
  audio: boolean;
  folder: string;
  toolFolder: string;
  provider: boolean;
}

export interface EngineProgress {
  part: string;
  done: number | null;
  total: number | null;
  speed: number | null;
  parts?: number[];
}

export interface EngineEvents {
  onProgress(progress: EngineProgress): void;
  onProcessing(): void;
}

export interface DownloadEngine {
  download(job: EngineJob, events: EngineEvents, signal: AbortSignal): Promise<string>;
}
