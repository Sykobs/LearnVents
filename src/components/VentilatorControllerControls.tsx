import { useRef, useState } from 'react';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { spontaneousBounds } from '../engine/spontaneousDrive';
import { alarmThreshold, highAirwayPressureLimit, supportedAlarmPairs } from '../engine/alarmLimits';
import type { PatientTrigger, PressureSupportSettings, SimulationScenario, SpontaneousBreathingSettings, SpontaneousBreathingState,
  VentilatorSettings, VentilationModeSettings } from '../domain';

function NumericControl({ label, value, unit, step, min, max, onChange, applyImmediately = false }: {
  label: string; value: number; unit?: string; step: number; min: number; max?: number; onChange: (value: number) => void;
  applyImmediately?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="ventilator-number">
    <span>{label}{unit ? <small>{unit}</small> : null}</span>
    <input key={applyImmediately ? 'live' : value} type="number" min={min} max={max} step={step}
      value={applyImmediately ? draft ?? String(value) : undefined} defaultValue={applyImmediately ? undefined : value}
      onChange={applyImmediately ? (event) => {
        const input = event.currentTarget;
        setDraft(input.value);
        const entered = input.valueAsNumber;
        if (Number.isFinite(entered) && entered >= min && (max === undefined || entered <= max) && entered !== value) {
          onChange(entered);
        }
      } : undefined}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => {
        if (applyImmediately) {
          setDraft(null);
          return;
        }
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
  const psv = settings.ventilation?.mode === 'PSV' ? settings.ventilation : null;
  const assist = settings.assistControlTrigger;
  const selectedMode = assist ? (pressureMode ? 'PC-AC' : 'VC-AC') : (settings.ventilation?.mode ?? 'VCV');
  const updatePsv = (change: Partial<PressureSupportSettings>) => {
    if (psv) onChange({ ventilation: { ...psv, ...change } });
  };
  const updateMode = (change: Partial<Omit<Extract<VentilationModeSettings, { mode: 'PCV' }>, 'mode'>>) => {
    if (pressureMode) onChange({ ventilation: { ...pressureMode, ...change } });
  };
  return (
    <div className="ventilator-controller-controls">
      {scenario.ventilatorEquipment ? <label className="ventilator-number"><span>Ventilation mode</span>
        <select value={selectedMode} disabled={Boolean(scenario.dyssynchronyAssessment)} onChange={(event) => {
          const mode = event.currentTarget.value;
          const assistControlTrigger = mode === 'VC-AC' || mode === 'PC-AC'
            ? assist ?? { kind: 'flow' as const, thresholdLps: 2 / 60 } : undefined;
          onChange({ assistControlTrigger, ventilation: mode === 'PSV' ? defaultPressureSupport(settings)
            : mode === 'PCV' || mode === 'PC-AC' ? pressureMode ?? defaultPressureControl(settings) : { mode: 'VCV' } });
        }}>
          <option value="VCV">VCV · Volume control</option>
          <option value="PCV">PCV · Pressure control</option>
          {scenario.spontaneousBreathing ? <>
            <option value="VC-AC">VC-A/C · Volume assist–control</option>
            <option value="PC-AC">PC-A/C · Pressure assist–control</option>
            <option value="PSV">PSV · Pressure support</option>
          </> : null}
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
      {assist ? <fieldset className="ventilator-alarm-limits psv-settings">
        <legend>Assist–control trigger</legend>
        <TriggerControls trigger={assist} onChange={(assistControlTrigger) => onChange({ assistControlTrigger })} />
      </fieldset> : null}
      {psv ? <PressureSupportControls mode={psv} settings={settings} onChange={onChange} onMode={updatePsv} /> : null}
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


function defaultPressureControl(settings: VentilatorSettings): Extract<VentilationModeSettings, { mode: 'PCV' }> {
  return { mode: 'PCV', pressureAbovePeepCmH2O: Math.min(20,
    Math.max(0.1, (settings.inspiratoryPressureCutoffCmH2O ?? 45) - settings.peepCmH2O - 0.5)),
    inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 };
}

function PressureSupportControls({ mode, settings, onChange, onMode }: {
  mode: PressureSupportSettings;
  settings: VentilatorSettings;
  onChange: (change: Partial<VentilatorSettings>) => void;
  onMode: (change: Partial<PressureSupportSettings>) => void;
}) {
  const { trigger, backup } = mode;
  return <>
    <fieldset className="ventilator-alarm-limits psv-settings">
      <legend>Pressure support</legend>
      <NumericControl label="Pressure support above PEEP" value={mode.pressureSupportCmH2O} unit="cmH₂O" step={0.5} min={0.1} max={50}
        onChange={(pressureSupportCmH2O) => onMode({ pressureSupportCmH2O })} />
      <NumericControl label="Pressure rise time" value={mode.pressureRiseTimeSeconds} unit="s" step={0.05} min={0} max={mode.maximumInspiratorySeconds}
        onChange={(pressureRiseTimeSeconds) => onMode({ pressureRiseTimeSeconds })} />
      <TriggerControls trigger={trigger} onChange={(trigger) => onMode({ trigger })} />
      <NumericControl label="Expiratory trigger (ETS)" value={mode.expiratoryTriggerPercent} unit="%" step={1} min={5} max={90}
        onChange={(expiratoryTriggerPercent) => onMode({ expiratoryTriggerPercent })} />
      <NumericControl label="Maximum inspiratory time" value={mode.maximumInspiratorySeconds} unit="s" step={0.05} min={Math.max(0.15, mode.pressureRiseTimeSeconds)} max={5}
        onChange={(maximumInspiratorySeconds) => onMode({ maximumInspiratorySeconds })} />
    </fieldset>
    <fieldset className="ventilator-alarm-limits psv-settings">
      <legend>Apnoea backup</legend>
      <label className="ventilator-number"><span>Backup mode</span>
        <select value={backup.mode} onChange={(event) => onMode({ backup: event.currentTarget.value === 'PCV'
          ? defaultPressureControl(settings) : { mode: 'VCV' } })}>
          <option value="VCV">Volume control</option>
          <option value="PCV">Pressure control</option>
        </select>
      </label>
      <NumericControl label="Apnoea delay" value={mode.apneaDelaySeconds} unit="s" step={1} min={2} max={60}
        onChange={(apneaDelaySeconds) => onMode({ apneaDelaySeconds })} />
      <NumericControl label="Backup respiratory rate" value={settings.respiratoryRateBpm} unit="/min" step={1} min={6} max={35}
        onChange={(respiratoryRateBpm) => onChange({ respiratoryRateBpm })} />
      {backup.mode === 'VCV' ? <>
        <NumericControl label="Backup tidal volume" value={Math.round(settings.tidalVolumeL * 1000)} unit="mL" step={10} min={250} max={800}
          onChange={(value) => onChange({ tidalVolumeL: value / 1000 })} />
        <NumericControl label="Backup peak inspiratory flow" value={settings.inspiratoryFlowLps * 60} unit="L/min" step={5} min={20} max={120}
          onChange={(value) => onChange({ inspiratoryFlowLps: value / 60 })} />
      </> : <>
        <NumericControl label="Backup pressure above PEEP" value={backup.pressureAbovePeepCmH2O} unit="cmH₂O" step={0.5} min={0.1} max={50}
          onChange={(pressureAbovePeepCmH2O) => onMode({ backup: { ...backup, pressureAbovePeepCmH2O } })} />
        <NumericControl label="Backup inspiratory time" value={backup.inspiratoryTimeSeconds} unit="s" step={0.05} min={Math.max(0.15, backup.pressureRiseTimeSeconds)} max={4}
          onChange={(inspiratoryTimeSeconds) => onMode({ backup: { ...backup, inspiratoryTimeSeconds } })} />
        <NumericControl label="Backup pressure rise time" value={backup.pressureRiseTimeSeconds} unit="s" step={0.05} min={0} max={backup.inspiratoryTimeSeconds}
          onChange={(pressureRiseTimeSeconds) => onMode({ backup: { ...backup, pressureRiseTimeSeconds } })} />
      </>}
    </fieldset>
  </>;
}

function TriggerControls({ trigger, onChange }: { trigger: PatientTrigger; onChange: (trigger: PatientTrigger) => void }) {
  const flow = trigger.kind === 'flow';
  return <>
      <label className="ventilator-number"><span>Inspiratory trigger</span>
        <select value={trigger.kind} onChange={(event) => onChange(event.currentTarget.value === 'flow'
          ? { kind: 'flow', thresholdLps: 2 / 60 } : { kind: 'pressure', dropCmH2O: 1 })}>
          <option value="flow">Flow trigger</option>
          <option value="pressure">Pressure trigger</option>
        </select>
      </label>
      <NumericControl key={trigger.kind} label={flow ? 'Flow sensitivity' : 'Pressure drop'} value={flow ? trigger.thresholdLps * 60 : trigger.dropCmH2O}
        unit={flow ? 'L/min' : 'cmH₂O'} step={0.05} min={0.05} max={flow ? 30 : 10}
        onChange={(value) => onChange(flow ? { kind: 'flow', thresholdLps: value / 60 } : { kind: 'pressure', dropCmH2O: value })} />
  </>;
}

export function SpontaneousBreathingControls({ state, onChange }: {
  state: SpontaneousBreathingState; onChange: (change: Partial<SpontaneousBreathingSettings>) => void;
}) {
  const lastOscillation = useRef(state.settings.cardiacAmplitudeCmH2O || 0.6);
  const settings = state.settings;
  const fields = [
    ['inspiratoryEffortCmH2O', 'Peak inspiratory effort', 'cmH₂O', 0.5],
    ['respiratoryRateBpm', 'Patient respiratory rate', '/min', 1],
    ['effortDurationSeconds', 'Effort duration', 's', 0.05],
    ['cardiacAmplitudeCmH2O', 'Pleural oscillation amplitude', 'cmH₂O', 0.05],
    ['heartRateBpm', 'Heart rate', '/min', 1],
  ] as const;
  const oscillating = settings.cardiacAmplitudeCmH2O > 0;
  return <fieldset className="ventilator-alarm-limits psv-settings patient-drive-settings">
    <legend>Simulated patient effort</legend>
    <label className="regional-toggle"><input type="checkbox" checked={oscillating} onChange={(event) => {
      if (!event.currentTarget.checked) lastOscillation.current = settings.cardiacAmplitudeCmH2O;
      onChange({ cardiacAmplitudeCmH2O: event.currentTarget.checked ? lastOscillation.current : 0 });
    }} /> Cardiac oscillation</label>
    {fields.filter(([key]) => key !== 'cardiacAmplitudeCmH2O' || oscillating)
      .filter(([key]) => key !== 'heartRateBpm' || (oscillating && !state.heartRateFromCirculation))
      .map(([key, label, unit, step]) => <NumericControl key={key} label={label} value={settings[key]} unit={unit}
        step={step} min={spontaneousBounds[key][0]} max={spontaneousBounds[key][1]} applyImmediately
        onChange={(value) => onChange({ [key]: value })} />)}
    {state.heartRateFromCirculation && oscillating ? <p className="regional-note">Heart rate follows the circulation model.</p> : null}
  </fieldset>;
}
