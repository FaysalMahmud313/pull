import { describe, expect, it } from 'vitest';
import { checkLink } from '../../src/shared/link';

describe('checkLink', () => {
  it.each([
    'https://example.com/watch?v=abc&t=1',
    'http://example.com/file.zip',
    'HTTPS://EXAMPLE.com/a',
    'https://example.com:8443/a%20b',
    'https://example.com/ভিডিও',
  ])('accepts %s', (link) => {
    expect(checkLink(link).ok).toBe(true);
  });

  it.each([
    '',
    'example.com/video',
    'ftp://example.com/a',
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:secret@example.com/',
    'https://user@example.com/',
    'https://',
    'https:example.com',
    'https:\\\\example.com\\a',
    '--exec calc',
    '-o C:\\evil',
    ' https://example.com',
    'https://example.com --exec calc',
    'https://example.com/\nhttps://evil.example/',
    'https://example.com/\r\n--exec=calc',
    'https://example.com/\n',
    'https://example.com/\u2028--exec',
    'https://example.com/\u0000a',
    'https://example.com/\u0085a',
    'https://example.com/\ta',
    'https://example.com/\u202Egpj.exe',
    'https://example.com/\u200Ba',
    `https://example.com/${'a'.repeat(5000)}`,
  ])('rejects %j', (link) => {
    expect(checkLink(link).ok).toBe(false);
  });

  it('explains several links plainly', () => {
    expect(checkLink('https://a.example\nhttps://b.example')).toEqual({
      ok: false,
      message: 'Paste one link at a time.',
    });
  });

  it('explains a missing scheme, including with a port', () => {
    const message = 'Add https:// to the start of the link.';
    expect(checkLink('example.com/video')).toEqual({ ok: false, message });
    expect(checkLink('example.com:8080/video')).toEqual({ ok: false, message });
  });
});
