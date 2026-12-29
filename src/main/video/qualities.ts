import type { QualityId } from '../../shared/api';

interface Format {
  id: string;
  extension: string;
  hasVideo: boolean;
  hasAudio: boolean;
  video: string;
  audio: string;
  line: number | null;
  bytes: number | null;
  estimated: boolean;
  bitrate: number;
  fps: number;
  hdr: boolean;
  direct: boolean;
  language: number;
  altered: boolean;
}

export interface Part {
  id: string;
  bytes: number | null;
}

export interface Choice {
  id: QualityId;
  label: string;
  parts: Part[];
  bytes: number | null;
  estimated: boolean;
}

const PROTOCOLS = new Set(['http', 'https', 'm3u8', 'm3u8_native', 'http_dash_segments']);
const AUDIO_BYTES_PER_SECOND = 24_000;

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1e15 ? value : null;
const word = (value: unknown): string => (typeof value === 'string' ? value : '');

function lineOf(width: number | null, height: number | null): number | null {
  if (!height) return null;
  if (!width) return height;
  const [short, long] = width < height ? [width, height] : [height, width];
  return Math.max(short, Math.round((long * 9) / 16));
}

function readFormat(value: unknown, duration: number | null): Format | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const id = word(raw.format_id);
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(id) || !PROTOCOLS.has(word(raw.protocol))) return null;
  if (raw.has_drm === true || raw.has_drm === 'maybe') return null;
  const video = word(raw.vcodec);
  const audio = word(raw.acodec);
  const exact = positive(raw.filesize);
  const bitrate = positive(raw.tbr) ?? 0;
  const guess = positive(raw.filesize_approx) ?? (bitrate && duration ? (bitrate * 1000 * duration) / 8 : null);
  return {
    id,
    extension: word(raw.ext),
    hasVideo: video !== 'none' && !(video === '' && raw.resolution === 'audio only'),
    hasAudio: audio !== 'none',
    video,
    audio,
    line: lineOf(positive(raw.width), positive(raw.height)),
    bytes: exact ?? (guess === null ? null : Math.round(guess)),
    estimated: exact === null,
    bitrate,
    fps: positive(raw.fps) ?? 0,
    hdr: !['', 'SDR'].includes(word(raw.dynamic_range)),
    direct: word(raw.protocol).startsWith('http') && raw.protocol !== 'http_dash_segments',
    language: typeof raw.language_preference === 'number' ? raw.language_preference : -1,
    altered: id.endsWith('-drc'),
  };
}

const codecRank = ({ video }: Format): number =>
  /^(avc|h264)/.test(video) ? 3 : /^vp0?9/.test(video) ? 2 : /^av01/.test(video) ? 1 : 0;

const best = (formats: Format[], score: (format: Format) => number[]): Format | undefined =>
  formats.reduce<Format | undefined>((top, format) => {
    if (!top) return format;
    const [a, b] = [score(format), score(top)];
    const at = a.findIndex((value, index) => value !== b[index]);
    return at !== -1 && a[at]! > b[at]! ? format : top;
  }, undefined);

const bestVideo = (formats: Format[]) =>
  best(formats, (f) => [f.hdr ? 0 : 1, codecRank(f), f.direct ? 1 : 0, f.fps, f.bitrate]);

const bestAudio = (formats: Format[], preferMp4: boolean) =>
  best(formats, (f) => [f.language, f.altered ? 0 : 1, f.audio ? 1 : 0, preferMp4 && /^mp4a/.test(f.audio) ? 1 : 0, f.direct ? 1 : 0, f.bitrate]);

const CLASSES: readonly { id: QualityId; label: string; from: number; to: number }[] = [
  { id: '2160p', label: '4K', from: 2000, to: 2400 },
  { id: '1080p', label: '1080p', from: 1000, to: 1200 },
  { id: '720p', label: '720p', from: 680, to: 800 },
];

function choice(id: QualityId, label: string, parts: Format[]): Choice {
  const sizes = parts.map(({ bytes }) => bytes);
  const known = sizes.every((size) => size !== null);
  return {
    id,
    label,
    parts: parts.map(({ id: part, bytes }) => ({ id: part, bytes })),
    bytes: known ? sizes.reduce((sum, size) => sum + size!, 0) : null,
    estimated: parts.some(({ estimated }) => estimated),
  };
}

export function findQualities(formats: unknown, duration: number | null): Choice[] {
  const usable = (Array.isArray(formats) ? formats.slice(0, 2000) : [])
    .map((format) => readFormat(format, duration))
    .filter((format) => format !== null);
  const videos = usable.filter(({ hasVideo }) => hasVideo);
  const audios = usable.filter(({ hasVideo, hasAudio }) => hasAudio && !hasVideo);

  const withSound = (id: QualityId, label: string, candidates: Format[]): Choice | null => {
    const video = bestVideo(candidates);
    if (!video) return null;
    if (video.hasAudio) return choice(id, label, [video]);
    const audio = bestAudio(audios, codecRank(video) === 3);
    return choice(id, label, audio ? [video, audio] : [video]);
  };

  const choices = CLASSES.map(({ id, label, from, to }) =>
    withSound(id, label, videos.filter(({ line }) => line !== null && line >= from && line < to)),
  ).filter((found) => found !== null);

  if (choices.length === 0 && videos.length > 0) {
    const top = Math.max(...videos.map(({ line }) => line ?? 0));
    const fallback = withSound('best', top > 0 ? `${top}p` : 'Original', videos.filter(({ line }) => (line ?? 0) === top));
    if (fallback) choices.push(fallback);
  }

  const audio = bestAudio(audios, false) ?? best(videos.filter(({ hasAudio }) => hasAudio), (f) => [-(f.bytes ?? 1e15)]);
  if (audio) {
    choices.push({
      ...choice('audio', 'Audio only', [audio]),
      bytes: duration ? Math.round(duration * AUDIO_BYTES_PER_SECOND) : null,
      estimated: true,
    });
  }
  return choices;
}
