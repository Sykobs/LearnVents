import type { CSSProperties } from 'react';

type SliderStyle = CSSProperties & { '--range-progress': string };

interface Props {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  accent?: 'teal' | 'blue' | 'amber';
  onChange: (value: number) => void;
}

export function SettingControl({ label, value, unit, min, max, step, accent = 'teal', onChange }: Props) {
  const percentage = ((value - min) / (max - min)) * 100;
  const rangeStyle = { '--range-progress': `${percentage}%` } as SliderStyle;
  return (
    <label className={`setting-control accent-${accent}`}>
      <span className="setting-topline">{label}</span>
      <span className="setting-value">{value}<small>{unit}</small></span>
      <span className="setting-dial">
        <span className="setting-limit-top">{max}</span>
        <input
          aria-label={label}
          aria-orientation="vertical"
          aria-valuetext={`${value} ${unit}`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={rangeStyle}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
        <span className="setting-limit-bottom">{min}</span>
      </span>
    </label>
  );
}
