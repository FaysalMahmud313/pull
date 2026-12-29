import { open } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { isReallyInside } from '../files/inside';
import { errorProblem, Problem } from '../problem';
import { toolEnvironment } from '../tools/environment';
import { runTool, type ToolResult } from '../tools/process';
import type { Toolbox, ToolName } from '../tools/toolbox';

const NOWHERE = 'http://127.0.0.1:1';
const CONTAINERS = ['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'matroska', 'webm', 'mpegts', 'mp3', 'aac', 'ac3', 'eac3', 'ogg', 'flac', 'wav', 'flv'];
const MP4_VIDEO = new Set(['h264', 'hevc', 'av1']);
const MP4_AUDIO = new Set(['aac', 'mp3', 'ac3', 'eac3']);
const TS_PACKET = 188;

export interface Media {
  file: string;
  video: string | null;
  audio: string | null;
}

export const localInput = (file: string): string[] => ['-protocol_whitelist', 'file', '-format_whitelist', CONTAINERS.join(','), '-i', `file:${file}`];

export const inspectArguments = (file: string): string[] => [
  '-hide_banner',
  '-nostdin',
  '-loglevel',
  'error',
  ...localInput(file),
  ...['-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-t', '0', '-f', 'framecrc', 'pipe:1'],
];

export function readCodecs(output: string): Pick<Media, 'video' | 'audio'> {
  const codec = (kind: string): string | null => {
    const stream = new RegExp(`^#media_type (\\d+): ${kind}\\s*$`, 'm').exec(output)?.[1];
    return stream === undefined ? null : (new RegExp(`^#codec_id ${stream}: ([a-z0-9_]{1,40})\\s*$`, 'm').exec(output)?.[1] ?? null);
  };
  return { video: codec('video'), audio: codec('audio') };
}

export function joinArguments(media: readonly Media[], output: string, onlyAudio: boolean): string[] {
  const picture = onlyAudio ? -1 : media.findIndex(({ video }) => video !== null);
  const sound = media.findLastIndex(({ audio }) => audio !== null);
  if (onlyAudio ? sound === -1 : picture === -1) throw new Problem('The website sent something that is not a video.');
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    ...media.flatMap(({ file }) => localInput(file)),
    ...(picture === -1 ? [] : ['-map', `${picture}:v:0`]),
    ...(sound === -1 ? [] : ['-map', `${sound}:a:0`]),
    ...(onlyAudio && media[sound]!.audio !== 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c', 'copy']),
    `file:${output}`,
  ];
}

export function containerFor(media: readonly Media[]): 'mp4' | 'mkv' {
  const video = media.find((item) => item.video !== null)?.video;
  const audio = media.findLast((item) => item.audio !== null)?.audio;
  return MP4_VIDEO.has(video ?? '') && (!audio || MP4_AUDIO.has(audio)) ? 'mp4' : 'mkv';
}

async function isTransportStream(file: string): Promise<boolean> {
  const handle = await open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(TS_PACKET * 2 + 1), 0, TS_PACKET * 2 + 1, 0);
    return bytesRead > TS_PACKET * 2 && [0, 1, 2].every((packet) => buffer[packet * TS_PACKET] === 0x47);
  } finally {
    await handle.close();
  }
}

export interface JoinJob {
  files: readonly string[];
  folder: string;
  toolFolder: string;
  audio: boolean;
  onStart(): void;
}

export async function finishMedia(toolbox: Toolbox, { files, folder, toolFolder, audio, onStart }: JoinJob, signal: AbortSignal): Promise<string> {
  for (const file of files) {
    if (!(await isReallyInside(folder, file))) throw new Problem('The finished file is not where it should be.');
  }
  const only = files.length === 1 && !audio ? files[0]! : null;
  if (only !== null && (extname(only) === '.ts' || !(await isTransportStream(only)))) return only;

  onStart();
  const run = async (tool: ToolName, args: readonly string[], onLine?: () => void): Promise<ToolResult> => {
    await toolbox.verify(tool);
    const result = await runTool({
      file: toolbox.path(tool),
      args,
      input: '',
      env: toolEnvironment(NOWHERE, toolFolder),
      cwd: toolFolder,
      signal,
      maxOutput: 1_000_000,
      silenceMs: 600_000,
      ...(onLine ? { onLine } : {}),
    });
    if (result.code !== 0 || result.stopped) {
      if (/not on whitelist|Invalid data found|Protocol .* not/i.test(result.errors)) {
        throw new Problem('The website sent something that is not a video.', { details: result.errors });
      }
      throw errorProblem(`ERROR ${result.errors.trim().replaceAll('\n', '\nERROR ')}`);
    }
    return result;
  };

  const media: Media[] = [];
  for (const file of files) {
    const { output } = await run('ffmpeg.exe', inspectArguments(file));
    media.push({ file, ...readCodecs(output) });
  }
  const target = join(folder, `media.finished.${audio ? 'mp3' : containerFor(media)}`);
  await run('ffmpeg.exe', joinArguments(media, target, audio), () => undefined);
  return target;
}
