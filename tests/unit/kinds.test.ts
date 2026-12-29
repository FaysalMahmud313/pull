import { describe, expect, it } from 'vitest';
import { contentOf, folderOf, isProgram, judge, kindOf } from '../../src/main/files/kinds';
import { dispositionName, serverName } from '../../src/main/files/server-name';

const name = (disposition: string, url = 'https://a.example/x') => {
  const { title, extension } = serverName(url, 'application/octet-stream', disposition);
  return `${title}.${extension}`;
};

describe('file kinds', () => {
  it('sorts files into folders', () => {
    const folders = ['mp4', 'mp3', 'pdf', 'zip', 'exe'].map((extension) => folderOf(kindOf(extension)));
    expect(folders).toEqual(['Videos', 'Music', 'Documents', 'Archives', 'Other']);
  });

  it.each('exe msi bat cmd ps1 vbs js scr lnk jar hta html svg iso docm reg url com'.split(' '))('never opens %s', (extension) => {
    expect(isProgram(extension)).toBe(true);
    expect(judge(extension, Buffer.from('anything'))).toMatchObject({ canOpen: false, warning: expect.stringContaining('run commands') });
  });

  it('opens only known safe types', () => {
    expect(judge('pdf', Buffer.from('%PDF-1.7')).canOpen).toBe(true);
    expect(judge('txt', Buffer.from('hello')).canOpen).toBe(true);
    expect(judge('strange', Buffer.from('hello')).canOpen).toBe(false);
  });

  it.each([
    ['pdf', Buffer.from('MZ\x90\0'), 'really a program'],
    ['jpg', Buffer.from('#!/bin/sh'), 'really a program'],
    ['zip', Buffer.from('<!doctype html><p>Sign in'), 'web page'],
    ['pdf', Buffer.from('PK\x03\x04'), 'does not match'],
    ['mp4', Buffer.from('plain words here'), 'does not match'],
    ['txt', Buffer.from('%PDF-1.7'), 'does not match'],
  ])('warns when %s holds something else', (extension, head, words) => {
    expect(judge(extension, head)).toMatchObject({ canOpen: false, warning: expect.stringContaining(words) });
  });

  it('recognises shortcuts', () => {
    expect(contentOf(Buffer.from([0x4c, 0, 0, 0, 1, 0x14, 2, 0]))).toBe('program');
  });
});

describe('names from servers', () => {
  it.each([
    ['attachment; filename="report.pdf"', 'report.pdf'],
    ['attachment; filename=report.pdf', 'report.pdf'],
    ["attachment; filename=\"x.pdf\"; filename*=UTF-8''%E2%82%AC%20rates.pdf", '€ rates.pdf'],
    ['attachment; filename="a\\"b.pdf"', 'a"b.pdf'],
    ['attachment; filename="../../Windows/evil.exe"', 'evil.exe'],
    ['attachment; filename="C:\\\\Windows\\\\evil.exe"', 'evil.exe'],
    ["attachment; filename*=UTF-8''..%2F..%2Fevil.exe", 'evil.exe'],
    ['attachment; filename="photo.jpg.exe"', 'photo.jpg.exe'],
  ])('reads %s', (header, expected) => {
    expect(name(header)).toBe(expected);
  });

  it('falls back to the link and the type', () => {
    expect(name('', 'https://a.example/files/My%20file.zip?token=secret')).toBe('My file.zip');
    expect(serverName('https://a.example/', 'application/pdf', '')).toEqual({ title: 'Download', extension: 'pdf' });
    expect(name('', 'https://a.example/%E0%A4%A')).toMatch(/\.bin$/);
  });

  it('stays quick with a huge header', () => {
    const started = performance.now();
    dispositionName(`attachment; filename="${'\\'.repeat(200_000)}`.slice(0, 2000));
    name(`attachment;${' '.repeat(100_000)}filename=`);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
