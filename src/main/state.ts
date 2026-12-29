import type { DownloadState } from '../shared/downloads';

const NEXT: Record<DownloadState, readonly DownloadState[]> = {
  queued: ['probing', 'paused', 'failed'],
  probing: ['downloading', 'processing', 'paused', 'reconnecting', 'failed'],
  downloading: ['processing', 'paused', 'reconnecting', 'failed'],
  paused: ['queued'],
  reconnecting: ['downloading', 'processing', 'paused', 'failed'],
  processing: ['done', 'failed'],
  done: ['queued'],
  failed: ['queued'],
};

export const canMove = (from: DownloadState, to: DownloadState): boolean => NEXT[from].includes(to);

export function move(from: DownloadState, to: DownloadState): DownloadState {
  if (!canMove(from, to)) throw new Error(`A download cannot go from ${from} to ${to}`);
  return to;
}
