import { useEffect, useState } from 'react';
import type { DownloadAction, DownloadState, DownloadView } from '../../shared/downloads';
import { statusLine } from '../../shared/format';
import { CloudToFolder } from './CloudToFolder';

interface Props {
  download: DownloadView | null;
  actions: ReadonlySet<DownloadAction>;
  onAction(id: string, action: DownloadAction): void;
  readDetails(id: string): Promise<string>;
  onCopyDetails(id: string): void;
}

type Button = { label: string; action: DownloadAction };

const PAUSE: Button[] = [{ label: 'Pause', action: 'pause' }];
const BUTTONS: Partial<Record<DownloadState, Button[]>> = {
  queued: PAUSE,
  probing: PAUSE,
  downloading: PAUSE,
  reconnecting: PAUSE,
  paused: [{ label: 'Resume', action: 'resume' }],
  failed: [{ label: 'Try again', action: 'retry' }],
};
const AGAIN: Button = { label: 'Download again', action: 'again' };
const OPEN: Button = { label: 'Open', action: 'open' };
const SHOW: Button = { label: 'Show in folder', action: 'show' };

function Details({ id, readDetails, onCopyDetails }: { id: string } & Pick<Props, 'readDetails' | 'onCopyDetails'>) {
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let current = true;
    void readDetails(id).then((details) => {
      if (current) setText(details);
    });
    return () => {
      current = false;
    };
  }, [id, readDetails]);

  return (
    <details className="technical">
      <summary>Show details</summary>
      <pre>{text}</pre>
      <button
        type="button"
        className="quiet"
        onClick={() => {
          onCopyDetails(id);
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </details>
  );
}

export function MainPanel({ download, actions, onAction, readDetails, onCopyDetails }: Props) {
  const wanted =
    download?.state === 'done' ? [AGAIN, download.canOpen ? OPEN : SHOW] : ((download && BUTTONS[download.state]) ?? []);
  return (
    <section className="main-panel" aria-label="Current download">
      <CloudToFolder
        key={`scene ${download?.id ?? 'empty'}`}
        state={download?.state ?? null}
        doneBytes={download?.doneBytes ?? 0}
        totalBytes={download?.totalBytes ?? null}
        bytesPerSecond={download?.bytesPerSecond ?? 0}
      />
      <div className="main-details">
        <div className="main-text">
          <h2 title={download?.name}>{download?.name ?? 'Ready when you are'}</h2>
          <p className={download?.state === 'failed' ? 'error' : undefined}>
            {download ? statusLine(download) : 'Only download content you have permission to save.'}
          </p>
        </div>
        {download && (
          <div className="main-buttons">
            {wanted
              .filter(({ action }) => actions.has(action))
              .map(({ label, action }) => (
                <button key={action} type="button" className="secondary" onClick={() => onAction(download.id, action)}>
                  {label}
                </button>
              ))}
          </div>
        )}
      </div>
      {download?.warning && <p className="warning error">{download.warning}</p>}
      {download?.state === 'failed' && download.hasDetails && (
        <Details key={`details ${download.id}`} id={download.id} readDetails={readDetails} onCopyDetails={onCopyDetails} />
      )}
    </section>
  );
}
