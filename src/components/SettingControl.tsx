import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

interface NumberProps {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

const bounded = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Number(value.toPrecision(12))));

export function useVerticalDrag() {
  const drag = useRef<AbortController | null>(null);
  useEffect(() => () => drag.current?.abort(), []);
  return (event: PointerEvent<HTMLElement>, rail: HTMLElement, inset: number, move: (fraction: number) => void) => {
    const view = rail.ownerDocument.defaultView;
    if (event.button !== 0 || !view) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    drag.current?.abort();
    const controller = new AbortController();
    drag.current = controller;
    const { signal } = controller;
    const pointer = event.pointerId;
    const { bottom, height } = rail.getBoundingClientRect();
    const stop = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointer) controller.abort();
    };
    view.addEventListener('pointermove', (next) => {
      if (next.pointerId === pointer) move((bottom - inset - next.clientY) / Math.max(1, height - 2 * inset));
    }, { signal });
    view.addEventListener('pointerup', stop, { signal });
    view.addEventListener('pointercancel', stop, { signal });
    view.addEventListener('blur', () => controller.abort(), { signal });
  };
}

export function NumericStepper({ label, inputLabel = label, value, unit, min, max, step, onChange }: NumberProps & { inputLabel?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalidAt, setInvalidAt] = useState<number | null>(null);
  const errorId = useId();
  const invalid = invalidAt === value;
  const nudge = (direction: number, from = value) => {
    setInvalidAt(null);
    onChange(bounded(from + direction * step, min, max));
  };
  return <>
    <div className="numeric-stepper">
      <input type="number" inputMode="decimal" step="any" min={min} max={max} value={draft ?? value}
        aria-label={inputLabel} aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => { setDraft(event.currentTarget.value); setInvalidAt(null); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            const entered = event.currentTarget.valueAsNumber;
            setDraft(null);
            nudge(event.key === 'ArrowUp' ? 1 : -1, Number.isFinite(entered) ? entered : value);
          }
        }}
        onBlur={(event) => {
          if (draft === null) return;
          const entered = event.currentTarget.valueAsNumber;
          setDraft(null);
          const valid = Number.isFinite(entered) && entered >= min && entered <= max;
          setInvalidAt(valid ? null : value);
          if (valid && entered !== value) onChange(entered);
        }} />
      <div className="numeric-stepper-arrows">
        <button type="button" aria-label={'Increase ' + label} disabled={value >= max} onClick={() => nudge(1)}>▴</button>
        <button type="button" aria-label={'Decrease ' + label} disabled={value <= min} onClick={() => nudge(-1)}>▾</button>
      </div>
    </div>
    {invalid ? <p className="numeric-error" id={errorId} role="alert">Enter {min}–{max} {unit}.</p> : null}
  </>;
}

export function SettingControl({ label, value, unit, min, max, step, accent = 'teal', onChange }: NumberProps & {
  accent?: 'teal' | 'blue' | 'amber';
}) {
  const beginDrag = useVerticalDrag();
  // Keep an existing decimally set or scenario-supplied value representable on the rail.
  const rangeMin = Math.min(min, value);
  const rangeMax = Math.max(max, value);
  const progress = 100 * (value - rangeMin) / (rangeMax - rangeMin || 1);
  const apply = (next: number) => {
    const newValue = bounded(next, rangeMin, rangeMax);
    if (newValue !== value) onChange(newValue);
  };
  const onSliderKey = (event: KeyboardEvent<HTMLInputElement>) => {
    let next: number;
    switch (event.key) {
      case 'ArrowUp': case 'ArrowRight': next = value + step; break;
      case 'ArrowDown': case 'ArrowLeft': next = value - step; break;
      case 'PageUp': next = value + 10 * step; break;
      case 'PageDown': next = value - 10 * step; break;
      case 'Home': next = rangeMin; break;
      case 'End': next = rangeMax; break;
      default: return;
    }
    event.preventDefault();
    apply(next);
  };
  return <div data-setting={label} className={`setting-control accent-${accent}`}>
    <span className="setting-topline">{label} <small>{unit}</small></span>
    <input className="setting-slider" aria-label={label + ' slider'} aria-orientation="vertical"
      aria-valuetext={value + ' ' + unit} type="range" min={rangeMin} max={rangeMax} step="any" value={value}
      disabled={rangeMin === rangeMax} style={{ '--range-progress': progress + '%' } as CSSProperties}
      onPointerDown={(event) => {
        let last = value;
        beginDrag(event, event.currentTarget, 8, (fraction) => {
          const next = rangeMin + fraction * (rangeMax - rangeMin);
          const snapped = next <= rangeMin || next >= rangeMax ? next : Math.round(next / step) * step;
          const changed = bounded(snapped, rangeMin, rangeMax);
          if (changed === last) return;
          last = changed;
          onChange(changed);
        });
      }}
      onKeyDown={onSliderKey} onChange={(event) => {
        const next = event.currentTarget.valueAsNumber;
        apply(next === rangeMin || next === rangeMax ? next : Math.round(next / step) * step);
      }} />
    <div className="setting-entry">
      <NumericStepper {...{ label, value, unit, min: rangeMin, max: rangeMax, step }} onChange={apply} />
    </div>
  </div>;
}
