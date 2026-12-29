import {
  IconFile,
  IconFileText,
  IconFileZip,
  IconFolder,
  IconMusic,
  IconPlayerPause,
  IconPlayerPlay,
  IconRefresh,
  IconTrash,
  IconVideo,
  IconX,
} from '@tabler/icons-react';
import type { DownloadAction, DownloadView, FileKind } from '../../shared/downloads';
import { statusLine } from '../../shared/format';
import { PartsBar } from './PartsBar';

interface Props {
  downloads: readonly DownloadView[];
  emptyText: string;
  selectedId: string | null;
  actions: ReadonlySet<DownloadAction>;
  onSelect(id: string): void;
  onAction(id: string, action: DownloadAction): void;
}

const FILE_ICONS: Record<FileKind, typeof IconFile> = {
  video: IconVideo,
  audio: IconMusic,
  document: IconFileText,
  archive: IconFileZip,
  other: IconFile,
};

function rowButton({ state }: DownloadView): { action: DownloadAction; label: string; Icon: typeof IconFile } | null {
  if (state === 'paused') return { action: 'resume', label: 'Resume', Icon: IconPlayerPlay };
  if (state === 'done') return { action: 'show', label: 'Show in folder', Icon: IconFolder };
  if (state === 'failed') return { action: 'retry', label: 'Try again', Icon: IconRefresh };
  if (state === 'downloading' || state === 'queued' || state === 'probing' || state === 'reconnecting') {
    return { action: 'pause', label: 'Pause', Icon: IconPlayerPause };
  }
  return null;
}

function Row({ download, selected, actions, onSelect, onAction }: {
  download: DownloadView;
  selected: boolean;
  actions: ReadonlySet<DownloadAction>;
  onSelect(id: string): void;
  onAction(id: string, action: DownloadAction): void;
}) {
  const { id, name, state, totalBytes, doneBytes } = download;
  const FileIcon = FILE_ICONS[download.kind];
  const button = rowButton(download);
  const canRecycle = state === 'done' && actions.has('recycle');
  const grey = state === 'paused' || state === 'reconnecting' || state === 'failed';
  const percent = totalBytes ? Math.min(100, Math.floor((doneBytes / totalBytes) * 100)) : null;
  return (
    <li className="row" data-selected={selected || undefined}>
      <FileIcon className="file-icon" size={22} stroke={1.5} aria-hidden="true" />
      <div className="row-text">
        <button type="button" className="row-name" title={name} aria-pressed={selected} onClick={() => onSelect(id)}>
          {name}
        </button>
        <p className={state === 'failed' || download.warning ? 'error' : undefined}>
          {statusLine(download)}
          {download.warning && ', be careful with this file'}
        </p>
      </div>
      <div className="row-buttons">
        {button && actions.has(button.action) && (
          <button
            type="button"
            className="icon-button"
            aria-label={`${button.label} ${name}`}
            title={button.label}
            onClick={() => onAction(id, button.action)}
          >
            <button.Icon size={18} stroke={1.5} aria-hidden="true" />
          </button>
        )}
        {canRecycle && (
          <button
            type="button"
            className="icon-button"
            aria-label={`Move ${name} to the Recycle Bin`}
            title="Move file to the Recycle Bin"
            onClick={() => onAction(id, 'recycle')}
          >
            <IconTrash size={18} stroke={1.5} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={`Remove ${name} from the list`}
          title="Remove from the list"
          onClick={() => onAction(id, 'remove')}
        >
          <IconX size={18} stroke={1.5} aria-hidden="true" />
        </button>
      </div>
      <PartsBar
        name={name}
        parts={download.parts}
        look={state === 'done' ? 'done' : grey ? 'paused' : 'active'}
        percent={percent}
      />
    </li>
  );
}

export function DownloadList({ downloads, emptyText, selectedId, actions, onSelect, onAction }: Props) {
  if (downloads.length === 0) return <p className="list empty">{emptyText}</p>;
  return (
    <ul className="list" aria-label="Downloads">
      {downloads.map((download) => (
        <Row
          key={download.id}
          download={download}
          selected={download.id === selectedId}
          actions={actions}
          onSelect={onSelect}
          onAction={onAction}
        />
      ))}
    </ul>
  );
}
