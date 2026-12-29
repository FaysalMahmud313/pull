import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionResult, AppStatus, QualityId, SettingChange, VideoView } from '../shared/api';
import type { DownloadAction, DownloadView } from '../shared/downloads';
import { checkLink } from '../shared/link';
import { SettingsDialog } from './components/SettingsDialog';
import { Shell, type LinkMessage } from './components/Shell';

const ORDER: readonly QualityId[] = ['2160p', '1080p', '720p', 'best', 'audio'];
const ACTIONS: ReadonlySet<DownloadAction> = new Set<DownloadAction>([
  'pause',
  'resume',
  'retry',
  'again',
  'remove',
  'show',
  'open',
  'recycle',
]);
const TROUBLE = { ok: false as const, message: 'Pull did not answer. Close the app, open it and try again.' };

const REQUESTS: Record<DownloadAction, (id: string) => Promise<ActionResult>> = {
  pause: (id) => window.pull.pauseDownload(id),
  resume: (id) => window.pull.resumeDownload(id),
  retry: (id) => window.pull.resumeDownload(id),
  again: (id) => window.pull.downloadAgain(id),
  remove: (id) => window.pull.removeDownload(id),
  show: (id) => window.pull.showInFolder(id),
  open: (id) => window.pull.openFile(id),
  recycle: (id) => window.pull.recycleFile(id),
};

function closest(wanted: QualityId, video: VideoView): QualityId {
  const ids = video.qualities.map(({ id }) => id);
  if (ids.includes(wanted)) return wanted;
  return ids.find((id) => ORDER.indexOf(id) > ORDER.indexOf(wanted)) ?? ids[0]!;
}

export function App() {
  const [downloads, setDownloads] = useState<DownloadView[]>([]);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [link, setLink] = useState('');
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [message, setMessage] = useState<LinkMessage | null>(null);
  const [preferred, setPreferred] = useState<QualityId>('1080p');
  const [video, setVideo] = useState<VideoView | null>(null);
  const [checking, setChecking] = useState(false);
  const attempt = useRef(0);
  const receive = useRef<(link: string) => void>(() => undefined);
  const quality = video ? closest(preferred, video) : preferred;

  useEffect(() => {
    const stops = [
      window.pull.onDownloadsChanged(setDownloads),
      window.pull.onStatusChanged(setStatus),
      window.pull.onLinkCopied(setCopiedLink),
      window.pull.onLinkSent((sent) => receive.current(sent)),
    ];
    void window.pull.listDownloads().then(setDownloads);
    void window.pull.readStatus().then(setStatus);
    return () => stops.forEach((stop) => stop());
  }, []);

  const problem = (text: string, details?: string) =>
    setMessage({ tone: 'error', text, ...(details ? { details } : {}) });

  const reset = () => {
    attempt.current += 1;
    if (checking || video) void window.pull.cancelCheck();
    setChecking(false);
    setVideo(null);
    setMessage(null);
  };

  const check = async (wanted: string) => {
    const trimmed = wanted.trim();
    const quick = checkLink(trimmed);
    if (!quick.ok) return problem(quick.message);
    const current = ++attempt.current;
    setChecking(true);
    setMessage({ tone: 'info', text: 'Checking the link. This can take a few seconds.' });
    const result = await window.pull.submitLink(trimmed).catch(() => ({ status: 'problem' as const, ...TROUBLE, details: '' }));
    if (current !== attempt.current) return;
    setChecking(false);
    if (result.status === 'problem') problem(result.message, result.details);
    if (result.status === 'cancelled') setMessage(null);
    if (result.status === 'ready') {
      setVideo(result.video);
      setMessage(result.video.notes.length > 0 ? { tone: 'info', text: result.video.notes.join(' ') } : null);
    }
  };

  receive.current = (sent) => {
    setShowSettings(false);
    reset();
    setLink(sent);
    void check(sent);
  };

  const start = async (ready: VideoView) => {
    const result = await window.pull.startDownload(ready.id, quality).catch(() => TROUBLE);
    if (!result.ok) return problem(result.message);
    attempt.current += 1;
    setLink('');
    setVideo(null);
    setMessage(null);
  };

  const act = async (id: string, action: DownloadAction) => {
    const result = await REQUESTS[action](id).catch(() => TROUBLE);
    if (!result.ok) problem(result.message);
  };

  const change = (setting: SettingChange) => {
    setStatus((old) => old && { ...old, settings: { ...old.settings, [setting.name]: setting.value } });
    void window.pull.changeSetting(setting).catch(() => problem(TROUBLE.message));
  };

  const readDetails = useCallback((id: string) => window.pull.readDetails(id), []);

  return (
    <>
      <Shell
        downloads={downloads}
        link={link}
        linkMessage={message}
        onLinkChange={(value) => {
          reset();
          setLink(value);
        }}
        onLinkRejected={problem}
        onSubmit={() => {
          if (!checking) void (video ? start(video) : check(link));
        }}
        copiedLink={copiedLink === link ? null : copiedLink}
        onCopiedLink={(use) => {
          setCopiedLink(null);
          if (!use || !copiedLink) return;
          reset();
          setLink(copiedLink);
          void check(copiedLink);
        }}
        checking={checking}
        video={video}
        quality={quality}
        onQualityChange={setPreferred}
        speedLimit={status?.settings.speedLimit ?? null}
        onSpeedLimitChange={(value) => change({ name: 'speedLimit', value })}
        onSettings={() => setShowSettings(true)}
        actions={ACTIONS}
        onAction={(id, action) => void act(id, action)}
        onPauseAll={() => void window.pull.pauseAll()}
        onResumeAll={() => void window.pull.resumeAll()}
        readDetails={readDetails}
        onCopyDetails={(id) => void window.pull.copyDetails(id)}
      />
      {showSettings && status && (
        <SettingsDialog
          status={status}
          onClose={() => setShowSettings(false)}
          onChange={change}
          onChooseFolder={() => window.pull.chooseFolder().catch(() => TROUBLE)}
          onClearHistory={() => window.pull.clearHistory()}
          onUpdateVideoTool={() => void window.pull.updateVideoTool()}
          onRestoreVideoTool={() => void window.pull.restoreVideoTool()}
          onCopyExtensionFolder={() => window.pull.copyExtensionFolder()}
          onShowLicences={() => void window.pull.showLicences()}
        />
      )}
    </>
  );
}
