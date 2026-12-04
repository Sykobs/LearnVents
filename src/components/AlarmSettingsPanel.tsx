import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { SimulationScenario, VentilatorSettings } from '../domain';
import { alarmPairs, alarmThreshold, highAirwayPressureLimit, supportedAlarmPairs } from '../engine/alarmLimits';

type LimitField = {
  name: string;
  handle: 'low' | 'high' | 'single';
  value: number;
  min: number;
  max: number;
  change: (value: number) => void;
};

const displayScaleCeilings = { [alarmPairs.etCo2.label]: 120, [alarmPairs.map.label]: 180, [alarmPairs.vt.label]: 1500 };
const round = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, { min, max }: LimitField) => Math.max(min, Math.min(max, value));

function LimitInput({ field, unit }: { field: LimitField; unit: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const nudge = (delta: number) => {
    setInvalid(false);
    field.change(clamp(round(field.value + delta), field));
  };
  return <div className="alarm-limit-entry">
    <label htmlFor={id}>{field.handle === 'single' ? 'Limit' : field.handle === 'low' ? 'Low limit' : 'High limit'}</label>
    <div className="alarm-limit-number">
      <input id={id} type="number" inputMode="decimal" step="any" min={field.min} max={field.max}
        aria-label={field.name + ' in ' + unit} aria-invalid={invalid || undefined} aria-describedby={invalid ? id + '-error' : undefined}
        value={draft ?? field.value} onChange={(event) => { setDraft(event.currentTarget.value); setInvalid(false); }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => {
          const value = round(event.currentTarget.valueAsNumber);
          setDraft(null);
          const valid = Number.isFinite(value) && value >= field.min && value <= field.max;
          setInvalid(!valid);
          if (valid && value !== field.value) field.change(value);
        }} />
      <div className="alarm-limit-arrows">
        <button type="button" aria-label={'Increase ' + field.name} disabled={field.value >= field.max} onClick={() => nudge(1)}>▴</button>
        <button type="button" aria-label={'Decrease ' + field.name} disabled={field.value <= field.min} onClick={() => nudge(-1)}>▾</button>
      </div>
    </div>
    {invalid ? <p className="numeric-error" id={id + '-error'} role="alert">Enter a value from {field.min} to {field.max}.</p> : null}
  </div>;
}

function AlarmScale({ title, unit, minimum = 0, maximum, fields }: {
  title: string; unit: string; minimum?: number; maximum: number; fields: readonly LimitField[];
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<AbortController | null>(null);
  useEffect(() => () => drag.current?.abort(), []);
  const position = (value: number) => 100 * (value - minimum) / Math.max(0.1, maximum - minimum);
  const railStyle = {
    '--alarm-band-start': position(fields.length === 2 ? fields[1].value : minimum) + '%',
    '--alarm-band-end': position(fields[0].value) + '%',
  } as CSSProperties;
  const beginDrag = (event: PointerEvent<HTMLButtonElement>, field: LimitField) => {
    const window = event.currentTarget.ownerDocument.defaultView;
    if (event.button !== 0 || !track.current || !window) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    drag.current?.abort();
    const controller = new AbortController();
    drag.current = controller;
    const { signal } = controller;
    const pointer = event.pointerId;
    const bounds = track.current.getBoundingClientRect();
    let last = field.value;
    const stop = (next: globalThis.PointerEvent) => {
      if (pointer === next.pointerId) controller.abort();
    };
    window.addEventListener('pointermove', (next) => {
      if (pointer !== next.pointerId) return;
      const fraction = (bounds.bottom - next.clientY) / bounds.height;
      const value = clamp(round(minimum + fraction * (maximum - minimum)), field);
      if (value === last) return;
      last = value;
      field.change(value);
    }, { signal });
    window.addEventListener('pointerup', stop, { signal });
    window.addEventListener('pointercancel', stop, { signal });
    window.addEventListener('blur', () => controller.abort(), { signal });
  };
  return <fieldset className="alarm-scale">
    <legend>{title} <small>{unit}</small></legend>
    <div className="alarm-scale-track" ref={track} style={railStyle}>
      {fields.map((field) =>
        <button key={field.handle} className={'alarm-scale-slider alarm-scale-slider--' + field.handle}
          type="button" role="slider" aria-orientation="vertical"
          style={{ '--alarm-thumb-position': position(field.value) + '%' } as CSSProperties}
          aria-valuemin={field.min} aria-valuemax={field.max} aria-valuenow={field.value}
          aria-label={field.name + ' slider'} aria-valuetext={field.value + ' ' + unit}
          onPointerDown={(event) => beginDrag(event, field)}
          onKeyDown={(event) => {
            let value: number;
            switch (event.key) {
              case 'ArrowUp': case 'ArrowRight': value = field.value + 1; break;
              case 'ArrowDown': case 'ArrowLeft': value = field.value - 1; break;
              case 'PageUp': value = field.value + 10; break;
              case 'PageDown': value = field.value - 10; break;
              case 'Home': value = field.min; break;
              case 'End': value = field.max; break;
              default: return;
            }
            event.preventDefault();
            field.change(clamp(round(value), field));
          }} />)}
    </div>
    <div className="alarm-scale-values">
      {fields.map((field) => <LimitInput key={field.handle} field={field} unit={unit} />)}
    </div>
  </fieldset>;
}

export function AlarmSettingsPanel({ scenario, settings, disabled, error, onChange }: {
  scenario: SimulationScenario; settings: VentilatorSettings; disabled?: boolean; error: string | null;
  onChange: (changes: Partial<VentilatorSettings>) => void;
}) {
  const pressure = highAirwayPressureLimit(scenario, settings);
  const pressureMin = Math.min(pressure, Math.floor(settings.peepCmH2O) + 1);
  return <>
    <fieldset className="alarm-settings-grid" aria-label="Adjust alarm limits" disabled={disabled}>
      {scenario.ventilatorEquipment ? <AlarmScale title="High airway pressure" unit="cmH₂O" minimum={pressureMin} maximum={70}
        fields={[{ name: 'High airway pressure', handle: 'single', value: pressure, min: pressureMin, max: 70,
          change: (value) => onChange({ highPressureAlarmCmH2O: value }) }]} /> : null}
      {supportedAlarmPairs(scenario).map((pair) => {
        const low = round(alarmThreshold(pair.low, scenario, settings) * pair.scale);
        const high = round(alarmThreshold(pair.high, scenario, settings) * pair.scale);
        const maximum = Math.max(high, pair.max ?? displayScaleCeilings[pair.label] ?? 100);
        return <AlarmScale key={pair.label} title={pair.label} unit={pair.unit} maximum={maximum} fields={[
          { name: 'High ' + pair.label, handle: 'high', value: high, min: round(low + 0.1), max: maximum,
            change: (value) => onChange({ [pair.high.key]: value / pair.scale }) },
          { name: 'Low ' + pair.label, handle: 'low', value: low, min: 0, max: round(high - 0.1),
            change: (value) => onChange({ [pair.low.key]: value / pair.scale }) },
        ]} />;
      })}
    </fieldset>
    {error ? <p className="settings-error" role="alert">{error}</p> : null}
  </>;
}
