import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CLOCK_SLACK = 5000;

export interface ProcessRecord {
  pid: number;
  file: string;
  started: number;
}

const isRecord = (value: unknown): value is ProcessRecord => {
  const { pid, file, started } = (value ?? {}) as Record<string, unknown>;
  return Number.isInteger(pid) && Number(pid) > 4 && typeof file === 'string' && isAbsolute(file) && typeof started === 'number';
};

export class ProcessLog {
  private records: ProcessRecord[] = [];

  constructor(private readonly path: string) {}

  add(record: ProcessRecord): void {
    this.records.push(record);
    this.save();
  }

  remove(pid: number): void {
    this.records = this.records.filter((record) => record.pid !== pid);
    this.save();
  }

  async endLeftovers(): Promise<number> {
    let old: ProcessRecord[] = [];
    try {
      const saved: unknown = JSON.parse(readFileSync(this.path, 'utf8'));
      if (Array.isArray(saved)) old = saved.filter(isRecord).slice(0, 50);
    } catch {
      return 0;
    }
    let ended = 0;
    if (old.length > 0) {
      const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
      const filter = old.map(({ pid }) => `ProcessId=${pid}`).join(' OR ');
      const script = `@(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; file = $_.ExecutablePath; started = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } }) | ConvertTo-Json -Compress`;
      const { stdout } = await run(
        join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 15_000 },
      ).catch(() => ({ stdout: '' }));
      const found: unknown = stdout.trim() ? JSON.parse(stdout) : [];
      for (const live of (Array.isArray(found) ? found : [found]).filter(isRecord)) {
        const ours = old.some(
          ({ pid, file, started }) =>
            pid === live.pid && file.toLowerCase() === live.file.toLowerCase() && Math.abs(started - live.started) < CLOCK_SLACK,
        );
        if (!ours) continue;
        await run(join(system, 'taskkill.exe'), ['/PID', String(live.pid), '/T', '/F'], { windowsHide: true }).catch(() => undefined);
        ended += 1;
      }
    }
    this.save();
    return ended;
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.records));
  }
}
