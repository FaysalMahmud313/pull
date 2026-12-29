import { execFile, execFileSync, spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import type { ProcessLog } from './leftovers';

const TASKKILL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
const MAX_LINE = 65_536;
const MAX_ERRORS = 65_536;

const running = new Set<ChildProcess>();
let log: ProcessLog | null = null;

export const recordProcesses = (target: ProcessLog): void => {
  log = target;
};

const isAlive = (child: ChildProcess): boolean =>
  child.pid !== undefined && child.exitCode === null && child.signalCode === null;

const killArguments = (child: ChildProcess): string[] => ['/PID', String(child.pid), '/T', '/F'];

export function killTree(child: ChildProcess): void {
  if (!isAlive(child)) return;
  execFile(TASKKILL, killArguments(child), { windowsHide: true }, () => {
    if (isAlive(child)) child.kill();
  });
}

export function killEverything(): void {
  for (const child of running) {
    if (!isAlive(child)) continue;
    try {
      execFileSync(TASKKILL, killArguments(child), { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    } catch {
      child.kill();
    }
  }
}

export function startTool(file: string, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): ChildProcessWithoutNullStreams {
  const child = spawn(file, args, { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  running.add(child);
  if (child.pid !== undefined) log?.add({ pid: child.pid, file, started: Date.now() });
  const forget = () => {
    if (!running.delete(child)) return;
    if (child.pid !== undefined) log?.remove(child.pid);
  };
  child.once('error', forget);
  child.once('close', forget);
  child.stdin.on('error', () => undefined);
  return child;
}

export interface ToolRun {
  file: string;
  args: readonly string[];
  input: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  signal: AbortSignal;
  maxOutput: number;
  silenceMs: number;
  onLine?: (line: string) => void;
}

export interface ToolResult {
  code: number | null;
  output: string;
  errors: string;
  stopped: 'aborted' | 'silent' | 'too-much-output' | null;
}

export function runTool(run: ToolRun): Promise<ToolResult> {
  return new Promise((done, fail) => {
    if (run.signal.aborted) {
      done({ code: null, output: '', errors: '', stopped: 'aborted' });
      return;
    }
    const child = startTool(run.file, run.args, run.env, run.cwd);
    let stopped: ToolResult['stopped'] = null;
    let output = '';
    let pending = '';
    let errors = '';
    let size = 0;

    const stop = (reason: NonNullable<ToolResult['stopped']>) => {
      stopped ??= reason;
      killTree(child);
    };
    const onAbort = () => stop('aborted');
    let silence = setTimeout(() => stop('silent'), run.silenceMs);
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => stop('silent'), run.silenceMs);
    };
    const finish = () => {
      clearTimeout(silence);
      run.signal.removeEventListener('abort', onAbort);
    };
    run.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      heard();
      if (stopped) return;
      if (!run.onLine) {
        size += chunk.length;
        if (size > run.maxOutput) stop('too-much-output');
        else output += chunk;
        return;
      }
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      if (pending.length > MAX_LINE) stop('too-much-output');
      for (const line of lines) if (line.length <= MAX_LINE) run.onLine(line.trimEnd());
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      errors = (errors + chunk).slice(-MAX_ERRORS);
    });
    child.once('error', (error) => {
      finish();
      fail(error);
    });
    child.once('close', (code) => {
      finish();
      if (run.onLine && pending && !stopped) run.onLine(pending.trimEnd());
      done({ code, output, errors, stopped });
    });
    child.stdin.end(run.input);
  });
}
