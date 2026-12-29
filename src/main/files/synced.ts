import { resolve } from 'node:path';
import { isInside } from './inside';

const NAMES: readonly [RegExp, string][] = [
  [/^onedrive(?: |$|-)/i, 'OneDrive'],
  [/^dropbox(?: |$|\()/i, 'Dropbox'],
  [/^google ?drive(?: |$)|^my drive$/i, 'Google Drive'],
  [/^iclouddrive$/i, 'iCloud Drive'],
  [/^box(?: sync)?$/i, 'Box'],
];

export function syncService(folder: string, environment: NodeJS.ProcessEnv = process.env): string | null {
  const target = resolve(folder);
  const roots = [environment.OneDrive, environment.OneDriveCommercial, environment.OneDriveConsumer];
  for (const root of roots) {
    if (root && (resolve(root).toLowerCase() === target.toLowerCase() || isInside(root, target))) return 'OneDrive';
  }
  for (const part of target.split(/[\\/]/)) {
    const match = NAMES.find(([pattern]) => pattern.test(part));
    if (match) return match[1];
  }
  return null;
}
