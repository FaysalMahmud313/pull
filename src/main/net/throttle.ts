import { Transform, type Readable, type Writable } from 'node:stream';

const BURST_SECONDS = 0.1;

export class Throttle {
  private limit: number | null = null;
  private balance = 0;
  private updated = performance.now();
  private timer: NodeJS.Timeout | null = null;
  private readonly waiting = new Map<string, { bytes: number; go: () => void }[]>();

  setLimit(bytesPerSecond: number | null): void {
    this.limit = bytesPerSecond;
    this.balance = 0;
    this.updated = performance.now();
    this.serve();
  }

  take(owner: string, bytes: number): Promise<void> {
    return new Promise((go) => {
      const queue = this.waiting.get(owner);
      if (queue) queue.push({ bytes, go });
      else this.waiting.set(owner, [{ bytes, go }]);
      this.serve();
    });
  }

  release(owner: string): void {
    const queue = this.waiting.get(owner) ?? [];
    this.waiting.delete(owner);
    for (const { go } of queue) go();
  }

  private next(): { bytes: number; go: () => void } | null {
    for (const [owner, queue] of this.waiting) {
      this.waiting.delete(owner);
      const turn = queue.shift();
      if (queue.length > 0) this.waiting.set(owner, queue);
      if (turn) return turn;
    }
    return null;
  }

  private serve(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.limit === null) {
      for (let turn = this.next(); turn; turn = this.next()) turn.go();
      return;
    }
    const now = performance.now();
    this.balance = Math.min(this.limit * BURST_SECONDS, this.balance + ((now - this.updated) / 1000) * this.limit);
    this.updated = now;
    while (this.balance >= 0) {
      const turn = this.next();
      if (!turn) return;
      this.balance -= turn.bytes;
      turn.go();
    }
    if (this.waiting.size > 0) {
      this.timer = setTimeout(() => this.serve(), Math.max(1, Math.ceil((-this.balance / this.limit) * 1000)));
    }
  }
}

export function flow(source: Readable, target: Writable, throttle: Throttle | null, owner: string): void {
  if (!throttle) {
    source.pipe(target);
    return;
  }
  const paced = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      void throttle.take(owner, chunk.length).then(() => done(null, chunk));
    },
  });
  target.once('close', () => paced.destroy());
  source.pipe(paced).pipe(target);
}
