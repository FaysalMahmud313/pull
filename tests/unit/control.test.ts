import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Throttle } from '../../src/main/net/throttle';
import { errorProblem, redact } from '../../src/main/problem';
import { readChange } from '../../src/main/settings';
import { readSaved, type SavedDownload } from '../../src/main/store';
import { CombinedProgress } from '../../src/main/video/progress';

describe('progress after a restart', () => {
  it('continues from the saved amounts', () => {
    const progress = new CombinedProgress([{ id: 'v', bytes: 100 }, { id: 'a', bytes: 50 }], { v: 100, a: 20, __proto__: 5 } as never);
    expect([progress.done, progress.total]).toEqual([120, 150]);
    progress.startRun();
    progress.update('a', 10, null);
    expect(progress.done).toBe(110);
    progress.update('a', 5, null);
    expect(progress.done).toBe(110);
    expect(progress.saved()).toEqual({ v: 100, a: 10 });
  });
});

describe('error details', () => {
  it('removes links, tokens and names', () => {
    const text = redact(
      'ERROR https://user:pass@site.example/private/file?token=abc123 at C:\\Users\\Somebody\\x, sig=0011 key: "zz" AAAABBBBCCCCDDDDEEEEFFFF11112222',
    );
    expect(text).toContain('https://site.example/...');
    for (const secret of ['user', 'pass', 'private', 'abc123', 'Somebody', '0011', 'EEEEFFFF']) {
      expect(text.toLowerCase().replace('c:\\users\\', '')).not.toContain(secret.toLowerCase());
    }
    expect(redact('x'.repeat(50_000)).length).toBeLessThanOrEqual(4000);
  });

  it('knows which problems pass by themselves', () => {
    expect(errorProblem('ERROR: Connection timed out').temporary).toBe(true);
    expect(errorProblem('ERROR: Private video').temporary).toBe(false);
    expect(errorProblem('ERROR: No space left on device').temporary).toBe(false);
  });
});

describe('settings messages', () => {
  it('accepts only known settings and values', () => {
    expect(readChange({ name: 'tray', value: true })).toEqual({ name: 'tray', value: true });
    expect(readChange({ name: 'speedLimit', value: null })).toEqual({ name: 'speedLimit', value: null });
    for (const change of [
      { name: 'folder', value: 'C:\\Windows' },
      { name: 'tray', value: 1 },
      { name: 'simultaneous', value: 0 },
      { name: 'simultaneous', value: 6 },
      { name: 'simultaneous', value: 1.5 },
      { name: 'speedLimit', value: 0 },
      { name: '__proto__', value: true },
      null,
      'tray',
    ]) {
      expect(() => readChange(change)).toThrow('Invalid message');
    }
  });
});

describe('saved downloads', () => {
  const saved: SavedDownload = {
    id: '11111111-2222-4333-8444-555555555555',
    created: 1,
    link: 'https://a.example/x',
    engine: 'video',
    title: 'x',
    name: 'x.mp4',
    extension: 'mp4',
    kind: 'video',
    choice: { id: 'best', label: '1080p', bytes: null, estimated: false, parts: [{ id: '137', bytes: null }] },
    state: 'paused',
    partsDone: { 137: 5 },
    doneBytes: 5,
    totalBytes: null,
    root: 'C:\\save',
    job: null,
    path: null,
    version: null,
    error: null,
    details: null,
    warning: null,
  };

  it('accepts a complete record', () => {
    expect(readSaved(saved)).toBe(saved);
  });

  it.each([
    ['link', 'file:///C:/x'],
    ['link', 'https://a.example/\n--exec calc'],
    ['id', '../../x'],
    ['job', '..\\..\\Windows'],
    ['extension', '../exe'],
    ['root', 'relative'],
    ['path', 'C:\\save\\evil.exe'],
    ['state', 'admin'],
    ['doneBytes', -1],
    ['choice', { ...saved.choice, parts: [{ id: '--exec', bytes: null }] }],
    ['choice', { ...saved.choice, parts: [] }],
    ['partsDone', { a: 'b' }],
  ])('rejects a changed %s', (field, value) => {
    expect(readSaved({ ...saved, [field]: value })).toBeNull();
  });
});

describe('fair sharing', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('serves downloads in turn, and lets everything go without a limit', async () => {
    const throttle = new Throttle();
    throttle.setLimit(1000);
    const order: string[] = [];
    for (let k = 0; k < 4; k++) void throttle.take('many', 100).then(() => order.push('many'));
    void throttle.take('one', 100).then(() => order.push('one'));
    await vi.advanceTimersByTimeAsync(250);
    expect(order).toContain('one');
    expect(order.length).toBeLessThan(5);
    throttle.setLimit(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toHaveLength(5);
  });
});
