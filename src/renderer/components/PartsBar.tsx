interface Props {
  name: string;
  parts: readonly number[];
  look: 'active' | 'paused' | 'done';
  percent: number | null;
}

export function PartsBar({ name, parts, look, percent }: Props) {
  return (
    <div
      className="parts"
      data-look={look}
      role="progressbar"
      aria-label={`Progress of ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === null ? {} : { 'aria-valuenow': percent })}
    >
      {parts.map((part, index) => (
        <span key={index}>
          <i style={{ width: `${Math.min(1, Math.max(0, part)) * 100}%` }} />
        </span>
      ))}
    </div>
  );
}
