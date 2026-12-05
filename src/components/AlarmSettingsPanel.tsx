import { useRef, type CSSProperties, type PointerEvent } from 'react';
import type { SimulationScenario, VentilatorSettings } from '../domain';
import { alarmPairs, alarmThreshold, highAirwayPressureLimit, supportedAlarmPairs } from '../engine/alarmLimits';

import { NumericStepper, useVerticalDrag } from './SettingControl';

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
  return <div className="alarm-limit-entry">
    <span>{field.handle === 'single' ? 'Limit' : field.handle === 'low' ? 'Low limit' : 'High limit'}</span>
    <NumericStepper label={field.name} inputLabel={field.name + ' in ' + unit} unit={unit}
      value={field.value} min={field.min} max={field.max} step={1} onChange={(value) => field.change(round(value))} />
  </div>;
}

function AlarmScale({ title, unit, minimum = 0, maximum, fields }: {
  title: string; unit: string; minimum?: number; maximum: number; fields: readonly LimitField[];
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useVerticalDrag();
  const position = (value: number) => 100 * (value - minimum) / Math.max(0.1, maximum - minimum);
  const railStyle = {
    '--alarm-band-start': position(fields.length === 2 ? fields[1].value : minimum) + '%',
    '--alarm-band-end': position(fields[0].value) + '%',
  } as CSSProperties;
  const beginDrag = (event: PointerEvent<HTMLButtonElement>, field: LimitField) => {
    if (!track.current) return;
    let last = field.value;
    drag(event, track.current, 0, (fraction) => {
      const value = clamp(round(minimum + fraction * (maximum - minimum)), field);
      if (value === last) return;
      last = value;
      field.change(value);
    });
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
