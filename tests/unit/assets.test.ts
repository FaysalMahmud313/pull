import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { locateAsset } from '../../src/main/assets';

vi.mock('electron', () => ({}));

const root = resolve('C:/app/renderer');

describe('packaged file lookup', () => {
  it('finds files inside the interface folder', () => {
    expect(locateAsset(root, 'app://pull/index.html')).toBe(resolve(root, 'index.html'));
    expect(locateAsset(root, 'app://pull/assets/main.js?x=1')).toBe(resolve(root, 'assets/main.js'));
  });

  it.each([
    'app://pull/',
    'app://other/index.html',
    'https://pull/index.html',
    'file:///C:/app/renderer/index.html',
    'app://pull/..%2f..%2fmain.js',
    'app://pull/..%5c..%5cmain.js',
    'app://pull/%2e%2e%2fmain.js',
    'app://pull/C:%2fWindows%2fa.js',
    'app://pull//server/share/a.js:stream.js',
    'app://pull/index.html%00.js',
    'app://pull/%',
    'app://pull/build.json',
    'app://pull/main.cjs',
    'not a url',
  ])('refuses %s', (url) => {
    expect(locateAsset(root, url)).toBeNull();
  });
});
