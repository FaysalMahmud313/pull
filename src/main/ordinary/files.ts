import { execFile } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import { open, readFile, rename, rm, statfs, writeFile, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { DownloadEngine, EngineEvents, EngineJob } from '../engine';
import { fetchProblem } from '../inspect';
import { Refusal } from '../net/dialer';
import { FetchFailure, openLink } from '../net/fetch';
import type { NetworkFilter } from '../net/filter';
import { FILTER_STOPPED, Problem, refusalProblem } from '../problem';
import { doneBytes, eighths, PARTS, readContentRange, readSavedRanges, splitEvenly, takeHalf, type Range } from './ranges';

const run = promisify(execFile);
const FILE = 'media.bin';
const RECORD = 'media.ranges';
const REPORT_MS = 200;
const SAVE_MS = 5000;
const ANSWER_MS = 30_000;
const SILENCE_MS = 30_000;
const RETRY_MS = 1000;
const MAX_TRIES = 3;
const REAL_PROGRESS = 65_536;
const SPARSE_FROM = 64_000_000;
const SPARE_BYTES = 200_000_000;
const SPEED_MS = 3000;
const LASTING = new Set<Refusal['reason']>(['private-address', 'port', 'system-proxy']);

const setSparse = (file: string, on: boolean): Promise<boolean> =>
  run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'fsutil.exe'), ['sparse', 'setflag', file, ...(on ? [] : ['0'])], { windowsHide: true }).then(
    () => true,
    () => false,
  );

const stampOf = ({ headers }: IncomingMessage): string | null => headers['last-modified'] ?? headers.etag ?? null;

const changed = () => new Problem('The file on the website changed during the download. Try again.', { temporary: true });

class Transfer {
  private ranges: Range[] = [];
  private total: number | null = null;
  private received = 0;
  private stamp: string | null = null;
  private direct: string;
  private readonly busy = new Set<Range>();
  private readonly stop = new AbortController();
  private readonly samples: { time: number; bytes: number }[] = [];
  private failure: unknown = null;
  private most = PARTS;
  private workers = 0;
  private saving: Promise<void> | null = null;

  constructor(
    private readonly filter: NetworkFilter,
    private readonly job: EngineJob,
    private readonly events: EngineEvents,
    private readonly file: FileHandle,
    private readonly path: string,
  ) {
    this.direct = job.link;
  }

