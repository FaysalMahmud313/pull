import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { DownloadState } from '../../shared/downloads';
import { formatAmount } from '../../shared/format';
import {
  PACKETS,
  packetAt,
  phaseStep,
  TICK_MS,
  tickScale,
  UNKNOWN_LEVEL,
  visiblePackets,
  waves,
  type SceneState,
} from './scene';

interface Props {
  state: DownloadState | null;
  doneBytes: number;
  totalBytes: number | null;
  bytesPerSecond: number;
}

function sceneFor(state: DownloadState | null): SceneState {
  switch (state) {
    case 'downloading':
      return 'active';
    case 'paused':
    case 'reconnecting':
    case 'failed':
      return 'paused';
    case 'processing':
      return 'full';
    case 'done':
      return 'done';
    default:
      return 'idle';
  }
}

function levelFor(scene: SceneState, doneBytes: number, totalBytes: number | null): number {
  if (scene === 'done' || scene === 'full') return 1;
  if (scene === 'idle') return 0;
  if (totalBytes === null) return UNKNOWN_LEVEL;
  return totalBytes > 0 ? Math.min(1, Math.max(0, doneBytes / totalBytes)) : 0;
}

class Scene {
  private phase = 0;
  private shown: number;
  private rate: number;
  private tick: number;
  private frame = 0;
  private last = 0;
  private still = false;
  private readonly part: (name: string) => SVGElement;
  private readonly squares: SVGElement[];

  constructor(
    svg: SVGSVGElement,
    private state: SceneState,
    private target: number,
    private targetRate: number,
  ) {
    this.part = (name) => svg.querySelector<SVGElement>(`[data-part="${name}"]`)!;
    this.squares = [...svg.querySelectorAll<SVGElement>('[data-part="packets"] rect')];
    this.shown = target;
    this.rate = targetRate;
    this.tick = state === 'done' ? 1 : 0;
  }

  update(state: SceneState, target: number, rate: number): void {
    if (state !== 'done') this.tick = 0;
    this.state = state;
    this.target = target;
    this.targetRate = rate;
    this.refresh();
  }

  setStill(still: boolean): void {
    this.still = still;
    this.refresh();
  }

  refresh = (): void => {
    if (this.still || document.hidden) {
      this.stop();
      this.shown = this.target;
      this.rate = this.targetRate;
      this.tick = this.state === 'done' ? 1 : 0;
      this.draw();
      return;
    }
    this.draw();
    if (this.frame === 0 && this.moving()) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.step);
    }
  };

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private moving(): boolean {
    return this.state === 'active' || this.shown !== this.target || (this.state === 'done' && this.tick < 1);
  }

  private step = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const ease = 1 - Math.exp(-dt * 6);
    this.shown += (this.target - this.shown) * ease;
    if (Math.abs(this.target - this.shown) < 0.0005) this.shown = this.target;
    this.rate += (this.targetRate - this.rate) * ease;
    if (this.state === 'active') this.phase += phaseStep(dt, this.rate);
    if (this.state === 'done') this.tick = Math.min(1, this.tick + (dt * 1000) / TICK_MS);
    this.draw();
    this.frame = this.moving() ? requestAnimationFrame(this.step) : 0;
  };

  private draw(): void {
    const { phase, state } = this;
    const active = state === 'active';
    const [front, behind] = waves(this.shown, state, phase);
    this.part('wave1').setAttribute('d', front);
    this.part('wave2').setAttribute('d', behind);

    const visible = visiblePackets(state, this.rate);
    this.squares.forEach((square, k) => {
      const { x, y, u } = packetAt(k, phase);
      const half = PACKETS[k]!.size / 2;
      square.setAttribute('x', (x - half).toFixed(2));
      square.setAttribute('y', (y - half).toFixed(2));
      square.setAttribute('opacity', k < visible ? Math.min(1, u * 7).toFixed(3) : '0');
    });

    const cloudY = Math.sin(phase * 1.5) * 3;
    const arrowY = active ? Math.sin(phase * 5) * 3 : 0;
    const scale = 1 + (active ? Math.max(0, Math.sin(phase * 5)) * 0.012 : 0);
    const folder = `translate(319 184) scale(${scale.toFixed(4)}) translate(-319 -184)`;
    this.part('cloud').setAttribute('transform', `translate(0 ${cloudY.toFixed(2)})`);
    this.part('arrow').setAttribute('transform', `translate(0 ${arrowY.toFixed(2)})`);
    this.part('back').setAttribute('transform', folder);
    this.part('front').setAttribute('transform', folder);
    this.part('tick').setAttribute('transform', `translate(390 182) scale(${tickScale(this.tick).toFixed(4)})`);
  }
}

export function CloudToFolder({ state, doneBytes, totalBytes, bytesPerSecond }: Props) {
  const clip = useId();
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<Scene | null>(null);
  const look = sceneFor(state);
  const level = levelFor(look, doneBytes, totalBytes);
  const rate = bytesPerSecond / 1_000_000;
  const { amount, total } = formatAmount(doneBytes, totalBytes);
  const showNumbers = look !== 'idle';

  useLayoutEffect(() => {
    scene.current ??= new Scene(svg.current!, look, level, rate);
    scene.current.update(look, level, rate);
  }, [look, level, rate]);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => scene.current?.setStill(motion.matches);
    const onVisibility = () => scene.current?.refresh();
    onMotion();
    motion.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      motion.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVisibility);
      scene.current?.stop();
      scene.current = null;
    };
  }, []);

  return (
    <svg ref={svg} className="scene" data-look={look} viewBox="0 0 420 206" aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <rect x="244" y="86" width="150" height="98" rx="10" />
        </clipPath>
      </defs>
      <path
        data-part="back"
        d="M254 54h44l14 16h72a10 10 0 0 1 10 10v94a10 10 0 0 1-10 10h-130a10 10 0 0 1-10-10v-110a10 10 0 0 1 10-10z"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <g data-part="packets">
        {PACKETS.map((packet, k) => (
          <rect key={k} width={packet.size} height={packet.size} rx="2.5" opacity="0" />
        ))}
      </g>
      <g data-part="front">
        <g clipPath={`url(#${clip})`}>
          <rect data-part="inside" x="244" y="86" width="150" height="98" />
          <path data-part="wave2" opacity=".55" />
          <path data-part="wave1" />
        </g>
        <rect data-part="outline" x="244" y="86" width="150" height="98" rx="10" fill="none" strokeWidth="3" />
        {showNumbers && (
          <>
            <text data-part="amount" x="319" y="137" textAnchor="middle" fontSize="32" fontWeight="500">
              {amount}
            </text>
            <text data-part="total" x="319" y="160" textAnchor="middle" fontSize="15">
              {total}
            </text>
          </>
        )}
      </g>
      <g data-part="cloud">
        <path
          data-part="cloud-shape"
          d="M42 158h70a29 29 0 0 0 5-57.5a40 40 0 0 0-76-9a33.5 33.5 0 0 0 1 66.5z"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path
          data-part="arrow"
          d="M78 110v28m-11-11l11 11l11-11"
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g data-part="tick" transform="translate(390 182) scale(0)">
        <circle r="17" />
        <path
          d="M-7 0l5 5.5l9.5-10.5"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
