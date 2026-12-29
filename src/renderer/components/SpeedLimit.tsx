import { useId } from 'react';
import { LIMITS, type SpeedLimitValue } from '../../shared/limits';

interface Props {
  value: SpeedLimitValue;
  onChange(value: SpeedLimitValue): void;
}

export function SpeedLimit({ value, onChange }: Props) {
  const id = useId();
  const label = value === null ? 'No limit' : `${value} MB/s`;
  return (
    <div className="speed-limit">
      <label htmlFor={id}>Speed limit</label>
      <input
        id={id}
        type="range"
        min={0}
        max={LIMITS.length - 1}
        step={1}
        value={LIMITS.indexOf(value)}
        aria-valuetext={label}
        onChange={(event) => onChange(LIMITS[Number(event.target.value)] ?? null)}
      />
      <span className="speed-value">{label}</span>
    </div>
  );
}
