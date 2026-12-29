export interface Range {
  from: number;
  at: number;
  to: number;
}

export const PARTS = 8;
const SMALLEST = 1_000_000;

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function splitEvenly(total: number): Range[] {
  const count = Math.min(PARTS, Math.max(1, Math.floor(total / SMALLEST)));
  const edge = (k: number) => Math.floor((total * k) / count);
  return Array.from({ length: count }, (_none, k) => ({ from: edge(k), at: edge(k), to: edge(k + 1) }));
}

export function takeHalf(ranges: Range[], isBusy: (range: Range) => boolean): Range | null {
  const free = ranges.find((range) => range.at < range.to && !isBusy(range));
  if (free) return free;
  const largest = ranges.reduce<Range | null>((top, range) => (!top || range.to - range.at > top.to - top.at ? range : top), null);
  if (!largest || largest.to - largest.at < SMALLEST * 2) return null;
  const middle = largest.at + Math.ceil((largest.to - largest.at) / 2);
  const half = { from: middle, at: middle, to: largest.to };
  largest.to = middle;
  ranges.splice(ranges.indexOf(largest) + 1, 0, half);
  return half;
}

export const doneBytes = (ranges: readonly Range[]): number => ranges.reduce((sum, { from, at }) => sum + at - from, 0);

export function eighths(ranges: readonly Range[], total: number): number[] {
  return Array.from({ length: PARTS }, (_none, k) => {
    const [start, end] = [(total * k) / PARTS, (total * (k + 1)) / PARTS];
    if (end <= start) return 0;
    const filled = ranges.reduce((sum, { from, at }) => sum + Math.max(0, Math.min(at, end) - Math.max(from, start)), 0);
    return Math.min(1, filled / (end - start));
  });
}

export interface Saved {
  total: number;
  ranges: Range[];
}

export function readSavedRanges(text: string, size: number): Saved | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const { total, ranges } = (raw ?? {}) as Record<string, unknown>;
  if (!isCount(total) || total === 0 || !Array.isArray(ranges) || ranges.length === 0 || ranges.length > 10_000) return null;
  const clean: Range[] = [];
  let edge = 0;
  for (const value of ranges) {
    const { from, at, to } = (value ?? {}) as Record<string, unknown>;
    if (!isCount(from) || !isCount(at) || !isCount(to) || from !== edge || at < from || at > to || to <= from) return null;
    if (at > from && at > size) return null;
    clean.push({ from, at, to });
    edge = to;
  }
  return edge === total ? { total, ranges: clean } : null;
}

export function readContentRange(header: string | undefined): { start: number; end: number; total: number } | null {
  const match = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15})$/i.exec(header?.trim() ?? '');
  if (!match) return null;
  const [start, end, total] = match.slice(1).map(Number) as [number, number, number];
  return start <= end && end < total ? { start, end: end + 1, total } : null;
}
