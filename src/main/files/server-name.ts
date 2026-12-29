import { cleanText } from './names';

const TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/gzip': 'gz',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/x-msdownload': 'exe',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/wav': 'wav',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function fromUtf8(text: string): string {
  if (!/[\u0080-\u00ff]/.test(text) || /[^\u0000-\u00ff]/.test(text)) return text;
  const decoded = Buffer.from(text, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? text : decoded;
}

export function dispositionName(header: string): string | null {
  const extended = /(?:^|;)\s*filename\*\s*=\s*(utf-8|iso-8859-1)'[^']*'([^;\s]+)/i.exec(header);
  if (extended) {
    return extended[1]!.toLowerCase() === 'utf-8'
      ? decode(extended[2]!)
      : Buffer.from(extended[2]!.replace(/%([0-9a-f]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('latin1');
  }
  const quoted = /(?:^|;)\s*filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quoted) return fromUtf8(quoted[1]!.replace(/\\(.)/g, '$1'));
  const plain = /(?:^|;)\s*filename\s*=\s*([^;"]+)/i.exec(header);
  return plain ? fromUtf8(plain[1]!.trim()) : null;
}

export function serverName(url: string, type: string, disposition: string): { title: string; extension: string } {
  const last = decode(new URL(url).pathname.split('/').at(-1) ?? '');
  const raw = dispositionName(disposition.slice(0, 2000)) ?? last;
  const name = cleanText(raw.split(/[\\/]/).at(-1) ?? '', 300).replace(/[\s.]+$/, '');
  const match = /^(.*)\.([a-z0-9]{1,8})$/i.exec(name);
  const known = TYPES[type];
  if (match && match[1]) return { title: match[1], extension: match[2]!.toLowerCase() };
  return { title: name || 'Download', extension: known ?? 'bin' };
}
