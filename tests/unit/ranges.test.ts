import { describe, expect, it } from 'vitest';
import { doneBytes, eighths, readContentRange, readSavedRanges, splitEvenly, takeHalf, type Range } from '../../src/main/ordinary/ranges';

const MB = 1_000_000;

describe('ranges of a file', () => {
  it('covers the whole file exactly once', () => {
    for (const total of [1, 999_999, 5 * MB + 3, 123_456_789]) {
      const ranges = splitEvenly(total);
      expect(ranges.length).toBe(Math.min(8, Math.max(1, Math.floor(total / MB))));
      expect(ranges[0]!.from).toBe(0);
      expect(ranges.at(-1)!.to).toBe(total);
      ranges.slice(1).forEach(({ from }, k) => expect(from).toBe(ranges[k]!.to));
    }
  });

  it('gives a free connection half of the slowest part', () => {
    const ranges = splitEvenly(80 * MB);
    ranges.forEach((range, k) => (range.at = k === 3 ? range.from : range.to));
    const half = takeHalf(ranges, () => true)!;
    expect(half).toEqual({ from: 35 * MB, at: 35 * MB, to: 40 * MB });
    expect(ranges[3]!.to).toBe(35 * MB);
    expect(readSavedRanges(JSON.stringify({ total: 80 * MB, ranges }), 80 * MB)).not.toBeNull();
    ranges.forEach((range) => (range.at = range.to));
    expect(takeHalf(ranges, () => false)).toBeNull();
  });

  it('never splits what is almost finished', () => {
    expect(takeHalf([{ from: 0, at: 0, to: 1_900_000 }], () => true)).toBeNull();
  });

  it('shows the real eighths', () => {
    const ranges: Range[] = [{ from: 0, at: 100, to: 400 }, { from: 400, at: 450, to: 800 }];
    expect(eighths(ranges, 800)).toEqual([1, 0, 0, 0, 0.5, 0, 0, 0]);
    expect(doneBytes(ranges)).toBe(150);
    expect(eighths([{ from: 0, at: 0, to: 3 }], 3)).toEqual(Array(8).fill(0));
  });

  it('refuses damaged or hostile records', () => {
    const good = { total: 10, ranges: [{ from: 0, at: 3, to: 5 }, { from: 5, at: 5, to: 10 }] };
    expect(readSavedRanges(JSON.stringify(good), 3)).toEqual(good);
    expect(readSavedRanges(JSON.stringify(good), 2)).toBeNull();
    for (const ranges of [[], [{ from: 0, at: 0, to: 9 }], [{ from: 1, at: 1, to: 10 }], [{ from: 0, at: 11, to: 10 }], [{ from: 0, at: -1, to: 10 }], [{ from: 0, at: 1.5, to: 10 }], [null], 'x']) {
      expect(readSavedRanges(JSON.stringify({ total: 10, ranges }), 100)).toBeNull();
    }
    for (const text of ['', 'null', '[]', '{', '{"total":1e999,"ranges":[]}']) expect(readSavedRanges(text, 100)).toBeNull();
  });

  it('reads only exact range answers', () => {
    expect(readContentRange('bytes 0-9/10')).toEqual({ start: 0, end: 10, total: 10 });
    for (const text of [undefined, '', 'bytes */10', 'bytes 0-9/*', 'bytes 5-4/10', 'bytes 0-10/10', 'bytes -1-4/10', 'items 0-9/10']) {
      expect(readContentRange(text)).toBeNull();
    }
  });
});
