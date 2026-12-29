import { join } from 'node:path';
import type { DownloadEngine, EngineEvents, EngineJob } from '../engine';
import type { NetworkFilter } from '../net/filter';
import { toolEnvironment } from '../tools/environment';
import { runTool, type ToolResult } from '../tools/process';
import { Toolbox } from '../tools/toolbox';
import { isInside } from '../files/inside';
import { checkLink } from '../../shared/link';
import { errorProblem, FILTER_STOPPED, Problem, refusalProblem } from '../problem';
import { finishMedia } from './join';

const PROTOCOLS = "[protocol~='^(https?|m3u8(_native)?|http_dash_segments)$']";
const NUMBER = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

export const linkInput = (link: string): string => {
  const check = checkLink(link);
  if (!check.ok || /[\s\u0000-\u001f]/.test(check.url)) throw new Problem('This link is not safe to use.');
  return `${check.url}\n`;
};

const commonArguments = (toolbox: Toolbox): string[] => [
  '--ignore-config',
  '--no-plugin-dirs',
  '--no-remote-components',
  '--no-cookies',
  '--no-cookies-from-browser',
  '--no-cache-dir',
  '--no-update',
  '--no-playlist',
  '--no-exec',
  '--no-js-runtimes',
  `--js-runtimes=deno:${toolbox.path('deno.exe')}`,
  `--ffmpeg-location=${join(toolbox.folder, 'not-for-the-video-tool')}`,
  '--fixup=never',
  '--downloader=m3u8:native',
  '--downloader=dash:native',
  '--socket-timeout=20',
  '--retries=5',
  '--fragment-retries=5',
  '--extractor-retries=2',
  '--color=no_color',
  '--encoding=utf-8',
];

export const probeArguments = (toolbox: Toolbox): string[] => [
  ...commonArguments(toolbox),
  '--flat-playlist',
  '--playlist-items=1',
  '--dump-single-json',
  '--batch-file=-',
];

export function downloadArguments(toolbox: Toolbox, folder: string, parts: readonly string[]): string[] {
  for (const part of parts) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(part)) throw new Problem('This quality cannot be used.');
  }
  return [
    ...commonArguments(toolbox),
    '--abort-on-error',
    '--match-filters=!is_live',
    '--break-match-filters=!is_live',
    `--format=${parts.map((part) => `${part}${PROTOCOLS}`).join(',')}`,
    '--concurrent-fragments=4',
    `--paths=home:${folder}`,
    '--output=media.%(format_id)s.%(ext)s',
    '--quiet',
    '--no-simulate',
    '--progress',
    '--newline',
    '--progress-delta=0.2',
    '--progress-template=download:{"kind":"progress","part":%(info.format_id|null)j,"status":%(progress.status|null)j,"done":%(progress.downloaded_bytes|null)j,"total":%(progress.total_bytes|null)j,"estimate":%(progress.total_bytes_estimate|null)j,"speed":%(progress.speed|null)j}',
    '--print=after_move:{"kind":"file","part":%(format_id)j,"path":%(filepath)j}',
    '--batch-file=-',
  ];
}

export type ToolLine =
  | { kind: 'progress'; part: string; done: number | null; total: number | null; speed: number | null }
  | { kind: 'file'; part: string; path: string };

export function readLine(line: string): ToolLine | null {
  let raw: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== 'object' || value === null) return null;
    raw = value as Record<string, unknown>;
  } catch {
    return null;
  }
  if (raw.kind === 'file' && typeof raw.path === 'string' && typeof raw.part === 'string') return { kind: 'file', part: raw.part, path: raw.path };
  if (raw.kind !== 'progress') return null;
  const total = NUMBER(raw.total) ?? NUMBER(raw.estimate);
  return {
    kind: 'progress',
    part: typeof raw.part === 'string' ? raw.part : '',
    done: NUMBER(raw.done) ?? (raw.status === 'finished' ? total : null),
    total,
    speed: NUMBER(raw.speed),
  };
}

export function problemFrom(result: ToolResult, filter: NetworkFilter, user: string): Problem {
  if (!filter.isRunning) return new Problem(FILTER_STOPPED);
  const refusal = filter.refusal(user);
  if (refusal) return refusalProblem(refusal);
  if (result.stopped === 'silent') return new Problem('The website stopped answering. Try again.', { temporary: true });
  if (result.stopped === 'too-much-output') return new Problem('The website sent too much data, so Pull stopped.');
  return errorProblem(result.errors);
}

export class YtDlpEngine implements DownloadEngine {
  constructor(
    private readonly toolbox: Toolbox,
    private readonly filter: NetworkFilter,
  ) {}

  async probe(link: string, workFolder: string, user: string, signal: AbortSignal, provider: boolean): Promise<Record<string, unknown>> {
    await this.toolbox.verify('yt-dlp.exe', 'deno.exe');
    const proxy = this.filter.addUser(user, { limited: false, provider });
    try {
      const result = await runTool({
        file: this.toolbox.path('yt-dlp.exe'),
        args: probeArguments(this.toolbox),
        input: linkInput(link),
        env: toolEnvironment(proxy, workFolder),
        cwd: workFolder,
        signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
        maxOutput: 30_000_000,
        silenceMs: 90_000,
      });
      if (result.stopped === 'aborted' && !signal.aborted) throw new Problem('The website took too long to answer. Try again.');
      if (result.code !== 0 || result.stopped) throw problemFrom(result, this.filter, user);
      const info: unknown = JSON.parse(result.output);
      if (typeof info !== 'object' || info === null) throw new Problem('Pull found no video at this link.');
      return info as Record<string, unknown>;
    } catch (error) {
      if (error instanceof SyntaxError) throw new Problem('Pull found no video at this link.');
      throw error;
    } finally {
      this.filter.removeUser(user);
    }
  }

  async download(job: EngineJob, events: EngineEvents, signal: AbortSignal): Promise<string> {
    await this.toolbox.verify('yt-dlp.exe', 'deno.exe');
    const proxy = this.filter.addUser(job.id, { provider: job.provider });
    const files = new Map<string, string>();
    try {
      const result = await runTool({
        file: this.toolbox.path('yt-dlp.exe'),
        args: downloadArguments(this.toolbox, job.folder, job.parts),
        input: linkInput(job.link),
        env: toolEnvironment(proxy, job.toolFolder),
        cwd: job.folder,
        signal,
        maxOutput: 0,
        silenceMs: 600_000,
        onLine: (text) => {
          const line = readLine(text);
          if (line?.kind === 'progress') events.onProgress(line);
          if (line?.kind === 'file') files.set(line.part, line.path);
        },
      });
      if (result.code !== 0 || result.stopped) throw problemFrom(result, this.filter, job.id);
      const found = job.parts.map((part) => files.get(part));
      if (!found.every((file) => file !== undefined)) throw errorProblem(result.errors);
      if (!found.every((file) => isInside(job.folder, file))) throw new Problem('The finished file is not where it should be.');
      return await finishMedia(this.toolbox, { files: found, folder: job.folder, toolFolder: job.toolFolder, audio: job.audio, onStart: () => events.onProcessing() }, signal);
    } finally {
      this.filter.removeUser(job.id);
    }
  }
}
