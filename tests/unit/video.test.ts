import { describe, expect, it } from 'vitest';
import type { DownloadState } from '../../src/shared/downloads';
import { syncService } from '../../src/main/files/synced';
import { canMove, move } from '../../src/main/state';
import { toolEnvironment } from '../../src/main/tools/environment';
import { Toolbox } from '../../src/main/tools/toolbox';
import { explainErrors } from '../../src/main/problem';
import { CombinedProgress } from '../../src/main/video/progress';
import { findQualities } from '../../src/main/video/qualities';
import { readImage } from '../../src/main/video/thumbnail';
import { downloadArguments, linkInput, probeArguments, readLine } from '../../src/main/video/yt-dlp';

const video = (id: string, height: number, extra = {}) => ({
  format_id: id,
  protocol: 'https',
  ext: 'mp4',
  vcodec: 'avc1.64',
  acodec: 'none',
  width: Math.round((height * 16) / 9),
  height,
  filesize: height * 1000,
  ...extra,
});
const audio = { format_id: '140', protocol: 'https', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 5000 };

describe('qualities', () => {
  it('offers only what exists, with combined sizes', () => {
    const found = findQualities([video('137', 1080), video('22', 480), audio], 100);
    expect(found.map(({ label }) => label)).toEqual(['1080p', 'Audio only']);
    expect(found[0]).toMatchObject({ bytes: 1_085_000, estimated: false, parts: [{ id: '137' }, { id: '140' }] });
    expect(found[1]).toMatchObject({ estimated: true });
  });

  it('prefers audio with real details, as YouTube lists it', () => {
    const vague = { format_id: '233', protocol: 'm3u8_native', ext: 'mp4', vcodec: 'none' };
    const softened = { ...audio, format_id: '140-drc', tbr: 129.532, language_preference: -1 };
    const normal = { ...audio, tbr: 129.52, language_preference: -1 };
    const dubbed = { ...audio, format_id: '140-1', tbr: 200, language_preference: -10 };
    const [found] = findQualities([vague, softened, normal, dubbed, video('137', 1080)], 150);
    expect(found?.parts.map(({ id }) => id)).toEqual(['137', '140']);
    expect(found).toMatchObject({ bytes: 1_085_000, estimated: false });
  });

  it('marks estimates and unknown sizes', () => {
    const [estimate] = findQualities([video('a', 1080, { filesize: undefined, filesize_approx: 9000 }), audio], 100);
    expect(estimate).toMatchObject({ bytes: 14_000, estimated: true });
    const [unknown] = findQualities([video('a', 1080, { filesize: undefined }), audio], null);
    expect(unknown).toMatchObject({ bytes: null });
  });

  it('recognises wide and upright videos', () => {
    expect(findQualities([video('a', 800, { width: 1920 })], 1)[0]?.label).toBe('1080p');
    expect(findQualities([video('a', 1920, { width: 1080 })], 1)[0]?.label).toBe('1080p');
  });

  it('shows the real quality when none of the usual ones exist', () => {
    expect(findQualities([video('a', 360), video('b', 480), audio], 1)[0]).toMatchObject({ id: 'best', label: '480p' });
  });

  it('ignores protected, odd and hostile formats', () => {
    const hostile = [
      video('a', 1080, { has_drm: true }),
      video('b+c/--exec calc', 1080),
      video('--exec', 1080),
      video('d', 1080, { protocol: 'rtmp' }),
      video('e', 1080, { protocol: 'file' }),
      null,
      'text',
      { format_id: 5 },
    ];
    expect(findQualities(hostile, 1)).toEqual([]);
    expect(findQualities('nope', 1)).toEqual([]);
  });
});

describe('combined progress', () => {
  it('adds video and audio and never goes backwards', () => {
    const progress = new CombinedProgress([{ id: 'v', bytes: 100 }, { id: 'a', bytes: 20 }]);
    const seen: number[] = [];
    for (const [id, done] of [['v', 50], ['v', 100], ['a', 0], ['a', 10], ['a', 5], ['a', 20]] as const) {
      progress.update(id, done, null);
      seen.push(progress.done);
    }
    expect(seen).toEqual([50, 100, 100, 110, 110, 120]);
    expect(progress.total).toBe(120);
  });

  it('never invents a total', () => {
    const progress = new CombinedProgress([{ id: 'v', bytes: 100 }, { id: 'a', bytes: null }]);
    expect(progress.total).toBeNull();
    progress.update('a', 1, 30);
    expect(progress.total).toBe(130);
    progress.update('other', 999, 999);
    expect(progress.done).toBe(1);
  });
});

