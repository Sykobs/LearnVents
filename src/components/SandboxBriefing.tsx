import { useEffect, useRef, useState } from 'react';
import type { SimulationScenario } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import type { SandboxModel } from '../scenarios/sandboxes';
import { BriefingPatientProfile } from './ScenarioDialogs';

export function SandboxBriefing({ model, onStart, onBack }: {
  model: SandboxModel;
  onStart: (configuration: SimulationScenario) => void;
  onBack: () => void;
}) {
  const [resistance, setResistance] = useState(true);
  const [compliance, setCompliance] = useState(true);
  const [compensation, setCompensation] = useState(false);
  const [tissue, setTissue] = useState(true);
  const [tube, setTube] = useState(false);
  const [faults, setFaults] = useState<(keyof typeof equipmentFaultPresets)[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const [presetIndex, setPresetIndex] = useState(0);
  const preset = model.presets?.[presetIndex];
  const base = preset?.scenario ?? model.scenario;
  const bloodGas = Boolean(base.bloodGas);
  const requiresActiveCircuit = bloodGas || Boolean(base.spontaneousBreathing);
  const circuitResistance = requiresActiveCircuit || resistance;
  const activeCircuit = circuitResistance && (requiresActiveCircuit || compliance);
  const start = () => {
    onStart({
      ...base,
      expiratoryCircuitResistanceCmH2OPerLps: circuitResistance ? base.expiratoryCircuitResistanceCmH2OPerLps : 0,
      circuitComplianceLPerCmH2O: activeCircuit ? base.circuitComplianceLPerCmH2O : 0,
      ventilatorEquipment: activeCircuit ? base.ventilatorEquipment : undefined,
      endotrachealTube: tube || (!bloodGas && activeCircuit && faults.some((fault) => fault === 'secretions' || fault === 'kink'))
        ? syntheticTube : undefined,
      equipmentFaults: activeCircuit && !bloodGas ? {
        ...base.equipmentFaults,
        initial: Object.assign({}, base.equipmentFaults?.initial, ...faults.map((fault) => equipmentFaultPresets[fault])),
      } : undefined,
      complianceCompensationMaxFlowLps: activeCircuit && compensation ? 2 : 0,
      compartments: base.compartments?.map((region) => ({
        ...region, viscoelasticity: region.viscoelasticity ? { ...region.viscoelasticity, enabled: tissue } : undefined,
      })),
    });
  };
  return (
    <dialog ref={dialog} className="dialog-card briefing-dialog sandbox-briefing" aria-labelledby="sandbox-briefing-title"
      onCancel={(event) => { event.preventDefault(); onBack(); }}>
      <div className="dialog-body">
        <span className="section-kicker">SANDBOX BRIEFING</span>
        <h2 id="sandbox-briefing-title" tabIndex={-1} autoFocus>{base.title}</h2>
        <p className="dialog-lead">{model.description}</p>
        <BriefingPatientProfile scenario={base} />
        <div className="briefing-section scenario-objective">
          <h3>Learning objectives</h3>
          <p>{model.exploration}</p>
          {model.presets ? <>
            <label className="ventilator-number"><span>Training preset</span>
              <select value={presetIndex} onChange={(event) => setPresetIndex(Number(event.currentTarget.value))}>
                {model.presets.map(({ label }, index) => <option key={label} value={index}>{label}</option>)}
              </select>
            </label>
            <p>{preset?.exploration}</p>
          </> : null}
        </div>
        <div className="sandbox-config-grid">
          <fieldset className="measurements-panel sandbox-options">
            <legend>Model configuration</legend>
            <label className="regional-toggle">
              <input type="checkbox" checked={circuitResistance} disabled={requiresActiveCircuit} onChange={(event) => setResistance(event.currentTarget.checked)} />
              Expiratory circuit resistance
            </label>
            <label className="regional-toggle">
              <input type="checkbox" checked={activeCircuit} disabled={requiresActiveCircuit || !resistance}
                onChange={(event) => setCompliance(event.currentTarget.checked)} />
              Circuit compliance
            </label>
            <label className="regional-toggle">
              <input type="checkbox" checked={activeCircuit && compensation} disabled={!activeCircuit}
                onChange={(event) => setCompensation(event.currentTarget.checked)} />
              Compliance compensation
            </label>
            <label className="regional-toggle">
              <input type="checkbox" checked={tissue} onChange={(event) => setTissue(event.currentTarget.checked)} />
              Regional tissue viscoelasticity
            </label>
            <label className="regional-toggle">
              <input type="checkbox" checked={tube} onChange={(event) => setTube(event.currentTarget.checked)} />
              Add common ETT resistance
            </label>
            <p className="regional-note">Circuit compliance requires expiratory resistance. Compensation requires circuit compliance.</p>
          </fieldset>
          <fieldset className="measurements-panel sandbox-options" disabled={!activeCircuit || bloodGas}>
            <legend>Equipment fault presets</legend>
            {bloodGas ? <p className="regional-note">This model uses a compliant, fault-free circuit.</p> : null}
            {(Object.keys(equipmentFaultPresets) as (keyof typeof equipmentFaultPresets)[]).map((fault) => (
              <label className="regional-toggle" key={fault}>
                <input type="checkbox" checked={!bloodGas && faults.includes(fault)} onChange={(event) => {
                  setFaults(event.currentTarget.checked ? [...faults, fault] : faults.filter((item) => item !== fault));
                }} />
                {fault[0].toUpperCase() + fault.slice(1)}
              </label>
            ))}
          </fieldset>
        </div>
      </div>
      <div className="dialog-footer briefing-actions">
        <button type="button" className="button button-start" onClick={start}>Open sandbox simulation</button>
        <button type="button" className="button button-secondary" onClick={onBack}>Back to scenarios</button>
      </div>
    </dialog>
  );
}
