import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import type { SpeedLimitValue } from '../../shared/limits';
import type { QualityId } from '../../shared/api';
import type { DownloadAction, DownloadState, DownloadView } from '../../shared/downloads';
import { formatRate, formatSize } from '../../shared/format';
import { Shell } from '../components/Shell';
import '../styles.css';
import './animation.css';

const MB = 1_000_000;
const ACTIONS: ReadonlySet<DownloadAction> = new Set<DownloadAction>(['pause', 'resume', 'retry', 'again', 'remove', 'show']);
const STATES: readonly DownloadState[] = [
  'queued',
  'probing',
  'downloading',
  'paused',
  'reconnecting',
  'processing',
  'done',
  'failed',
];

const fill = (progress: number) => Array.from({ length: 8 }, (_, k) => Math.min(1, Math.max(0, progress * 8 - k)));

const OTHERS: DownloadView[] = [
  {
    id: 'sample-paused',
    name: 'Sample paused archive.zip',
    kind: 'archive',
    state: 'paused',
    doneBytes: 560 * MB,
    totalBytes: 1400 * MB,
    bytesPerSecond: 0,
    parts: [1, 0.6, 0.4, 0.3, 0.5, 0.2, 0.1, 0.1],
  },
  {
    id: 'sample-finished',
    name: 'Sample finished song.mp3',
    kind: 'audio',
    state: 'done',
    doneBytes: 8.4 * MB,
    totalBytes: 8.4 * MB,
    bytesPerSecond: 0,
    parts: fill(1),
  },
];

function Workbench() {
  const [state, setState] = useState<DownloadState>('downloading');
  const [percent, setPercent] = useState(55);
  const [rate, setRate] = useState(8.2);
  const [total, setTotal] = useState(420);
  const [unknown, setUnknown] = useState(false);
  const [theme, setTheme] = useState('light dark');
  const [quality, setQuality] = useState<QualityId>('1080p');
  const [limit, setLimit] = useState<SpeedLimitValue>(null);

  useEffect(() => {
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const full = state === 'done' || state === 'processing';
  const progress = full ? 1 : percent / 100;
  const sample: DownloadView = {
    id: 'sample',
    name: 'Sample video with a fairly long name.mp4',
    kind: 'video',
    state,
    doneBytes: total * MB * progress,
    totalBytes: unknown && !full ? null : total * MB,
    bytesPerSecond: state === 'downloading' ? rate * MB : 0,
    parts: unknown && !full ? fill(0) : fill(progress),
  };

  return (
    <div className="workbench">
      <aside className="controls" aria-label="Sample controls">
        <h2>Animation page</h2>
        <p>Development only. All values here are samples. Nothing is downloading.</p>
        <label>
          State
          <select value={state} onChange={(event) => setState(event.target.value as DownloadState)}>
            {STATES.map((name) => (
              <option key={name} value={name}>
                {name[0]!.toUpperCase() + name.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Progress, {percent}%
          <input type="range" min={0} max={100} value={percent} onChange={(event) => setPercent(+event.target.value)} />
        </label>
        <label>
          Speed, {formatRate(rate * MB)}
          <input type="range" min={0} max={60} step={0.1} value={rate} onChange={(event) => setRate(+event.target.value)} />
        </label>
        <label>
          Total size, {formatSize(total * MB)}
          <input type="range" min={5} max={4000} step={5} value={total} onChange={(event) => setTotal(+event.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={unknown} onChange={(event) => setUnknown(event.target.checked)} />
          Total size unknown
        </label>
        <label>
          Colours
          <select value={theme} onChange={(event) => setTheme(event.target.value)}>
            <option value="light dark">Follow Windows</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </aside>
      <Shell
        downloads={[sample, ...OTHERS]}
        link=""
        linkMessage={null}
        onLinkChange={() => undefined}
        onLinkRejected={() => undefined}
        onSubmit={() => undefined}
        quality={quality}
        onQualityChange={setQuality}
        checking={false}
        video={{
          id: 'sample',
          title: 'Sample video with a fairly long name',
          kind: 'video',
          durationSeconds: 634,
          thumbnail: null,
          notes: [],
          qualities: [
            { id: '2160p', label: '4K', bytes: total * 4 * MB, estimated: true },
            { id: '1080p', label: '1080p', bytes: total * MB, estimated: false },
            { id: '720p', label: '720p', bytes: total * 0.5 * MB, estimated: false },
            { id: 'audio', label: 'Audio only', bytes: total * 0.03 * MB, estimated: true },
          ],
        }}
        actions={ACTIONS}
        speedLimit={limit}
        onSpeedLimitChange={setLimit}
        copiedLink={null}
        onCopiedLink={() => undefined}
        onSettings={() => undefined}
        onPauseAll={() => setState('paused')}
        onResumeAll={() => setState('downloading')}
        readDetails={async () => 'Sample details'}
        onCopyDetails={() => undefined}
        onAction={(id, action) => {
          if (id !== 'sample') return;
          if (action === 'pause') setState('paused');
          if (action === 'resume' || action === 'retry' || action === 'again') setState('downloading');
        }}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Workbench />);
