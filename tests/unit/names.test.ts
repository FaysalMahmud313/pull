import { describe, expect, it } from 'vitest';
import { cleanFileName, cleanText } from '../../src/main/files/names';

describe('file names', () => {
  it.each([
    ['Big Buck Bunny', 'Big Buck Bunny.mp4'],
    ['আমার সোনার বাংলা', 'আমার সোনার বাংলা.mp4'],
    ['র‍্যাব', 'র‍্যাব.mp4'],
    ['日本語 🎬', '日本語 🎬.mp4'],
    ['../../Windows/System32/evil', '-..-Windows-System32-evil.mp4'],
    ['C:\\Windows\\win.ini', 'C--Windows-win.ini.mp4'],
    ['name:stream', 'name-stream.mp4'],
    ['CON', '_CON.mp4'],
    ['nul.txt', '_nul.txt.mp4'],
    ['COM1', '_COM1.mp4'],
    ['LPT¹', '_LPT¹.mp4'],
    ['Console', 'Console.mp4'],
    ['trailing. . .', 'trailing.mp4'],
    ['photo\u202Egpj.exe', 'photogpj.exe.mp4'],
    ['a\u0000b\u0007c', 'abc.mp4'],
    ['line\nbreak', 'line break.mp4'],
    ['<script>alert(1)</script>', '-script-alert(1)--script-.mp4'],
    ['', 'Download.mp4'],
    ['...', 'Download.mp4'],
    ['???', 'Download.mp4'],
    ['\ud800bad', 'bad.mp4'],
  ])('cleans %j', (title, expected) => expect(cleanFileName(title, 'mp4')).toBe(expected));

  it('limits length without cutting letters in half', () => {
    const name = cleanFileName('👨‍👩‍👧'.repeat(100), 'mp4', 60);
    expect(name.length).toBeLessThanOrEqual(60);
    expect(cleanFileName('ক্ষি'.repeat(200), 'mp4').length).toBeLessThanOrEqual(150);
  });

  it('refuses unsafe extensions', () => {
    for (const extension of ['', 'mp4:x', '../x', 'MP4', 'mp4 ']) expect(() => cleanFileName('a', extension)).toThrow();
  });

  it('cleans text shown on screen', () => {
    expect(cleanText('  a\u202E\n b\u0000 ', 100)).toBe('a b');
    expect(cleanText('x'.repeat(500), 100)).toHaveLength(100);
  });
});
