import { useState } from 'react';
import type { SimulationScenario } from '../domain';
import { equipmentFaultPresets, syntheticTube } from '../engine/equipmentFaults';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';
import { sprint8SevereAsthmaScenario } from '../scenarios/severeAsthma';

type PatientModel = 'asthma' | 'legacy' | keyof typeof thoracicFixtures;

const modelNotes = {
  asthma: {
    description: 'Two lung regions empty at different rates. The slower region retains more gas when the next breath starts before expiration is complete.',
    exploration: 'Change the respiratory rate and watch how much expiratory flow remains at the next breath. Use an expiratory hold to compare total PEEP with set PEEP.',
  },
  legacy: {
    description: 'The earlier Severe Asthma model has the same fast and slow airway compartments and an elastic recoil model that treats lung and chest wall as one system.',
    exploration: 'Compare the legacy and current asthma models with the same ventilator settings. Look at delivered tidal volume and the end-expiratory volume of each region.',
  },
  linear: {
    description: 'One lung compartment and a compliant chest wall respond linearly to changes in volume. Each adds its own share of the pressure needed to inflate the respiratory system.',
    exploration: 'Change tidal volume and use an inspiratory hold. Use the pressure breakdown to see how the elastic pressure changes with volume.',
  },
  stiff: {
    description: 'This model pairs the same linear lung with a chest wall that is five times stiffer. Greater chest wall recoil raises the pressure needed for a given inflation.',
    exploration: 'Compare plateau, pleural and transpulmonary pressures with the linear chest wall model at similar delivered volumes.',
  },
  recruitable: {
    description: 'Three regions start at different levels of recruitment. Each gains or loses aerated tissue at different transpulmonary pressures, which changes its compliance.',
    exploration: 'Adjust PEEP and follow the recruited fraction and regional volume over several breaths. Compare how quickly the regions recruit and derecruit.',
  },
  closure: {
    description: 'The slow asthma compartment starts with its airway closed. It retains gas and can reopen after enough exposure to a higher airway-opening pressure.',
    exploration: 'Watch the airway status and trapped gas in each region. Compare the global expiratory hold reading with what is happening in the isolated compartment.',
  },
} satisfies Record<PatientModel, { description: string; exploration: string }>;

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
  const [fixture, setFixture] = useState<PatientModel>('asthma');
  const activeCircuit = resistance && compliance;
  const base = fixture === 'asthma' ? scenario : fixture === 'legacy' ? sprint8SevereAsthmaScenario : thoracicFixtures[fixture];
  const modelTitle = fixture === 'legacy' ? `${base.title} · legacy model` : base.title;
  const notes = modelNotes[fixture];
  const start = () => {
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
        <div className="mechanics-lab-layout">
          <fieldset className="measurements-panel mechanics-lab-options">
            <legend>Model configuration</legend>
            <label className="ventilator-number">
              <span>Patient model</span>
              <select value={fixture} onChange={(event) => setFixture(event.currentTarget.value as PatientModel)}>
                <option value="asthma">{scenario.title}</option>
                <option value="legacy">{sprint8SevereAsthmaScenario.title} · legacy model</option>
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
          <aside className="measurements-panel mechanics-lab-description" aria-labelledby="patient-model-title" aria-live="polite" aria-atomic="true">
            <h2 id="patient-model-title">{modelTitle}</h2>
            <p>{notes.description}</p>
            <div className="mechanics-lab-exploration">
              <h3>What to explore</h3>
              <p>{notes.exploration}</p>
            </div>
          </aside>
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
        </div>
      </section>
    </main>
  );
}
