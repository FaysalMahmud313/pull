import { useEffect, useRef, useState } from 'react';
import type { DownloadState, DownloadView } from '../../shared/downloads';
import { statusLine } from '../../shared/format';

export function Announcer({ downloads }: { downloads: readonly DownloadView[] }) {
  const known = useRef(new Map<string, DownloadState>());
  const [message, setMessage] = useState('');

  useEffect(() => {
    const news: string[] = [];
    for (const download of downloads) {
      const before = known.current.get(download.id);
      if (before === undefined || before === download.state) continue;
      if (download.state === 'done') news.push(`${download.name} finished.`);
      if (download.state === 'failed') news.push(`${download.name} stopped. ${statusLine(download)}`);
    }
    known.current = new Map(downloads.map(({ id, state }) => [id, state]));
    if (news.length > 0) setMessage(news.join(' '));
  }, [downloads]);

  return (
    <div className="visually-hidden" role="status">
      {message}
    </div>
  );
}
