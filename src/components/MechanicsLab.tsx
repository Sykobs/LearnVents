import { useState } from 'react';
import type { SimulationScenario } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';
import { sprint8SevereAsthmaScenario } from '../scenarios/severeAsthma';

export function MechanicsLab({ scenario, onStart, onBack }: {
  scenario: SimulationScenario;
  onStart: (configuration: SimulationScenario) => void;
  onBack: () => void;
}) {
  const [resistance, setResistance] = useState(true);
  const [compliance, setCompliance] = useState(true);
  const [compensation, setCompensation] = useState(false);
  const [tissue, setTissue] = useState(true);
  const [tube, setTube] = useState(false);
  const [faults, setFaults] = useState<(keyof typeof equipmentFaultPresets)[]>([]);
  const [fixture, setFixture] = useState('asthma');
  const activeCircuit = resistance && compliance;
  const start = () => {
    const base = fixture === 'legacy' ? sprint8SevereAsthmaScenario : fixture in thoracicFixtures
      ? thoracicFixtures[fixture as keyof typeof thoracicFixtures] : scenario;
    onStart({
      ...base,
      expiratoryCircuitResistanceCmH2OPerLps: resistance ? base.expiratoryCircuitResistanceCmH2OPerLps : 0,
      circuitComplianceLPerCmH2O: resistance && compliance ? base.circuitComplianceLPerCmH2O : 0,
      ventilatorEquipment: resistance && compliance ? base.ventilatorEquipment : undefined,
      endotrachealTube: tube || (activeCircuit && faults.some((fault) => fault === 'secretions' || fault === 'kink'))
        ? syntheticTube : undefined,
      equipmentFaults: activeCircuit ? {
        ...base.equipmentFaults,
        initial: Object.assign({}, base.equipmentFaults?.initial, ...faults.map((fault) => equipmentFaultPresets[fault])),
      } : undefined,
      complianceCompensationMaxFlowLps: resistance && compliance && compensation ? 2 : 0,
      compartments: base.compartments?.map((region) => ({
        ...region, viscoelasticity: region.viscoelasticity ? { ...region.viscoelasticity, enabled: tissue } : undefined,
      })),
    });
  };
  return (
    <main className="selection-shell">
      <section className="selection-content">
        <h1>Mechanics lab</h1>
        <p>Compare how the circuit, chest wall and lung tissue affect ventilation. Scenario outcomes are off.</p>
        <fieldset className="measurements-panel mechanics-lab-options">
          <legend>Model configuration</legend>
          <label className="ventilator-number">
            <span>Patient model</span>
            <select value={fixture} onChange={(event) => setFixture(event.currentTarget.value)}>
              <option value="asthma">Severe Asthma</option>
              <option value="legacy">Severe Asthma · legacy model</option>
              {Object.entries(thoracicFixtures).map(([id, model]) => <option value={id} key={id}>{model.title}</option>)}
            </select>
          </label>
          <label className="regional-toggle">
            <input type="checkbox" checked={resistance} onChange={(event) => setResistance(event.currentTarget.checked)} />
            Expiratory circuit resistance
          </label>
          <label className="regional-toggle">
            <input type="checkbox" checked={resistance && compliance} disabled={!resistance}
              onChange={(event) => setCompliance(event.currentTarget.checked)} />
            Circuit compliance
          </label>
          <label className="regional-toggle">
            <input type="checkbox" checked={resistance && compliance && compensation} disabled={!resistance || !compliance}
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
        <fieldset className="measurements-panel mechanics-lab-options" disabled={!activeCircuit}>
          <legend>Equipment fault presets</legend>
          {(Object.keys(equipmentFaultPresets) as (keyof typeof equipmentFaultPresets)[]).map((fault) => (
            <label className="regional-toggle" key={fault}>
              <input type="checkbox" checked={faults.includes(fault)} onChange={(event) => {
                setFaults(event.currentTarget.checked ? [...faults, fault] : faults.filter((item) => item !== fault));
              }} />
              {fault[0].toUpperCase() + fault.slice(1)}
            </label>
          ))}
        </fieldset>
        <div className="mechanics-lab-actions">
          <button type="button" className="button button-start" onClick={start}>Open simulation</button>
          <button type="button" className="button button-secondary" onClick={onBack}>Back to scenarios</button>
        </div>
      </section>
    </main>
  );
}
