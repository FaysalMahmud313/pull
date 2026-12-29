import { isAbsolute } from 'node:path';
import { SWITCHES, type SettingChange, type SettingsView, type SwitchName } from '../shared/api';
import { LIMITS, MAX_SIMULTANEOUS, type SpeedLimitValue } from '../shared/limits';
import { InvalidMessage } from './schema';
import type { Store } from './store';

const SWITCH_DEFAULTS: Record<SwitchName, boolean> = {
  subfolders: true,
  clipboard: false,
  notifications: true,
  tray: false,
  history: true,
  updates: true,
  browser: false,
};

export function readChange(value: unknown): SettingChange {
  if (typeof value !== 'object' || value === null) throw new InvalidMessage();
  const { name, value: wanted } = value as Record<string, unknown>;
  if (SWITCHES.includes(name as SwitchName) && typeof wanted === 'boolean') {
    return { name: name as SwitchName, value: wanted };
  }
  if (name === 'simultaneous' && Number.isInteger(wanted) && Number(wanted) >= 1 && Number(wanted) <= MAX_SIMULTANEOUS) {
    return { name, value: Number(wanted) };
  }
  if (name === 'speedLimit' && LIMITS.includes(wanted as SpeedLimitValue)) return { name, value: wanted as SpeedLimitValue };
  throw new InvalidMessage();
}

export class Settings {
  readonly values: SettingsView;

  constructor(
    private readonly store: Store,
    defaultFolder: string,
  ) {
    this.values = { ...SWITCH_DEFAULTS, folder: defaultFolder, simultaneous: 3, speedLimit: null };
    for (const [name, value] of Object.entries(store.settings())) {
      if (name === 'folder' && typeof value === 'string' && value.length <= 1000 && isAbsolute(value)) {
        this.values.folder = value;
        continue;
      }
      try {
        Object.assign(this.values, { [name]: readChange({ name, value }).value });
      } catch {
        continue;
      }
    }
  }

  change({ name, value }: SettingChange): void {
    Object.assign(this.values, { [name]: value });
    this.store.saveSetting(name, value);
  }

  setFolder(folder: string): void {
    this.values.folder = folder;
    this.store.saveSetting('folder', folder);
  }
}
