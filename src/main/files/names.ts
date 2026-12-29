const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])(?:$|[. ])/i;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const FORBIDDEN = /[<>:"/\\|?*\u2044\u2215\u29f8\uff0f\uff3c]/g;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

export const cleanText = (text: string, maxLength: number): string =>
  text.toWellFormed().normalize('NFC').replace(HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, maxLength).toWellFormed();

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let short = '';
  for (const { segment } of graphemes.segment(text)) {
    if (short.length + segment.length > maxLength) break;
    short += segment;
  }
  return short;
}

export function cleanFileName(title: string, extension: string, maxLength = 150): string {
  if (!/^[a-z0-9]{1,8}$/.test(extension)) throw new Error('Invalid extension');
  const room = Math.max(8, maxLength - extension.length - 1);
  const trim = (text: string) => text.replace(/^[\s.]+|[\s.]+$/g, '');
  let name = title
    .toWellFormed()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(HIDDEN, '')
    .replace(/\ufffd/g, '')
    .replace(FORBIDDEN, '-');
  name = trim(shorten(trim(name), room));
  if (!/[\p{L}\p{N}]/u.test(name)) name = 'Download';
  if (RESERVED.test(name)) name = `_${name}`;
  return `${name}.${extension}`;
}
