import { describe, expect, it } from 'vitest';
import {
  packetAt,
  PACKETS,
  phaseStep,
  tickScale,
  visiblePackets,
  wavePath,
  waves,
} from '../../src/renderer/components/scene';

describe('approved animation', () => {
  it('creates the 26 approved packets', () => {
    expect(PACKETS).toHaveLength(26);
    expect(PACKETS[0]).toEqual({ lane: -2, offset: 0, size: 6, speed: 0.8 });
    expect(PACKETS[1]!.size).toBeCloseTo(8.6);
  });

  it('starts every packet at the cloud', () => {
    expect(packetAt(0, 0)).toEqual({ u: 0, x: 112, y: 112 });
  });

  it('caps the clock at 20 MB/s', () => {
    expect(phaseStep(1, 20)).toBeCloseTo(1.8);
    expect(phaseStep(1, 500)).toBeCloseTo(1.8);
  });

  it('shows more packets at higher speed, and none when finished', () => {
    expect(visiblePackets('active', 0)).toBe(8);
    expect(visiblePackets('active', 5)).toBe(16);
    expect(visiblePackets('active', 100)).toBe(26);
    expect(visiblePackets('paused', 50)).toBe(8);
    expect(visiblePackets('done', 50)).toBe(0);
    expect(visiblePackets('full', 50)).toBe(0);
    expect(visiblePackets('idle', 50)).toBe(0);
  });

  it('sets the liquid level from progress', () => {
    expect(waves(1, 'done', 3)[0]).toBe(wavePath(82, 0, 9.6));
    expect(waves(0, 'active', 3)[0]).toBe(wavePath(184, 0, 9.6));
    expect(waves(0.5, 'active', 0)[0]).toBe(wavePath(133, 3.5, 0));
  });

  it('ends the tick at full size', () => {
    expect(tickScale(0)).toBe(0);
    expect(tickScale(1)).toBeCloseTo(1);
    expect(tickScale(0.7)).toBeGreaterThan(tickScale(0.5));
  });
});
