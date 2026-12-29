import { mkdirSync, renameSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { QUALITY_IDS, type QualityId } from '../shared/api';
import { DOWNLOAD_STATES, FILE_KINDS, type DownloadState, type FileKind } from '../shared/downloads';
import { checkLink } from '../shared/link';
import { ID } from './schema';
import type { Choice } from './video/qualities';

export interface Vault {
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
}

export interface SavedDownload {
  id: string;
  created: number;
  link: string;
  engine: 'video' | 'file';
  title: string;
  name: string;
  extension: string;
  kind: FileKind;
  choice: Choice;
  state: DownloadState;
  partsDone: Record<string, number>;
  doneBytes: number;
  totalBytes: number | null;
  root: string;
  job: string | null;
  path: string | null;
  version: string | null;
  error: string | null;
  details: string | null;
  warning: string | null;
  provider?: boolean;
}

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isTextOrNull = (value: unknown, max: number): value is string | null => value === null || isText(value, max);
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isAmountOrNull = (value: unknown): value is number | null => value === null || isAmount(value);
const isFolder = (value: unknown): value is string => isText(value, 1000) && isAbsolute(value);

function isChoice(value: unknown): value is Choice {
  if (typeof value !== 'object' || value === null) return false;
  const { id, label, bytes, estimated, parts } = value as Record<string, unknown>;
  return (
    QUALITY_IDS.includes(id as QualityId) &&
    isText(label, 40) &&
    isAmountOrNull(bytes) &&
    typeof estimated === 'boolean' &&
    Array.isArray(parts) &&
    parts.length >= 1 &&
    parts.length <= 2 &&
    parts.every((part: unknown) => {
      const { id: name, bytes: size } = (part ?? {}) as Record<string, unknown>;
      return isText(name, 100) && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name) && isAmountOrNull(size);
    })
  );
}

export function readSaved(value: unknown): SavedDownload | null {
  if (typeof value !== 'object' || value === null) return null;
  const s = value as Record<string, unknown>;
  const partsDone = s.partsDone;
  const valid =
    isText(s.id, 36) &&
    ID.test(s.id) &&
    isAmount(s.created) &&
    isText(s.link, 10_000) &&
    checkLink(s.link).ok &&
    (s.engine === 'video' || s.engine === 'file') &&
    isText(s.title, 300) &&
    isText(s.name, 300) &&
    isText(s.extension, 8) &&
    /^[a-z0-9]{1,8}$/.test(s.extension) &&
    FILE_KINDS.includes(s.kind as FileKind) &&
    isChoice(s.choice) &&
    DOWNLOAD_STATES.includes(s.state as DownloadState) &&
    typeof partsDone === 'object' &&
    partsDone !== null &&
    Object.values(partsDone).every(isAmount) &&
    isAmount(s.doneBytes) &&
    isAmountOrNull(s.totalBytes) &&
    isFolder(s.root) &&
    (s.job === null || (isText(s.job, 36) && ID.test(s.job))) &&
    (s.path === null || (isFolder(s.path) && s.path.toLowerCase().endsWith(`.${s.extension}`))) &&
    isTextOrNull(s.version, 600) &&
    isTextOrNull(s.error, 500) &&
    isTextOrNull(s.details, 5000) &&
    isTextOrNull(s.warning, 500) &&
    (s.provider === undefined || typeof s.provider === 'boolean');
  return valid ? (value as SavedDownload) : null;
}

const SCHEMA = `
  PRAGMA trusted_schema = OFF;
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS downloads (id TEXT PRIMARY KEY, data BLOB NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`;

export class Store {
  private readonly database: DatabaseSync;
  readonly damaged: boolean;

  constructor(
    file: string,
    private readonly vault: Vault | null,
  ) {
    mkdirSync(dirname(file), { recursive: true });
    const opened = Store.open(file);
    this.damaged = opened === null;
    if (opened) {
      this.database = opened;
      return;
    }
    renameSync(file, `${file}.damaged-${Date.now()}`);
    const fresh = Store.open(file);
    if (!fresh) throw new Error('The history file cannot be opened');
    this.database = fresh;
  }

  private static open(file: string): DatabaseSync | null {
    let database: DatabaseSync | null = null;
    try {
      database = new DatabaseSync(file, { allowExtension: false });
      database.exec(SCHEMA);
      database.prepare('SELECT count(*) FROM downloads').get();
      database.prepare('SELECT count(*) FROM settings').get();
      return database;
    } catch {
      database?.close();
      return null;
    }
  }

  get encrypted(): boolean {
    return this.vault !== null;
  }

  downloads(): SavedDownload[] {
    if (!this.vault) return [];
    const found: SavedDownload[] = [];
    for (const { data } of this.database.prepare('SELECT data FROM downloads').all()) {
      try {
        const saved = readSaved(JSON.parse(this.vault.decrypt(Buffer.from(data as Uint8Array))));
        if (saved) found.push(saved);
      } catch {
        continue;
      }
    }
    return found.sort((a, b) => a.created - b.created);
  }

  save(download: SavedDownload): void {
    if (!this.vault) return;
    this.database
      .prepare('INSERT INTO downloads (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data')
      .run(download.id, this.vault.encrypt(JSON.stringify(download)));
  }

  remove(id: string): void {
    this.database.prepare('DELETE FROM downloads WHERE id = ?').run(id);
  }

  settings(): Record<string, unknown> {
    const found: Record<string, unknown> = {};
    for (const { name, value } of this.database.prepare('SELECT name, value FROM settings').all()) {
      try {
        found[String(name)] = JSON.parse(String(value));
      } catch {
        continue;
      }
    }
    return found;
  }

  saveSetting(name: string, value: unknown): void {
    this.database
      .prepare('INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value')
      .run(name, JSON.stringify(value));
  }

  close(): void {
    this.database.close();
  }
}
