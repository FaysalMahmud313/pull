import { IconDownload, IconSettings } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type ClipboardEvent } from 'react';
import type { QualityId, VideoView } from '../../shared/api';
import { APP_NAME } from '../../shared/config';
import { isRunning, isUnfinished, type DownloadAction, type DownloadView } from '../../shared/downloads';
import { formatRate } from '../../shared/format';
import type { SpeedLimitValue } from '../../shared/limits';
import { Announcer } from './Announcer';
import { Choices } from './Choices';
import { DownloadList } from './DownloadList';
import { MainPanel } from './MainPanel';
import { QualityRow } from './QualityRow';
import { SpeedLimit } from './SpeedLimit';
import { VideoCard } from './VideoCard';

export interface LinkMessage {
  tone: 'error' | 'info';
  text: string;
  details?: string;
}

type Filter = 'all' | 'progress' | 'finished';

interface Props {
  downloads: readonly DownloadView[];
  link: string;
  linkMessage: LinkMessage | null;
  onLinkChange(link: string): void;
  onLinkRejected(message: string): void;
  onSubmit(): void;
  copiedLink: string | null;
  onCopiedLink(use: boolean): void;
  checking: boolean;
  video: VideoView | null;
  quality: QualityId;
  onQualityChange(quality: QualityId): void;
  speedLimit: SpeedLimitValue;
  onSpeedLimitChange(value: SpeedLimitValue): void;
  onSettings(): void;
  actions: ReadonlySet<DownloadAction>;
  onAction(id: string, action: DownloadAction): void;
  onPauseAll(): void;
  onResumeAll(): void;
  readDetails(id: string): Promise<string>;
  onCopyDetails(id: string): void;
}

const KEEP_FINISHED_MS = 3500;

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'progress', label: 'In progress' },
  { value: 'finished', label: 'Finished' },
];

const EMPTY: Record<Filter, string> = {
  all: 'Your downloads will appear here.',
  progress: 'Nothing is downloading.',
  finished: 'Nothing has finished yet.',
};

const matches = (filter: Filter, { state }: DownloadView): boolean =>
  filter === 'all' || (filter === 'finished' ? state === 'done' : isUnfinished(state));

function useShown(
  downloads: readonly DownloadView[],
  selectedId: string | null,
  select: (id: string | null) => void,
): DownloadView | null {
  const [held, setHeld] = useState<string | null>(null);
  const last = useRef<{ id: string; state: string } | null>(null);
  const kept = downloads.find(({ id }) => id === (selectedId ?? held));
  const active = downloads.filter(({ state }) => isRunning(state));
  const shown = kept ?? active.at(-1) ?? downloads[0] ?? null;
  const id = shown?.id ?? null;
  const state = shown?.state ?? null;

  useEffect(() => {
    const before = last.current;
    last.current = id && state ? { id, state } : null;
    if (state === 'done' && before?.id === id && before.state !== 'done') {
      setHeld(id);
      select(null);
    }
  }, [id, state, select]);

  useEffect(() => {
    if (held === null) return;
    const timer = setTimeout(() => setHeld(null), KEEP_FINISHED_MS);
    return () => clearTimeout(timer);
  }, [held]);

  return shown;
}

export function Shell(props: Props) {
  const { downloads, linkMessage, actions, onAction } = props;
  const messageId = useId();
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const shown = useShown(downloads, selectedId, setSelectedId);
  const running = downloads.filter(({ state }) => isRunning(state) && state !== 'processing');
  const paused = downloads.filter(({ state }) => state === 'paused');
  const resumeAll = running.length === 0 && paused.length > 0;
  const speed = downloads.reduce(
    (sum, { state, bytesPerSecond }) => sum + (state === 'downloading' ? bytesPerSecond : 0),
    0,
  );

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').trim();
    if (!/[\r\n]/.test(pasted)) return;
    event.preventDefault();
    props.onLinkRejected('Paste one link at a time.');
  };

  return (
    <div className="shell">
      <header>
        <IconDownload size={22} stroke={1.75} aria-hidden="true" />
        <h1>{APP_NAME}</h1>
        <span className="total-speed">{formatRate(speed)}</span>
        <button type="button" className="icon-button" aria-label="Settings" title="Settings" onClick={props.onSettings}>
          <IconSettings size={20} stroke={1.5} aria-hidden="true" />
        </button>
      </header>

      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit();
        }}
      >
        <input
          type="text"
          inputMode="url"
          className="link-field"
          aria-label="Video or file link"
          aria-invalid={linkMessage?.tone === 'error'}
          aria-describedby={messageId}
          placeholder="Paste a video or file link"
          autoComplete="off"
          autoFocus
          value={props.link}
          onChange={(event) => props.onLinkChange(event.target.value)}
          onPaste={onPaste}
        />
        <p id={messageId} role="alert" className={`link-message ${linkMessage?.tone ?? ''}`}>
          {linkMessage?.text}
        </p>
        {linkMessage?.details && (
          <details className="technical">
            <summary>Show details</summary>
            <pre>{linkMessage.details}</pre>
          </details>
        )}
        {props.copiedLink && (
          <div className="offer" role="group" aria-label="Copied link">
            <p title={props.copiedLink}>You copied {props.copiedLink}</p>
            <button type="button" className="secondary" onClick={() => props.onCopiedLink(true)}>
              Check it
            </button>
            <button type="button" className="quiet" onClick={() => props.onCopiedLink(false)}>
              Ignore
            </button>
          </div>
        )}
        {props.video && <VideoCard video={props.video} />}
        <QualityRow
          qualities={props.video?.qualities ?? null}
          quality={props.quality}
          onQualityChange={props.onQualityChange}
          checking={props.checking}
        />
      </form>

      <main>
        <MainPanel
          download={shown}
          actions={actions}
          onAction={onAction}
          readDetails={props.readDetails}
          onCopyDetails={props.onCopyDetails}
        />
        <div className="filter-row">
          <Choices<Filter> label="Show" className="tabs" options={FILTERS} value={filter} onChange={setFilter} />
          <button
            type="button"
            className="quiet"
            disabled={!actions.has('pause') || (running.length === 0 && paused.length === 0)}
            onClick={resumeAll ? props.onResumeAll : props.onPauseAll}
          >
            {resumeAll ? 'Resume all' : 'Pause all'}
          </button>
        </div>
        <DownloadList
          downloads={downloads.filter((download) => matches(filter, download))}
          emptyText={EMPTY[filter]}
          selectedId={shown?.id ?? null}
          onSelect={setSelectedId}
          actions={actions}
          onAction={onAction}
        />
      </main>

      <footer>
        <SpeedLimit value={props.speedLimit} onChange={props.onSpeedLimitChange} />
      </footer>
      <Announcer downloads={downloads} />
    </div>
  );
}
