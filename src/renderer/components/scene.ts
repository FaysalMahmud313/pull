export type SceneState = 'active' | 'paused' | 'done' | 'idle' | 'full';

export const PACKETS = Array.from({ length: 26 }, (_, k) => ({
  lane: (k % 5) - 2,
  offset: (k * 0.618) % 1,
  size: 6 + ((k * 7) % 5) * 1.3,
  speed: 0.8 + ((k * 3) % 7) * 0.07,
}));

export const UNKNOWN_LEVEL = 0.14;
export const TICK_MS = 350;

export const phaseStep = (dt: number, rate: number): number => dt * (0.4 + Math.min(rate, 20) * 0.07);

export function wavePath(y: number, amp: number, shift: number): string {
  let d = 'M240 190';
  for (let x = 240; x <= 398; x += 4) d += `L${x} ${(y + Math.sin(x / 17 + shift) * amp).toFixed(1)}`;
  return `${d}L398 190Z`;
}

export function waves(progress: number, state: SceneState, phase: number): [string, string] {
  const level = 184 - progress * 102;
  const amp = state === 'done' || state === 'full' || progress === 0 ? 0 : 3.5;
  return [
    wavePath(level, amp, phase * 3.2),
    wavePath(level - (amp ? 5 : 0), amp, -phase * 2.4 + 2),
  ];
}

export const visiblePackets = (state: SceneState, rate: number): number =>
  state === 'active' ? 8 + Math.min(18, rate * 1.6) : state === 'paused' ? 8 : 0;

export function packetAt(k: number, phase: number): { x: number; y: number; u: number } {
  const { speed, offset, lane } = PACKETS[k]!;
  const u = (phase * 0.42 * speed + offset) % 1;
  const v = 1 - u;
  return {
    u,
    x: v * v * v * 112 + 3 * v * v * u * 172 + 3 * v * u * u * (312 + lane * 5) + u * u * u * (322 + lane * 15),
    y: v * v * v * 112 + 3 * v * v * u * (48 + lane * 13) + 3 * v * u * u * (-2 + lane * 7) + u * u * u * 108,
  };
}

export const tickScale = (t: number): number => t * (1 + 0.5 * Math.sin(t * Math.PI));
