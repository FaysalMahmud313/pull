import type { Part } from './qualities';

interface PartProgress {
  done: number;
  total: number | null;
  fresh: boolean;
}

export class CombinedProgress {
  private readonly parts: Map<string, PartProgress>;

  constructor(parts: readonly Part[], saved: Readonly<Record<string, number>> = {}) {
    this.parts = new Map(
      parts.map(({ id, bytes }) => [id, { done: Object.hasOwn(saved, id) ? saved[id]! : 0, total: bytes, fresh: true }]),
    );
  }

  startRun(): void {
    for (const part of this.parts.values()) part.fresh = true;
  }

  update(id: string, done: number | null, total: number | null): void {
    const part = this.parts.get(id) ?? (this.parts.size === 1 ? [...this.parts.values()][0] : undefined);
    if (!part) return;
    if (total !== null) part.total = total;
    if (done === null) return;
    part.done = part.fresh ? done : Math.max(part.done, done);
    part.fresh = false;
  }

  saved(): Record<string, number> {
    return Object.fromEntries([...this.parts].map(([id, { done }]) => [id, done]));
  }

  get done(): number {
    return [...this.parts.values()].reduce((sum, { done }) => sum + done, 0);
  }

  get total(): number | null {
    let sum = 0;
    for (const { done, total } of this.parts.values()) {
      if (total === null) return null;
      sum += Math.max(done, total);
    }
    return sum;
  }
}
