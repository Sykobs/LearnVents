import { useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { traceValueAt, type TraceInterpolation, type TracePoint } from './waveformChart';

interface CursorTrace {
  samples: readonly TracePoint[];
  label?: string;
  display?: (value: number) => number;
  interpolation?: TraceInterpolation;
}

interface Props {
  label: string;
  unit: string;
  traces: readonly CursorTrace[];
  start: number;
  end: number;
  min: number;
  max: number;
  decimals?: number;
  className?: string;
  children: ReactNode;
}

type Position = { x: number; y: number };
type Reading = { time: number; value: number; trace?: string };

const identity = (value: number) => value;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function WaveformCursor({ label, unit, traces, start, end, min, max, decimals = 1, className, children }: Props) {
  const [hover, setHover] = useState<Position | null>(null);
  const [keyboardTime, setKeyboardTime] = useState<number | null>(null);
  const [pin, setPin] = useState<Reading | null>(null);
  const available = traces.some(({ samples }) => samples.some(({ value }) => value !== null));
  const duration = end - start;

  function read(time: number, targetValue: number): Reading | null {
    if (!available || time < start || time > end) return null;
    let closest: Reading | null = null;
    for (const trace of traces) {
      const value = traceValueAt(trace.samples, time, trace.display ?? identity, trace.interpolation);
      if (value === null) continue;
      if (closest === null || Math.abs(value - targetValue) < Math.abs(closest.value - targetValue)) {
        closest = { time, value, trace: trace.label };
      }
    }
    return closest;
  }

  function position(event: MouseEvent<HTMLDivElement>): Position {
    const plot = event.currentTarget;
    const rect = plot.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left - plot.clientLeft) / plot.clientWidth, 0, 1),
      y: clamp((event.clientY - rect.top - plot.clientTop) / plot.clientHeight, 0, 1),
    };
  }

  function readAt(position: Position) {
    return read(start + position.x * duration, max - position.y * (max - min));
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      setPin(null);
      setKeyboardTime(null);
      setHover(null);
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (!available || !['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    // Use the plotted data extent, since part of a new rolling window is empty.
    const first = Math.max(start, Math.min(...traces.map(({ samples }) => samples[0]?.timeSeconds ?? Infinity)));
    const last = Math.min(end, Math.max(...traces.map(({ samples }) => samples.at(-1)?.timeSeconds ?? -Infinity)));
    if (first > last) return;
    const current = clamp(keyboardTime ?? pin?.time ?? last, first, last);
    if (event.key === 'Enter' || event.key === ' ') {
      const reading = hover ? readAt(hover) : read(current, (min + max) / 2);
      if (reading) setPin(reading);
      return;
    }
    const step = duration / (event.shiftKey ? 10 : 100);
    setHover(null);
    setKeyboardTime(event.key === 'Home' ? first : event.key === 'End' ? last
      : clamp(current + (event.key === 'ArrowLeft' ? -step : step), first, last));
  }

  const preview = hover ? readAt(hover) : keyboardTime === null ? null : read(keyboardTime, (min + max) / 2);
  const pinInView = pin && pin.time >= start && pin.time <= end && pin.value >= min && pin.value <= max;
  const format = ({ time, value, trace }: Reading) =>
    `${trace ? trace + ' · ' : ''}${time.toFixed(2)} s · ${value.toFixed(decimals)} ${unit}`;
  const guide = (point: Reading, pinned: boolean) => <span aria-hidden="true"
    className={`waveform-guide${pinned ? ' waveform-guide-pinned' : ''}`}
    style={{
      '--guide-x': `${100 * (point.time - start) / duration}%`,
      '--guide-y': `${100 * (max - point.value) / (max - min)}%`,
    } as CSSProperties}>
    <span className="waveform-guide-dot" />
  </span>;

  return <div className={`waveform-cursor${className ? ' ' + className : ''}${available ? ' waveform-cursor-active' : ''}`}
    role="group" tabIndex={available ? 0 : undefined} aria-label={label}
    aria-description="Hover or use the arrow keys to read the trace. Click or press Enter to pin a reading. Escape clears it."
    onPointerMove={(event) => {
      if (available && event.pointerType !== 'touch') setHover(position(event));
    }}
    onPointerLeave={() => setHover(null)}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardTime(null);
    }}
    onKeyDown={handleKey}
    onClick={(event) => {
      const reading = readAt(position(event));
      if (reading) setPin(reading);
    }}>
    {children}
    {preview && guide(preview, false)}
    {pinInView && guide(pin, true)}
    {preview && <span className="waveform-reading waveform-reading-preview" aria-live={hover ? 'off' : 'polite'}>{format(preview)}</span>}
    {pin && <div className="waveform-reading waveform-reading-pin">
      <span role="status">Pinned · {format(pin)}{pinInView ? '' : ' · Outside view'}</span>
      <button type="button" aria-label={`Clear ${label.toLowerCase()} marker`} onClick={(event) => {
        event.stopPropagation();
        event.currentTarget.closest<HTMLElement>('.waveform-cursor')?.focus({ preventScroll: true });
        setPin(null);
      }}><span aria-hidden="true">×</span></button>
    </div>}
  </div>;
}
