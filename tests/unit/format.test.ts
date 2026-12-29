import { describe, expect, it } from 'vitest';
import type { DownloadView } from '../../src/shared/downloads';
import { formatAmount, formatRate, formatSize, formatTimeLeft, statusLine } from '../../src/shared/format';

const MB = 1_000_000;

describe('sizes', () => {
  it.each([
    [0, '0 KB'],
    [512_000, '512 KB'],
    [999_600, '1.0 MB'],
    [8.4 * MB, '8.4 MB'],
    [9.96 * MB, '10 MB'],
    [420 * MB, '420 MB'],
    [999 * MB, '999 MB'],
    [999.6 * MB, '1.00 GB'],
    [1400 * MB, '1.40 GB'],
  ])('formats %d as %s', (bytes, expected) => {
    expect(formatSize(bytes)).toBe(expected);
  });

  it('matches the approved examples', () => {
    expect(formatAmount(231 * MB, 420 * MB)).toEqual({ amount: '231', total: 'of 420 MB' });
    expect(formatAmount(560 * MB, 1400 * MB)).toEqual({ amount: '0.56', total: 'of 1.40 GB' });
  });

  it('shows tiny files in bytes', () => {
    expect(formatSize(8)).toBe('8 B');
    expect(formatAmount(8, 8)).toEqual({ amount: '8', total: 'of 8 B' });
  });

  it('shows no total when it is unknown', () => {
    expect(formatAmount(231 * MB, null)).toEqual({ amount: '231', total: 'MB' });
  });

  it('never looks complete early', () => {
    expect(formatAmount(419.9 * MB, 420 * MB).amount).toBe('419');
    expect(formatAmount(420 * MB, 420 * MB).amount).toBe('420');
  });

  it('never goes backwards while a download grows', () => {
    for (const total of [900_000, 8 * MB, 420 * MB, 1400 * MB]) {
      let last = -1;
      for (let step = 0; step <= 1000; step++) {
        const value = Number(formatAmount((total * step) / 1000, total).amount);
        expect(value).toBeGreaterThanOrEqual(last);
        last = value;
      }
    }
  });
});

describe('status', () => {
  const base: DownloadView = {
    id: '1',
    name: 'a.mp4',
    kind: 'video',
    state: 'downloading',
    doneBytes: 223.2 * MB,
    totalBytes: 420 * MB,
    bytesPerSecond: 8.2 * MB,
    parts: [],
  };

  it('shows speed and time left', () => {
    expect(statusLine(base)).toBe('8.2 MB/s, 24 s left');
  });

  it('never invents a time when it cannot know', () => {
    expect(statusLine({ ...base, totalBytes: null })).toBe('8.2 MB/s');
    expect(statusLine({ ...base, bytesPerSecond: 0 })).toBe('0.0 MB/s');
  });

  it('names the other states', () => {
    expect(statusLine({ ...base, state: 'reconnecting' })).toBe('Reconnecting');
    expect(statusLine({ ...base, state: 'processing' })).toBe('Finishing up');
    expect(statusLine({ ...base, state: 'failed', error: 'The disk is full.' })).toBe('The disk is full.');
  });

  it('formats speed and long times', () => {
    expect(formatRate(0)).toBe('0.0 MB/s');
    expect(formatTimeLeft(59.6)).toBe('1 min left');
    expect(formatTimeLeft(0.2)).toBe('1 s left');
    expect(formatTimeLeft(3600)).toBe('1 h left');
    expect(formatTimeLeft(5400)).toBe('1 h 30 min left');
    expect(formatTimeLeft(Infinity)).toBe('');
  });
});
