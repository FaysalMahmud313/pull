import type { DownloadView } from './downloads';

const KB = 1000;
const MB = 1000 * KB;
const GB = 1000 * MB;

type Unit = { size: number; label: string; digits: number };

function unitFor(bytes: number): Unit {
  if (bytes >= 999.5 * MB) return { size: GB, label: 'GB', digits: 2 };
  if (bytes >= 9.95 * MB) return { size: MB, label: 'MB', digits: 0 };
  if (bytes >= 999.5 * KB) return { size: MB, label: 'MB', digits: 1 };
  return { size: KB, label: 'KB', digits: 0 };
}

const round = (bytes: number, unit: Unit): string => (bytes / unit.size).toFixed(unit.digits);

function floor(bytes: number, unit: Unit): string {
  const scale = 10 ** unit.digits;
  return (Math.floor((bytes * scale) / unit.size) / scale).toFixed(unit.digits);
}

const BYTES: Unit = { size: 1, label: 'B', digits: 0 };
const unitForTotal = (bytes: number): Unit => (bytes > 0 && bytes < 999.5 ? BYTES : unitFor(bytes));

export function formatSize(bytes: number): string {
  const unit = unitForTotal(bytes);
  return `${round(bytes, unit)} ${unit.label}`;
}

export function formatAmount(doneBytes: number, totalBytes: number | null): { amount: string; total: string } {
  if (totalBytes === null) {
    const unit = unitFor(doneBytes);
    return { amount: floor(doneBytes, unit), total: unit.label };
  }
  const unit = unitForTotal(totalBytes);
  const amount = doneBytes >= totalBytes ? round(totalBytes, unit) : floor(doneBytes, unit);
  return { amount, total: `of ${round(totalBytes, unit)} ${unit.label}` };
}

export const formatRate = (bytesPerSecond: number): string => `${(bytesPerSecond / MB).toFixed(1)} MB/s`;

export function formatTimeLeft(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 60) return `${whole} s left`;
  const minutes = Math.ceil(whole / 60);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h left` : `${hours} h ${rest} min left`;
}

export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  const pad = (value: number) => String(value).padStart(2, '0');
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60];
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

export function statusLine(download: DownloadView): string {
  const { state, doneBytes, totalBytes, bytesPerSecond } = download;
  const amounts = formatAmount(doneBytes, totalBytes);
  switch (state) {
    case 'queued':
      return 'Waiting';
    case 'probing':
      return 'Checking the link';
    case 'downloading': {
      const left =
        totalBytes !== null && bytesPerSecond > 0
          ? formatTimeLeft((totalBytes - doneBytes) / bytesPerSecond)
          : '';
      return left ? `${formatRate(bytesPerSecond)}, ${left}` : formatRate(bytesPerSecond);
    }
    case 'paused':
      return `Paused, ${amounts.amount} ${amounts.total}`;
    case 'reconnecting':
      return 'Reconnecting';
    case 'processing':
      return 'Finishing up';
    case 'done':
      return `Finished, ${formatSize(totalBytes ?? doneBytes)}`;
    case 'failed':
      return download.error ?? 'This download stopped. Try again.';
  }
}
