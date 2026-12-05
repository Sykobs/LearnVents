import { SettingControl } from './SettingControl';
import { useId, useRef, useState } from 'react';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { spontaneousBounds } from '../engine/spontaneousDrive';
import { pressureControlTimeBounds } from '../engine/volumeControl';
import type { PatientTrigger, PressureSupportSettings, SimulationScenario, SpontaneousBreathingSettings, SpontaneousBreathingState,
  VentilatorSettings, VentilationModeSettings } from '../domain';

export function NumericControl({ label, value, unit, step, min, max, onChange, applyImmediately = false }: {
  label: string; value: number; unit?: string; step: number; min: number; max?: number; onChange: (value: number) => void;
  applyImmediately?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const inputId = useId();
  const errorId = inputId + '-error';
  const valid = (number: number) => Number.isFinite(number) && number >= min && (max === undefined || number <= max);
  return <div className="ventilator-number-field">
    <label className="ventilator-number" htmlFor={inputId}>
      <span>{label}{unit ? <small>{unit}</small> : null}</span>
      <input id={inputId} type="number" min={min} max={max} step={step}
        aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined} value={draft ?? String(value)}
        onChange={(event) => {
          const input = event.currentTarget;
          setDraft(input.value);
          setError(false);
          if (applyImmediately && valid(input.valueAsNumber) && input.valueAsNumber !== value) onChange(input.valueAsNumber);
        }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={(event) => {
          const entered = event.currentTarget.valueAsNumber;
          setDraft(null);
          setError(!valid(entered));
          if (!applyImmediately && valid(entered) && entered !== value) onChange(entered);
        }} />
    </label>
    {error ? <p className="numeric-error" id={errorId} role="alert">{max === undefined
      ? `Enter ${min} or higher.` : `Enter a value from ${min} to ${max}.`}</p> : null}
  </div>;
}

export function VentilationModeSelect({ scenario, settings, onChange, disabled, label = 'Ventilation mode' }: {
  scenario: SimulationScenario; settings: VentilatorSettings; onChange: (change: Partial<VentilatorSettings>) => void;
  disabled: boolean; label?: string;
}) {
  const pressureMode = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
  const assist = settings.assistControlTrigger;
  const selectedMode = assist ? (pressureMode ? 'PC-AC' : 'VC-AC') : (settings.ventilation?.mode ?? 'VCV');
  return <select aria-label={label} value={selectedMode} disabled={disabled} onChange={(event) => {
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
  </select>;
}

export function VentilatorControllerControls({ settings, onChange }: {
  settings: VentilatorSettings; onChange: (change: Partial<VentilatorSettings>) => void;
}) {
  const pressureMode = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
  const psv = settings.ventilation?.mode === 'PSV' ? settings.ventilation : null;
  const assist = settings.assistControlTrigger;
  const updatePsv = (change: Partial<PressureSupportSettings>) => {
    if (psv) onChange({ ventilation: { ...psv, ...change } });
  };
  const updateMode = (change: Partial<Omit<Extract<VentilationModeSettings, { mode: 'PCV' }>, 'mode'>>) => {
    if (pressureMode) onChange({ ventilation: { ...pressureMode, ...change } });
  };
  return (
    <div className="ventilator-controller-controls">
      {pressureMode ? (
        <>
          <SettingControl label="Inspiratory pressure above PEEP" value={pressureMode.pressureAbovePeepCmH2O}
            unit="cmH₂O" step={0.5} min={0.1} max={44} onChange={(pressureAbovePeepCmH2O) => updateMode({ pressureAbovePeepCmH2O })} />
          <SettingControl label="Inspiratory time" value={pressureMode.inspiratoryTimeSeconds}
            unit="s" step={0.05} {...pressureControlTimeBounds} onChange={(inspiratoryTimeSeconds) => updateMode({ inspiratoryTimeSeconds })} />
          <SettingControl label="P-ramp" value={pressureMode.pressureRiseTimeSeconds}
            unit="s" step={0.05} min={0} max={pressureMode.inspiratoryTimeSeconds} onChange={(pressureRiseTimeSeconds) => updateMode({ pressureRiseTimeSeconds })} />
        </>
      ) : null}
      {assist ? <fieldset className="ventilator-option-group psv-settings">
        <legend>Assist–control trigger</legend>
        <TriggerControls trigger={assist} onChange={(assistControlTrigger) => onChange({ assistControlTrigger })} />
      </fieldset> : null}
      {psv ? <PressureSupportControls mode={psv} settings={settings} onChange={onChange} onMode={updatePsv} /> : null}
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
    <fieldset className="ventilator-option-group psv-settings">
      <legend>Pressure support</legend>
      <SettingControl label="Pressure support" value={mode.pressureSupportCmH2O} unit="cmH₂O" step={0.5} min={0.1} max={50}
        onChange={(pressureSupportCmH2O) => onMode({ pressureSupportCmH2O })} />
      <SettingControl label="Ramp" value={mode.pressureRiseTimeSeconds} unit="s" step={0.05} min={0} max={mode.maximumInspiratorySeconds}
        onChange={(pressureRiseTimeSeconds) => onMode({ pressureRiseTimeSeconds })} />
      <TriggerControls trigger={trigger} onChange={(trigger) => onMode({ trigger })} />
      <SettingControl label="Expiratory trigger (ETS)" value={mode.expiratoryTriggerPercent} unit="%" step={1} min={5} max={90}
        onChange={(expiratoryTriggerPercent) => onMode({ expiratoryTriggerPercent })} />
      <SettingControl label="Inspiratory time max" value={mode.maximumInspiratorySeconds} unit="s" step={0.05} min={Math.max(0.15, mode.pressureRiseTimeSeconds)} max={5}
        onChange={(maximumInspiratorySeconds) => onMode({ maximumInspiratorySeconds })} />
    </fieldset>
    <fieldset className="ventilator-option-group psv-settings">
      <legend>Apnoea backup</legend>
      <label className="ventilator-number"><span>Backup mode</span>
        <select value={backup.mode} onChange={(event) => onMode({ backup: event.currentTarget.value === 'PCV'
          ? defaultPressureControl(settings) : { mode: 'VCV' } })}>
          <option value="VCV">Volume control</option>
          <option value="PCV">Pressure control</option>
        </select>
      </label>
      <SettingControl label="Apnoea delay" value={mode.apneaDelaySeconds} unit="s" step={1} min={2} max={60}
        onChange={(apneaDelaySeconds) => onMode({ apneaDelaySeconds })} />
      <SettingControl label="Backup respiratory rate" value={settings.respiratoryRateBpm} unit="/min" step={1} min={6} max={35}
        onChange={(respiratoryRateBpm) => onChange({ respiratoryRateBpm })} />
      {backup.mode === 'VCV' ? <>
        <SettingControl label="Backup tidal volume" value={Number((settings.tidalVolumeL * 1000).toPrecision(12))} unit="mL" step={10} min={250} max={800}
          onChange={(value) => onChange({ tidalVolumeL: value / 1000 })} />
        <SettingControl label="Backup peak inspiratory flow" value={settings.inspiratoryFlowLps * 60} unit="L/min" step={5} min={20} max={120}
          onChange={(value) => onChange({ inspiratoryFlowLps: value / 60 })} />
      </> : <>
        <SettingControl label="Backup pressure above PEEP" value={backup.pressureAbovePeepCmH2O} unit="cmH₂O" step={0.5} min={0.1} max={50}
          onChange={(pressureAbovePeepCmH2O) => onMode({ backup: { ...backup, pressureAbovePeepCmH2O } })} />
        <SettingControl label="Backup inspiratory time" value={backup.inspiratoryTimeSeconds} unit="s" step={0.05}
          min={pressureControlTimeBounds.min} max={pressureControlTimeBounds.max}
          onChange={(inspiratoryTimeSeconds) => onMode({ backup: { ...backup, inspiratoryTimeSeconds } })} />
        <SettingControl label="Backup P-ramp" value={backup.pressureRiseTimeSeconds} unit="s" step={0.05} min={0} max={backup.inspiratoryTimeSeconds}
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
      <SettingControl key={trigger.kind} label={flow ? 'Flow sensitivity' : 'Trigger sensitivity'} value={flow ? trigger.thresholdLps * 60 : trigger.dropCmH2O}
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
  return <fieldset className="ventilator-option-group psv-settings patient-drive-settings">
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
