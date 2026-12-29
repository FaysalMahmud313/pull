import type { Dialer } from '../net/dialer';
import { safeFetch } from '../net/fetch';

const MAX_BYTES = 3_000_000;
const MAX_SIDE = 5000;

type Size = { width: number; height: number };

function jpegSize(data: Buffer): Size | null {
  let at = 2;
  while (at + 9 < data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    const length = data.readUInt16BE(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webpSize(data: Buffer): Size | null {
  if (data.length < 30) return null;
  const kind = data.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { width: 1 + data.readUIntLE(24, 3), height: 1 + data.readUIntLE(27, 3) };
  if (kind === 'VP8L') {
    const bits = data.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (kind === 'VP8 ') return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
  return null;
}

export function readImage(data: Buffer): string | null {
  let type: string;
  let size: Size | null;
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47 && data.readUInt32BE(4) === 0x0d0a1a0a) {
    type = 'image/png';
    size = { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  } else if (data.length > 4 && data.readUIntBE(0, 3) === 0xffd8ff) {
    type = 'image/jpeg';
    size = jpegSize(data);
  } else if (data.length > 16 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') {
    type = 'image/webp';
    size = webpSize(data);
  } else {
    return null;
  }
  if (!size || size.width < 1 || size.height < 1 || size.width > MAX_SIDE || size.height > MAX_SIDE) return null;
  return `data:${type};base64,${data.toString('base64')}`;
}

export async function loadThumbnail(dialer: Dialer, link: unknown, signal: AbortSignal): Promise<string | null> {
  if (typeof link !== 'string') return null;
  try {
    const { body } = await safeFetch(dialer, link, { maxBytes: MAX_BYTES, timeoutMs: 8000, maxRedirects: 3, signal });
    return readImage(body);
  } catch {
    return null;
  }
}
