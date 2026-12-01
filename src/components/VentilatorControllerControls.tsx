import { alarmThreshold, highAirwayPressureLimit, supportedAlarmPairs } from '../engine/alarmLimits';
import type { SimulationScenario, VentilatorSettings, VentilationModeSettings } from '../domain';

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

export function VentilatorControllerControls({ scenario, settings, onChange }: {
  settings: VentilatorSettings; onChange: (change: Partial<VentilatorSettings>) => void;
  scenario: SimulationScenario;
}) {
  const pressureMode = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
  const updateMode = (change: Partial<Omit<Extract<VentilationModeSettings, { mode: 'PCV' }>, 'mode'>>) => {
    if (pressureMode) onChange({ ventilation: { ...pressureMode, ...change } });
  };
  return (
    <div className="ventilator-controller-controls">
      {scenario.ventilatorEquipment ? <label className="ventilator-number"><span>Ventilation mode</span>
        <select value={pressureMode ? 'PCV' : 'VCV'} onChange={(event) => {
          const mode = event.currentTarget.value;
          onChange({ ventilation: mode === 'PCV' ? { mode, pressureAbovePeepCmH2O: Math.min(20,
            Math.max(0.1, (settings.inspiratoryPressureCutoffCmH2O ?? 45) - settings.peepCmH2O - 0.5)),
            inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 } : { mode: 'VCV' } });
        }}>
          <option value="VCV">VCV · Volume control</option>
          <option value="PCV">PCV · Pressure control</option>
        </select>
      </label> : null}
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
      <fieldset className="ventilator-alarm-limits">
        <legend>Alarm limits</legend>
        {scenario.ventilatorEquipment ? (
          <NumericControl label="High airway pressure" value={highAirwayPressureLimit(scenario, settings)}
            unit="cmH₂O" step={1} min={settings.peepCmH2O + 1} max={70}
            onChange={(highPressureAlarmCmH2O) => onChange({ highPressureAlarmCmH2O })} />
        ) : null}
        {supportedAlarmPairs(scenario).map((pair) => (
          <div className="ventilator-alarm-pair" key={pair.label}>
            {(['low', 'high'] as const).map((direction) => {
              const limit = pair[direction];
              return <NumericControl key={limit.key} label={(direction === 'high' ? 'High ' : 'Low ') + pair.label}
                value={Math.round(alarmThreshold(limit, scenario, settings) * pair.scale * 10) / 10}
                unit={pair.unit} step={pair.scale === 1 ? 0.1 : 1} min={0} max={pair.max}
                onChange={(value) => onChange({ [limit.key]: value / pair.scale })} />;
            })}
          </div>
        ))}
      </fieldset>
    </div>
  );
}
