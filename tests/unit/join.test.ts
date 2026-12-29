import { describe, expect, it } from 'vitest';
import { containerFor, inspectArguments, joinArguments, readCodecs } from '../../src/main/video/join';
import { downloadArguments } from '../../src/main/video/yt-dlp';
import { Toolbox } from '../../src/main/tools/toolbox';

const picture = { file: 'C:\\job\\media.137.mp4', video: 'h264', audio: null };
const sound = { file: 'C:\\job\\media.140.m4a', video: null, audio: 'aac' };

describe('joining', () => {
  it('limits every input to local files of known types', () => {
    const args = joinArguments([picture, sound], 'C:\\job\\media.finished.mp4', false);
    const inputs = args.flatMap((arg, at) => (arg === '-i' ? [at] : []));
    expect(inputs).toHaveLength(2);
    for (const at of inputs) {
      expect(args.slice(at - 4, at - 1)).toEqual(['-protocol_whitelist', 'file', '-format_whitelist']);
      expect(args[at - 1]).not.toMatch(/dash|hls|concat|sdp|rtsp|rtp|sap|imf/);
      expect(args[at + 1]).toMatch(/^file:/);
    }
    expect(args.join(' ')).toContain('-map 0:v:0 -map 1:a:0 -c copy');
  });

  it('reads codecs only from local files of known types', () => {
    const args = inspectArguments('C:\\job\\a.mp4');
    expect(args.slice(args.indexOf('-i') - 4, args.indexOf('-i') - 1)).toEqual(['-protocol_whitelist', 'file', '-format_whitelist']);
    expect(readCodecs('#media_type 0: audio\r\n#codec_id 0: aac\r\n#media_type 1: video\r\n#codec_id 1: h264\r\n')).toEqual({ video: 'h264', audio: 'aac' });
    expect(readCodecs('')).toEqual({ video: null, audio: null });
    expect(readCodecs('#media_type 0: video\n#codec_id 0: x; y')).toEqual({ video: null, audio: null });
  });

  it('makes MP3 and copies it when it already is one', () => {
    expect(joinArguments([sound], 'x.mp3', true).join(' ')).toContain('-map 0:a:0 -c:a libmp3lame -b:a 192k');
    expect(joinArguments([{ ...sound, audio: 'mp3' }], 'x.mp3', true).join(' ')).toContain('-map 0:a:0 -c copy');
    expect(() => joinArguments([picture], 'x.mp3', true)).toThrow('not a video');
    expect(() => joinArguments([sound], 'x.mp4', false)).toThrow('not a video');
  });

  it('chooses a container that fits', () => {
    expect(containerFor([picture, sound])).toBe('mp4');
    expect(containerFor([{ ...picture, video: 'vp9' }, sound])).toBe('mkv');
    expect(containerFor([picture, { ...sound, audio: 'opus' }])).toBe('mkv');
  });

  it('keeps FFmpeg away from the video tool', () => {
    const args = downloadArguments(new Toolbox('C:\\tools'), 'C:\\job', ['137', '140']);
    expect(args).toContain('--ffmpeg-location=C:\\tools\\not-for-the-video-tool');
    expect(args).toContain('--fixup=never');
    expect(args.join(' ')).not.toMatch(/merge-output|extract-audio|postprocessor-args/);
  });
});
