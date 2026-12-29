import type { QualityId, QualityView } from '../../shared/api';
import { formatSize } from '../../shared/format';
import { Choices } from './Choices';

const ALL: readonly QualityView[] = [
  { id: '2160p', label: '4K', bytes: null, estimated: false },
  { id: '1080p', label: '1080p', bytes: null, estimated: false },
  { id: '720p', label: '720p', bytes: null, estimated: false },
  { id: 'audio', label: 'Audio only', bytes: null, estimated: false },
];

interface Props {
  qualities: readonly QualityView[] | null;
  quality: QualityId;
  onQualityChange(quality: QualityId): void;
  checking: boolean;
}

function buttonText(selected: QualityView | undefined): string {
  if (!selected?.bytes) return 'Download';
  return `Download, ${selected.estimated ? 'about ' : ''}${formatSize(selected.bytes)}`;
}

export function QualityRow({ qualities, quality, onQualityChange, checking }: Props) {
  const shown = qualities ?? ALL;
  return (
    <div className="quality-row">
      {shown[0]?.id !== 'file' && (
        <Choices<QualityId>
          label="Quality"
          className="chips"
          options={shown.map(({ id, label }) => ({ value: id, label }))}
          value={quality}
          onChange={onQualityChange}
        />
      )}
      <button type="submit" className="primary" aria-disabled={checking}>
        {qualities ? buttonText(shown.find(({ id }) => id === quality)) : checking ? 'Checking' : 'Check link'}
      </button>
    </div>
  );
}
