import { describe, expect, it, vi } from 'vitest';
import { hasWeakeningSwitch } from '../../src/main/lockdown';

vi.mock('electron', () => ({}));
vi.mock('../../src/shared/build-kind', () => ({ BUILD_KIND: 'release' }));

describe('start switches', () => {
  it.each(['--remote-debugging-port=9222', '--no-sandbox', '-no-sandbox', '/no-sandbox', '--NO-SANDBOX', '/JS-Flags=--x'])(
    'refuses %s',
    (arg) => {
      expect(hasWeakeningSwitch(['--harmless', arg])).toBe(true);
    },
  );

  it('allows a normal start', () => {
    expect(hasWeakeningSwitch([])).toBe(false);
    expect(hasWeakeningSwitch(['--user-data-dir=C:\\x', 'no-sandbox', 'https://example.com'])).toBe(false);
  });
});
