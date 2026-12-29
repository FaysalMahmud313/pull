import { useId } from 'react';

interface Props<T extends string> {
  label: string;
  className: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange(value: T): void;
}

export function Choices<T extends string>({ label, className, options, value, onChange }: Props<T>) {
  const name = useId();
  return (
    <fieldset className={`choices ${className}`}>
      <legend className="visually-hidden">{label}</legend>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name={name}
            className="visually-hidden"
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