  async run(saved: ReturnType<typeof readSavedRanges>, signal: AbortSignal): Promise<void> {
    const onAbort = () => this.end(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    let savedAt = Date.now();
    const timer = setInterval(() => {
      this.report();
      if (Date.now() - savedAt < SAVE_MS) return;
      savedAt = Date.now();
      void this.save().catch((error: unknown) => this.end(error));
      void this.checkSpace().catch(() => undefined);
    }, REPORT_MS);
    try {
      if (saved) {
        this.total = saved.total;
        this.ranges = saved.ranges;
        this.report();
        await this.fill();
      } else {
        await this.begin();
      }
      if (this.failure) throw this.failure;
      this.report();
    } finally {
      clearInterval(timer);
      signal.removeEventListener('abort', onAbort);
      this.end(new Error('finished'));
      await this.saving?.catch(() => undefined);
      await this.save().catch(() => undefined);
    }
  }

  private end(reason: unknown): void {
    if (this.stop.signal.aborted) return;
    this.failure ??= reason;
    this.stop.abort(reason);
    this.filter.throttle.release(this.job.id);
  }

  private get done(): number {
    return this.ranges.length > 0 ? doneBytes(this.ranges) : this.received;
  }

  private report(): void {
    const [time, done] = [performance.now(), this.done];
    this.samples.push({ time, bytes: done });
    while (this.samples.length > 2 && time - this.samples[0]!.time > SPEED_MS) this.samples.shift();
    const first = this.samples[0]!;
    if (done === 0 && this.total === null) return;
    this.events.onProgress({
      part: this.job.parts[0] ?? 'file',
      done,
      total: this.total,
      speed: time > first.time ? Math.max(0, ((done - first.bytes) / (time - first.time)) * 1000) : 0,
      ...(this.ranges.length > 0 && this.total ? { parts: eighths(this.ranges, this.total) } : {}),
    });
  }

  private save(): Promise<void> {
    this.saving ??= this.write().finally(() => (this.saving = null));
    return this.saving;
  }

  private async write(): Promise<void> {
    if (this.ranges.length === 0 || this.total === null) return;
    const text = JSON.stringify({ total: this.total, ranges: this.ranges });
    await this.file.datasync();
    const record = join(this.job.folder, RECORD);
    await writeFile(`${record}.new`, text);
    await rename(`${record}.new`, record);
  }

  private async checkSpace(): Promise<void> {
    const { bavail, bsize } = await statfs(this.job.folder);
    const left = this.total === null ? SPARE_BYTES : this.total - this.done;
    if (bavail * bsize < Math.min(SPARE_BYTES, left)) {
      this.end(new Problem('There is not enough free space on this disk. Free some space and try again.'));
    }
  }

  private async open(range: Range | null): Promise<{ response: IncomingMessage; close: () => void }> {
    const request = new AbortController();
    const limit = setTimeout(() => request.abort(), ANSWER_MS);
    const signal = AbortSignal.any([this.stop.signal, request.signal]);
    try {
      const { url, response } = await openLink((host, port) => this.filter.connect(this.job.id, host, port), this.direct, {
        signal,
        headers: range ? { range: `bytes=${range.at}-${this.total === null ? '' : range.to - 1}` } : {},
      });
      this.direct = url.href;
      return { response, close: () => request.abort() };
    } finally {
      clearTimeout(limit);
    }
  }

  private checkStamp(response: IncomingMessage): void {
    const stamp = stampOf(response);
    if (this.stamp !== null && stamp !== null && stamp !== this.stamp) throw changed();
    this.stamp ??= stamp;
  }

  private async receive(response: IncomingMessage, close: () => void, room: () => number, onBytes: (count: number) => void, place: () => number): Promise<void> {
    let heard = Date.now();
    let waiting = true;
    const watch = setInterval(() => {
      if (waiting && Date.now() - heard > SILENCE_MS) close();
    }, 1000);
    try {
      for await (const data of response as AsyncIterable<Buffer>) {
        waiting = false;
        await this.filter.throttle.take(this.job.id, Math.min(data.length, room()));
        this.stop.signal.throwIfAborted();
        const count = Math.min(data.length, room());
        for (let at = 0; at < count; ) at += (await this.file.write(data, at, count - at, place() + at)).bytesWritten;
        onBytes(count);
        if (room() <= 0) return;
        heard = Date.now();
        waiting = true;
      }
      if (!response.complete) throw new FetchFailure('network');
    } catch (error) {
      if (error instanceof Problem || (error as NodeJS.ErrnoException).syscall === 'write') throw error;
      throw new FetchFailure('network');
    } finally {
      clearInterval(watch);
      close();
      response.destroy();
    }
  }

  private async begin(): Promise<void> {
    let first: { response: IncomingMessage; close: () => void } | null = null;
    await this.patiently(async () => {
      this.total = null;
      let opened: Awaited<ReturnType<Transfer['open']>>;
      try {
        opened = await this.open({ from: 0, at: 0, to: 0 });
      } catch (error) {
        if (!(error instanceof FetchFailure && error.status === 416)) throw error;
        opened = await this.open(null);
      }
      const { response, close } = opened;
      this.stamp = null;
      this.checkStamp(response);
      const piece = response.statusCode === 206 ? readContentRange(response.headers['content-range']) : null;
      if (response.statusCode === 206 && (!piece || piece.start !== 0)) {
        close();
        const whole = await this.open(null);
        if (whole.response.statusCode === 206) {
          whole.close();
          throw new Problem('The website sent something Pull cannot use.');
        }
        return this.receiveAll(whole.response, whole.close);
      }
      if (!piece) return this.receiveAll(response, close);
      this.total = piece.total;
      this.ranges = splitEvenly(piece.total);
      if (piece.total >= SPARSE_FROM && this.ranges.length > 1 && !(await setSparse(this.path, true))) {
        this.ranges = [{ from: 0, at: 0, to: piece.total }];
        this.most = 1;
      }
      first = { response, close };
    });
    if (first) await this.fill(first);
  }

  private async receiveAll(response: IncomingMessage, close: () => void): Promise<void> {
    const length = /^\d{1,15}$/.test(response.headers['content-length'] ?? '') ? Number(response.headers['content-length']) : null;
    this.received = 0;
    this.total = length;
    await this.file.truncate(0);
    await this.receive(
      response,
      close,
      () => (length === null ? Infinity : length - this.received),
      (count) => (this.received += count),
      () => this.received,
    );
    if (length !== null && this.received !== length) throw new FetchFailure('network');
  }

  private async fill(first?: { response: IncomingMessage; close: () => void }): Promise<void> {
    const count = Math.min(this.most, Math.max(1, Math.floor(this.total! / 1_000_000)));
    await Promise.all(Array.from({ length: count }, (_none, k) => this.work(k === 0 ? first : undefined)));
    if (this.failure) throw this.failure;
    if (this.ranges.some(({ at, to }) => at < to)) throw new FetchFailure('network');
  }

  private async work(first?: { response: IncomingMessage; close: () => void }): Promise<void> {
    this.workers += 1;
    try {
      let given = first;
      while (!this.stop.signal.aborted && this.workers <= this.most) {
        const range = takeHalf(this.ranges, (candidate) => this.busy.has(candidate));
        if (!range) return;
        this.busy.add(range);
        try {
          await this.patiently(async () => {
            const opened = given ?? (await this.open(range));
            given = undefined;
            await this.receiveRange(range, opened.response, opened.close);
          }, () => range.at);
        } finally {
          this.busy.delete(range);
        }
      }
    } catch (error) {
      const isCrowded = error instanceof FetchFailure && this.workers > 1;
      if (isCrowded) this.most = Math.max(1, this.workers - 1);
      else this.end(error);
    } finally {
      this.workers -= 1;
    }
  }

  private async receiveRange(range: Range, response: IncomingMessage, close: () => void): Promise<void> {
    const piece = readContentRange(response.headers['content-range']);
    try {
      if (response.statusCode !== 206 || !piece || piece.start !== range.at || piece.total !== this.total) throw changed();
      this.checkStamp(response);
    } catch (error) {
      close();
      throw error;
    }
    await this.receive(
      response,
      close,
      () => range.to - range.at,
      (count) => (range.at += count),
      () => range.at,
    );
    if (range.at < range.to) throw new FetchFailure('network');
  }

  private async patiently(action: () => Promise<void>, position: () => number = () => this.done): Promise<void> {
    let tries = 0;
    for (;;) {
      const before = position();
      try {
        return await action();
      } catch (error) {
        this.stop.signal.throwIfAborted();
        const canRetry = error instanceof FetchFailure ? error.reason !== 'bad-link' && error.reason !== 'redirects' : error instanceof Refusal && !LASTING.has(error.reason);
        if (!canRetry) throw error;
        tries = position() - before >= REAL_PROGRESS ? 1 : tries + 1;
        const wasMoved = this.direct !== this.job.link;
        this.direct = this.job.link;
        const isRefused = error instanceof FetchFailure && error.reason === 'status' && error.status < 500 && !wasMoved && this.workers <= 1;
        if (tries >= MAX_TRIES || isRefused) throw error;
        await wait(RETRY_MS, undefined, { signal: this.stop.signal });
      }
    }
  }
}

export class FileEngine implements DownloadEngine {
  constructor(private readonly filter: NetworkFilter) {}

  async download(job: EngineJob, events: EngineEvents, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const path = join(job.folder, FILE);
    const record = join(job.folder, RECORD);
    this.filter.addUser(job.id, { provider: job.provider });
    let file: FileHandle | null = null;
    try {
      file = await open(path, 'r+').catch(() => null);
      const size = file ? (await file.stat()).size : 0;
      const saved = file ? readSavedRanges(await readFile(record, 'utf8').catch(() => ''), size) : null;
      if (!saved) {
        await file?.close();
        await rm(record, { force: true });
        await rm(path, { force: true });
        file = await open(path, 'wx+');
      }
      await new Transfer(this.filter, job, events, file!, path).run(saved, signal);
      const isSparse = (await file!.stat()).size >= SPARSE_FROM;
      await file!.close();
      file = null;
      if (isSparse) await setSparse(path, false);
      return path;
    } catch (error) {
      signal.throwIfAborted();
      if (!this.filter.isRunning) throw new Problem(FILTER_STOPPED);
      if (error instanceof Refusal) throw refusalProblem(error);
      if (error instanceof FetchFailure) throw fetchProblem(error);
      throw error;
    } finally {
      await file?.close().catch(() => undefined);
      this.filter.removeUser(job.id);
    }
  }
}
