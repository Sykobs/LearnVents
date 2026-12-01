import type { VentilatorSettings, VentilationModeSettings } from '../domain';

function NumericControl({ label, value, unit, step, min, max, onChange }: {
  label: string; value: number; unit?: string; step: number; min: number; max?: number; onChange: (value: number) => void;
}) {
  return <label className="ventilator-number">
    <span>{label}{unit ? <small>{unit}</small> : null}</span>
    <input key={value} type="number" min={min} max={max} step={step} defaultValue={value}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => {
        const input = event.currentTarget;
        const entered = input.valueAsNumber;
        input.value = String(value);
        if (Number.isFinite(entered) && entered !== value) onChange(entered);
      }} />
  </label>;
}

export function VentilatorControllerControls({ settings, etCo2AlarmLimit, onChange }: {
  settings: VentilatorSettings; onChange: (change: Partial<VentilatorSettings>) => void;
  etCo2AlarmLimit?: number;
}) {
  const pressureMode = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
  const updateMode = (change: Partial<Omit<Extract<VentilationModeSettings, { mode: 'PCV' }>, 'mode'>>) => {
    if (pressureMode) onChange({ ventilation: { ...pressureMode, ...change } });
  };
  return (
    <div className="ventilator-controller-controls">
      <label className="ventilator-number"><span>Ventilation mode</span>
        <select value={pressureMode ? 'PCV' : 'VCV'} onChange={(event) => {
          const mode = event.currentTarget.value;
          onChange({ ventilation: mode === 'PCV' ? { mode, pressureAbovePeepCmH2O: Math.min(20,
            Math.max(0.1, (settings.inspiratoryPressureCutoffCmH2O ?? 45) - settings.peepCmH2O - 0.5)),
            inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 } : { mode: 'VCV' } });
        }}>
          <option value="VCV">VCV · Volume control</option>
          <option value="PCV">PCV · Pressure control</option>
        </select>
      </label>
      {pressureMode ? (
        <>
          <NumericControl label="Inspiratory pressure above PEEP" value={pressureMode.pressureAbovePeepCmH2O}
            unit="cmH₂O" step={0.5} min={0.1} max={44} onChange={(pressureAbovePeepCmH2O) => updateMode({ pressureAbovePeepCmH2O })} />
          <NumericControl label="Inspiratory time" value={pressureMode.inspiratoryTimeSeconds}
            unit="s" step={0.05} min={0.15} max={4} onChange={(inspiratoryTimeSeconds) => updateMode({ inspiratoryTimeSeconds })} />
          <NumericControl label="Pressure rise time" value={pressureMode.pressureRiseTimeSeconds}
            unit="s" step={0.05} min={0} max={pressureMode.inspiratoryTimeSeconds} onChange={(pressureRiseTimeSeconds) => updateMode({ pressureRiseTimeSeconds })} />
        </>
      ) : null}
      <NumericControl label="Inspiratory cutoff" value={settings.inspiratoryPressureCutoffCmH2O ?? 45}
        unit="cmH₂O" step={1} min={settings.peepCmH2O + 1} max={80}
        onChange={(inspiratoryPressureCutoffCmH2O) => onChange({ inspiratoryPressureCutoffCmH2O })} />
      <fieldset className="ventilator-alarm-limits">
        <legend>Alarm limits</legend>
        <NumericControl label="High airway pressure" value={settings.highPressureAlarmCmH2O ?? 35}
          unit="cmH₂O" step={1} min={settings.peepCmH2O + 1} max={80}
          onChange={(highPressureAlarmCmH2O) => onChange({ highPressureAlarmCmH2O })} />
        {etCo2AlarmLimit !== undefined ? (
          <NumericControl label="High EtCO₂" value={etCo2AlarmLimit} unit="mmHg"
            step={0.1} min={0.1} onChange={(highEtCo2AlarmMmHg) => onChange({ highEtCo2AlarmMmHg })} />
        ) : null}
      </fieldset>
    </div>
  );
}