describe('states', () => {
  it('allows only sensible moves', () => {
    expect(move('queued', 'probing')).toBe('probing');
    const wrong: [DownloadState, DownloadState][] = [
      ['queued', 'done'],
      ['done', 'downloading'],
      ['paused', 'downloading'],
      ['processing', 'downloading'],
      ['failed', 'done'],
      ['downloading', 'done'],
    ];
    for (const [from, to] of wrong) {
      expect(canMove(from, to)).toBe(false);
      expect(() => move(from, to)).toThrow();
    }
  });
});

describe('yt-dlp', () => {
  const toolbox = new Toolbox('C:\\tools');

  it('keeps the link off the command line', () => {
    for (const args of [probeArguments(toolbox), downloadArguments(toolbox, 'C:\\job', ['137', '140'])]) {
      expect(args.join(' ')).not.toMatch(/https?:\/\//);
      expect(args).toEqual(expect.arrayContaining(['--ignore-config', '--no-plugin-dirs', '--no-exec', '--no-cookies-from-browser', '--batch-file=-']));
      expect(args.join(' ')).not.toMatch(/no-check-certificate|proxy/);
    }
  });

  it('turns one link into exactly one line', () => {
    expect(linkInput('https://a.example/x?y=1')).toBe('https://a.example/x?y=1\n');
    for (const link of ['https://a.example/\n--exec calc', 'https://a.example/ b', '--exec', 'file:///c:/x']) {
      expect(() => linkInput(link)).toThrow();
    }
  });

  it('refuses format names that could change the command', () => {
    for (const part of ['a+b', '-x', 'a/b', 'a[b]', 'a b', '']) {
      expect(() => downloadArguments(toolbox, 'C:\\job', [part])).toThrow();
    }
  });

  it('reads only known progress lines', () => {
    expect(readLine('{"kind":"progress","part":"137","status":"downloading","done":5,"total":"NA","estimate":9.5,"speed":null}')).toEqual({
      kind: 'progress',
      part: '137',
      done: 5,
      total: 9.5,
      speed: null,
    });
    for (const line of ['', '[download] 50%', '[]', 'null', '{"kind":"other"}', '{"kind":"file","path":5}']) {
      expect(readLine(line)).toBeNull();
    }
  });

  it('gives tools a small environment', () => {
    process.env.PULL_SECRET_CHECK = 'secret';
    const environment = toolEnvironment('http://job:pass@127.0.0.1:1', 'C:\\temp');
    delete process.env.PULL_SECRET_CHECK;
    for (const name of ['PULL_SECRET_CHECK', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'NO_PROXY']) {
      expect(environment).not.toHaveProperty(name);
    }
  });

  it('explains errors in plain words', () => {
    expect(explainErrors('ERROR: [x] Private video. Sign in')).toBe('This video is private.');
    expect(explainErrors('ERROR: This video is DRM protected')).toContain('protected');
    expect(explainErrors('ERROR: Unsupported URL: https://a.example/?token=abc')).toBe('Pull found no video at this link.');
    expect(explainErrors('ERROR: something odd https://a.example/?token=abc')).not.toContain('token');
  });
});

describe('thumbnails', () => {
  const png = (width: number, height: number) => {
    const data = Buffer.alloc(40);
    data.writeUInt32BE(0x89504e47, 0);
    data.writeUInt32BE(0x0d0a1a0a, 4);
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
  };

  it('accepts real images of a sensible size', () => {
    expect(readImage(png(320, 180))).toMatch(/^data:image\/png;base64,/);
  });

  it('rejects huge images, pages, SVG and short data', () => {
    for (const data of [png(100_000, 100_000), png(0, 10), Buffer.from('<svg onload="x"/>'), Buffer.from('<html>'), Buffer.alloc(0), Buffer.from([0xff, 0xd8, 0xff])]) {
      expect(readImage(data)).toBeNull();
    }
  });
});

describe('synced folders', () => {
  it('recognises sync services', () => {
    const environment = { OneDrive: 'C:\\Users\\me\\OneDrive - School' };
    expect(syncService('C:\\Users\\me\\OneDrive - School\\Videos', environment)).toBe('OneDrive');
    expect(syncService('D:\\Dropbox\\Videos', {})).toBe('Dropbox');
    expect(syncService('C:\\Users\\me\\Downloads\\Pull', environment)).toBeNull();
  });
});
