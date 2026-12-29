import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import pins from '../../../tools.json';

const CHECKSUMS: Record<string, string> = Object.assign({}, ...Object.values(pins).map(({ files }) => files));
export const BUNDLED_YT_DLP = pins['yt-dlp'].version;

export type ToolName = 'yt-dlp.exe' | 'deno.exe' | 'ffmpeg.exe';

export class ToolProblem extends Error {}

export class Toolbox {
  private readonly replaced = new Map<ToolName, { path: string; checksum: string }>();

  constructor(
    readonly folder: string,
    private readonly checksums: Record<string, string> = CHECKSUMS,
  ) {}

  replace(name: ToolName, path: string, checksum: string): void {
    this.replaced.set(name, { path, checksum });
  }

  restore(name: ToolName): void {
    this.replaced.delete(name);
  }

  async verify(...names: ToolName[]): Promise<void> {
    await Promise.all(names.map((name) => this.verifyFile(this.path(name), this.replaced.get(name)?.checksum ?? this.checksums[name])));
  }

  async verifyFile(file: string, expected: string | undefined): Promise<void> {
    const hash = createHash('sha256');
    try {
      await pipeline(createReadStream(file, { highWaterMark: 1 << 20 }), hash);
    } catch {
      throw new ToolProblem(`${basename(file)} is missing`);
    }
    if (hash.digest('hex') !== expected) throw new ToolProblem(`${basename(file)} has changed`);
  }

  path(name: ToolName): string {
    return this.replaced.get(name)?.path ?? join(this.folder, name);
  }
}
