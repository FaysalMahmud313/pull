import type { FileKind } from '../../shared/downloads';

const list = (text: string): string[] => text.trim().split(/\s+/);

const KINDS: readonly [FileKind, string[]][] = [
  ['video', list('mp4 mkv webm mov m4v flv avi ts 3gp ogv mpg mpeg wmv')],
  ['audio', list('mp3 m4a opus ogg oga wav flac aac wma')],
  ['document', list('pdf txt doc docx xls xlsx ppt pptx odt ods odp rtf csv epub md')],
  ['archive', list('zip rar 7z tar gz bz2 xz zst tgz')],
];
const FOLDERS: Record<FileKind, string> = {
  video: 'Videos',
  audio: 'Music',
  document: 'Documents',
  archive: 'Archives',
  other: 'Other',
};
const PROGRAMS = new Set(
  list(`
    ade adp apk app application appref appx appxbundle bat bas chm cmd com cpl crt dll diagcab diagpkg dmg docm dotm exe
    gadget hlp hta img inf ins iso isp jar jnlp js jse lnk mad mde msc msh msi msix msixbundle msp mst ocx pif potm ppam
    ppsm pptm ps1 ps1xml ps2 psc1 psd1 psm1 py pyw reg rdp scf scr sct settingcontent sh shb shs sldm svg sys theme url
    vb vbe vbs vhd vhdx vxd website ws wsc wsf wsh xbap xlam xll xlsb xlsm xltm xht xhtml htm html mht mhtml one
  `),
);
const OPENABLE = new Set([
  ...KINDS.flatMap(([, extensions]) => extensions),
  ...list('png jpg jpeg gif webp bmp'),
]);

export const MEDIA: ReadonlySet<string> = new Set([...KINDS[0]![1], ...KINDS[1]![1]]);

export const kindOf = (extension: string): FileKind => KINDS.find(([, names]) => names.includes(extension))?.[0] ?? 'other';
export const folderOf = (kind: FileKind): string => FOLDERS[kind];
export const isReadByWindows = (title: string, extension: string): boolean =>
  ['lnk', 'url', 'scf'].includes(extension) || /^(?:desktop\.ini|autorun\.inf)$/i.test(`${title.trim()}.${extension}`);
export const isProgram = (extension: string): boolean => PROGRAMS.has(extension);

type Content = 'program' | 'page' | 'pdf' | 'zip' | 'rar' | '7z' | 'gzip' | 'image' | 'isobmff' | 'matroska' | 'office' | 'unknown';

export function contentOf(head: Buffer): Content {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
  const text = head.toString('latin1');
  if (text.startsWith('MZ') || starts(0x7f, 0x45, 0x4c, 0x46) || text.startsWith('#!')) return 'program';
  if (starts(0x4c, 0, 0, 0, 1, 0x14, 2, 0)) return 'program';
  if (/^(?:\xef\xbb\xbf)?\s*(?:<!--[\s\S]{0,500}?-->\s*)?<(?:!doctype html|html|head|script|body)\b/i.test(text)) return 'page';
  if (text.startsWith('%PDF-')) return 'pdf';
  if (starts(0x50, 0x4b, 3, 4) || starts(0x50, 0x4b, 5, 6)) return 'zip';
  if (text.startsWith('Rar!')) return 'rar';
  if (starts(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return '7z';
  if (starts(0x1f, 0x8b)) return 'gzip';
  if (starts(0x89, 0x50, 0x4e, 0x47) || starts(0xff, 0xd8, 0xff) || /^GIF8[79]a/.test(text) || /^RIFF.{4}WEBP/s.test(text)) return 'image';
  if (/^(?:ftyp|moov|mdat|free|wide|skip)$/.test(text.slice(4, 8))) return 'isobmff';
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return 'matroska';
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return 'office';
  return 'unknown';
}

const EXPECTED: Partial<Record<Content, string[]>> = {
  pdf: ['pdf'],
  zip: list('zip docx xlsx pptx odt ods odp epub'),
  rar: ['rar'],
  '7z': ['7z'],
  gzip: list('gz tgz'),
  image: list('png jpg jpeg gif webp'),
  isobmff: list('mp4 m4a m4v mov 3gp'),
  matroska: list('mkv webm'),
  office: list('doc xls ppt'),
};
const CHECKED = new Set(Object.values(EXPECTED).flat());

export interface Judgement {
  warning: string | null;
  canOpen: boolean;
}

export function judge(extension: string, head: Buffer): Judgement {
  const content = contentOf(head);
  if (isProgram(extension)) {
    return {
      warning: 'This file can run commands on your PC. Open it only if you trust where it came from.',
      canOpen: false,
    };
  }
  if (content === 'program') {
    return { warning: `This is really a program, not a ${extension} file. Do not open it unless you trust it.`, canOpen: false };
  }
  if (content === 'page') {
    return { warning: 'The website sent a web page instead of the file you asked for. The link may have expired.', canOpen: false };
  }
  const expected = EXPECTED[content];
  if ((expected && !expected.includes(extension) && OPENABLE.has(extension)) || (!expected && CHECKED.has(extension) && head.length > 0)) {
    return { warning: `The content of this file does not match its ${extension} name. Be careful with it.`, canOpen: false };
  }
  return { warning: null, canOpen: OPENABLE.has(extension) };
}
