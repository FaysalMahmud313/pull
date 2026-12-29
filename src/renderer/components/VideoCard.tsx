import { IconVideo } from '@tabler/icons-react';
import type { VideoView } from '../../shared/api';
import type { FileKind } from '../../shared/downloads';
import { formatDuration } from '../../shared/format';

const LABELS: Record<FileKind, string> = {
  video: 'Video found',
  audio: 'Music found',
  document: 'Document found',
  archive: 'Archive found',
  other: 'File found',
};

export function VideoCard({ video }: { video: VideoView }) {
  return (
    <div className="video-card" role="group" aria-label={LABELS[video.kind]}>
      {video.thumbnail ? (
        <img src={video.thumbnail} alt="" />
      ) : (
        <span className="no-image">
          <IconVideo size={22} stroke={1.5} aria-hidden="true" />
        </span>
      )}
      <div>
        <h2 title={video.title}>{video.title}</h2>
        {video.durationSeconds !== null && <p>{formatDuration(video.durationSeconds)}</p>}
      </div>
    </div>
  );
}
