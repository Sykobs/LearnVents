import type { ReactNode } from 'react';
import { demonstratorOxygenationAvailable, demonstratorPresets, newDemonstratorRegion,
  type DemonstratorConfiguration, type DemonstratorRegion } from '../scenarios/demonstrator';
import { NumericControl } from './VentilatorControllerControls';

type NumberKeys<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];
type Field<T> = readonly [key: NumberKeys<T>, label: string, unit: string, min: number, max: number, step: number, scale?: number];

function Fields<T extends object>({ value, fields, onChange }: {
  value: T; fields: readonly Field<T>[]; onChange: (value: T) => void;
}) {
  return <div className="demonstrator-fields">
    {fields.map(([key, label, unit, min, max, step, scale = 1]) => <NumericControl key={String(key)}
      label={label} unit={unit} value={Number((Number(value[key]) * scale).toFixed(6))} min={min} max={max} step={step}
      onChange={(number) => onChange({ ...value, [key]: number / scale })} />)}
  </div>;
}

function Toggle({ label, checked, onChange, disabled }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean;
}) {
  return <label className="regional-toggle"><input type="checkbox" checked={checked} disabled={disabled}
    onChange={(event) => onChange(event.currentTarget.checked)} /> {label}</label>;
}

function RegionFields({ region, onChange, onRemove, showShunt }: {
  region: DemonstratorRegion; onChange: (region: DemonstratorRegion) => void; onRemove?: () => void; showShunt: boolean;
}) {
  const { nonlinearCompliance, viscoelasticity, nonlinearExpiration, recruitment, airwayClosure } = region;
  const update = (changes: Partial<DemonstratorRegion>) => onChange({ ...region, ...changes });
  const flowLimited = nonlinearExpiration.flowLimitationEnabled;
  return <details className="demonstrator-region">
    <summary>{region.name || 'Unnamed region'}{airwayClosure.enabled && airwayClosure.fixedClosed ? ' · unavailable' : ''}</summary>
    <label className="ventilator-number"><span>Region name</span><input type="text" maxLength={40}
      value={region.name} onChange={(event) => update({ name: event.currentTarget.value })} /></label>
    <Fields value={region} onChange={onChange} fields={[
      ['complianceLPerCmH2O', 'Lung compliance', 'mL/cmH₂O', 1, 300, 1, 1000],
      ['inspiratoryResistanceCmH2OPerLps', 'Inspiratory resistance', 'cmH₂O/(L/s)', 0.5, 350, 0.5],
      ['expiratoryResistanceCmH2OPerLps', 'Expiratory resistance', 'cmH₂O/(L/s)', 0.5, 500, 0.5],
      ['baselineGasVolumeL', 'Reference gas volume', 'L', 0.1, 8, 0.05],
      ['perfusionWeight', 'Relative perfusion weight', '', 0, 10, 0.05],
      ['referenceLungRecoilCmH2O', 'Reference recoil', 'cmH₂O', -10, 50, 0.5],
      ['pleuralOffsetCmH2O', 'Regional pleural pressure offset', 'cmH₂O', -20, 20, 0.5],
    ]} />
    <Toggle label="Set a starting distending volume" checked={region.initialDistendingVolumeL !== null}
      onChange={(checked) => update({ initialDistendingVolumeL: checked ? 0 : null })} />
    {region.initialDistendingVolumeL !== null ? <NumericControl label="Starting distending volume" value={region.initialDistendingVolumeL}
      unit="L" min={-region.baselineGasVolumeL + 0.01} max={4} step={0.01}
      onChange={(initialDistendingVolumeL) => update({ initialDistendingVolumeL })} /> : null}
    {showShunt ? <fieldset className="demonstrator-subgroup">
      <legend>Regional shunt</legend>
      <Fields value={region.shunt} onChange={(shunt) => update({ shunt })} fields={[
        ['fixedFraction', 'Fixed shunt', '%', 0, 100, 1, 100],
        ['recruitmentSensitiveFraction', 'Recruitment-sensitive shunt', '%', 0, 100, 1, 100],
      ]} />
    </fieldset> : null}
    <details className="demonstrator-advanced">
      <summary>Stiffening and tissue relaxation</summary>
      <Toggle label="Volume-dependent stiffening" checked={nonlinearCompliance.enabled}
        onChange={(enabled) => update({ nonlinearCompliance: { ...nonlinearCompliance, enabled } })} />
      {nonlinearCompliance.enabled ? <Fields value={nonlinearCompliance} onChange={(value) => update({ nonlinearCompliance: value })} fields={[
        ['stiffeningThresholdL', 'Stiffening threshold', 'mL', 0, 3000, 10, 1000],
        ['stiffeningScaleL', 'Stiffening volume scale', 'mL', 10, 3000, 10, 1000],
      ]} /> : null}
      <Toggle label="Viscoelastic tissue" checked={viscoelasticity.enabled}
        onChange={(enabled) => update({ viscoelasticity: { ...viscoelasticity, enabled } })} />
      {viscoelasticity.enabled ? <Fields value={viscoelasticity} onChange={(value) => update({ viscoelasticity: value })} fields={[
        ['stiffnessCmH2OPerL', 'Tissue stiffness', 'cmH₂O/L', 0, 200, 1],
        ['relaxationTimeSeconds', 'Relaxation time constant', 's', 0.05, 20, 0.05],
      ]} /> : null}
    </details>
    <details className="demonstrator-advanced">
      <summary>Expiratory flow limitation</summary>
      <Toggle label="Nonlinear expiratory resistance" checked={region.nonlinearExpirationEnabled}
        onChange={(nonlinearExpirationEnabled) => update({ nonlinearExpirationEnabled })} />
      {region.nonlinearExpirationEnabled ? <>
        <Fields value={nonlinearExpiration} onChange={(value) => update({ nonlinearExpiration: value })} fields={[
          ['quadraticResistanceCmH2OPerLpsSquared', 'Quadratic resistance', 'cmH₂O/(L/s)²', 0, 700, 1],
          ['referenceGasVolumeL', 'Resistance reference volume', 'L', 0.1, 8, 0.05],
          ['resistanceVolumeExponent', 'Resistance volume exponent', '', 0, 5, 0.1],
        ]} />
        <Toggle label="Limit expiratory flow" checked={flowLimited} onChange={(flowLimitationEnabled) =>
          update({ nonlinearExpiration: { ...nonlinearExpiration, flowLimitationEnabled } })} />
        {flowLimited ? <Fields value={nonlinearExpiration} onChange={(value) => update({ nonlinearExpiration: value })} fields={[
          ['referenceMaxFlowLps', 'Maximum flow at reference volume', 'L/min', 0.1, 180, 0.5, 60],
          ['flowLimitVolumeExponent', 'Flow limit volume exponent', '', 0, 5, 0.1],
        ]} /> : null}
      </> : null}
    </details>
    <details className="demonstrator-advanced">
      <summary>Recruitment and airway closure</summary>
      <Toggle label="Recruitment and derecruitment" checked={recruitment.enabled}
        onChange={(enabled) => update({ recruitment: { ...recruitment, enabled } })} />
      {recruitment.enabled ? <Fields value={recruitment} onChange={(value) => update({ recruitment: value })} fields={[
        ['initialFraction', 'Initially aerated', '%', 1, 100, 1, 100],
        ['minimumFraction', 'Minimum aeration', '%', 1, 100, 1, 100],
        ['openingPressureCmH2O', 'Recruitment pressure', 'cmH₂O', -5, 60, 0.5],
        ['closingPressureCmH2O', 'Derecruitment pressure', 'cmH₂O', -10, 50, 0.5],
        ['openingTimeSeconds', 'Recruitment time constant', 's', 0.05, 60, 0.05],
        ['closingTimeSeconds', 'Derecruitment time constant', 's', 0.05, 60, 0.05],
        ['openReferenceGasVolumeL', 'Open reference volume', 'L', 0.1, 8, 0.05],
        ['closedReferenceGasVolumeL', 'Closed reference volume', 'L', 0.01, 8, 0.05],
      ]} /> : null}
      <Toggle label="Airway opening and closure" checked={airwayClosure.enabled}
        onChange={(enabled) => update({ airwayClosure: { ...airwayClosure, enabled } })} />
      {airwayClosure.enabled ? <>
        <Toggle label="Keep region closed" checked={Boolean(airwayClosure.fixedClosed)} onChange={(fixedClosed) =>
          update({ airwayClosure: { ...airwayClosure, fixedClosed } })} />
        {!airwayClosure.fixedClosed ? <>
          <Toggle label="Initially closed" checked={Boolean(airwayClosure.initiallyClosed)} onChange={(initiallyClosed) =>
            update({ airwayClosure: { ...airwayClosure, initiallyClosed } })} />
          <Fields value={airwayClosure} onChange={(value) => update({ airwayClosure: value })} fields={[
            ['openingPressureCmH2O', 'Airway opening pressure', 'cmH₂O', -5, 60, 0.5],
            ['closingPressureCmH2O', 'Airway closing pressure', 'cmH₂O', -10, 50, 0.5],
            ['openingExposureSeconds', 'Time above opening pressure', 's', 0.01, 20, 0.01],
            ['closingExposureSeconds', 'Time below closing pressure', 's', 0.01, 20, 0.01],
          ]} />
        </> : null}
      </> : null}
    </details>
    {onRemove ? <button className="button button-secondary" type="button" onClick={onRemove}>Remove {region.name || 'region'}</button> : null}
  </details>;
}

export function PatientMechanicsPanel({ configuration, onChange, onPreset, onApply, dirty, running, error, notice, effort }: {
  configuration: DemonstratorConfiguration;
  onChange: (changes: Partial<DemonstratorConfiguration>) => void;
  onPreset: (id: typeof demonstratorPresets[number]['id']) => void;
  onApply: () => void;
  dirty: boolean; running: boolean; error: string | null; notice: string; effort: ReactNode;
}) {
  const { patient, thorax, regions, circulation, circulationEnabled, carbonDioxide, oxygenation,
    oxygenationEnabled, circuit, faultsEnabled, faults } = configuration;
  const oxygenationAvailable = demonstratorOxygenationAvailable(configuration);
  const obstructionNeedsTube = faultsEnabled && (faults.secretions > 0 || faults.kink > 0);
  return <section className="demonstrator-panel demonstrator-patient" aria-labelledby="demonstrator-patient-title">
    <div className="section-heading"><h2 id="demonstrator-patient-title">Patient mechanics</h2></div>
    <div className="demonstrator-patient-body">
      <label className="ventilator-number"><span>Load a patient preset</span>
        <select value="" onChange={(event) => {
          const preset = demonstratorPresets.find(({ id }) => id === event.currentTarget.value);
          if (preset) onPreset(preset.id);
        }}>
          <option value="" disabled>Choose a starting model</option>
          {demonstratorPresets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <details className="demonstrator-group">
        <summary>Patient profile and chest wall</summary>
        <Fields value={patient} onChange={(value) => onChange({ patient: value })} fields={[
          ['heightCm', 'Height', 'cm', 110, 235, 0.1],
        ]} />
        <label className="ventilator-number"><span>PBW reference equation</span>
          <select value={patient.pbwReferenceEquation} onChange={(event) => onChange({
            patient: { ...patient, pbwReferenceEquation: event.currentTarget.value === 'female' ? 'female' : 'male' },
          })}><option value="male">Male reference</option><option value="female">Female reference</option></select>
        </label>
        <Fields value={thorax} onChange={(value) => onChange({ thorax: value })} fields={[
          ['chestWallComplianceLPerCmH2O', 'Chest wall compliance', 'mL/cmH₂O', 5, 500, 1, 1000],
          ['referencePleuralPressureCmH2O', 'Reference pleural pressure', 'cmH₂O', -25, 10, 0.5],
          ['referenceTotalDistendingVolumeL', 'Reference chest wall volume', 'L', -2, 4, 0.05],
        ]} />
      </details>
      <details className="demonstrator-group" open>
        <summary>Lung regions <span>{regions.length}</span></summary>
        {regions.some(({ airwayClosure }) => airwayClosure.enabled && airwayClosure.fixedClosed) ? (
          <p className="regional-note">Unavailable regions stay closed as ventilator pressures change.</p>
        ) : null}
        {regions.map((region) => <RegionFields key={region.id} region={region}
          showShunt={oxygenationEnabled && oxygenationAvailable}
          onChange={(changed) => onChange({ regions: regions.map((other) => other.id === region.id ? changed : other) })}
          onRemove={regions.length > 1 ? () => onChange({ regions: regions.filter(({ id }) => id !== region.id) }) : undefined} />)}
        <button type="button" className="button button-secondary"
          onClick={() => onChange({ regions: [...regions, newDemonstratorRegion(regions)] })}>Add lung region</button>
      </details>
      <details className="demonstrator-group">
        <summary>Patient effort <span>Live</span></summary>
        {effort}
      </details>
      <details className="demonstrator-group">
        <summary>Gas exchange and circulation</summary>
        <Fields value={carbonDioxide} onChange={(value) => onChange({ carbonDioxide: value })} fields={[
          ['deadSpaceL', 'Airway dead space', 'mL', 10, 500, 5, 1000],
          ['co2ProductionMlPerMin', 'CO₂ production', 'mL/min', 30, 600, 5],
          ['initialAlveolarCo2MmHg', 'Starting CO₂', 'mmHg', 10, 120, 1],
          ['co2DistributionVolumeL', 'CO₂ distribution volume', 'L', 1, 50, 0.5],
          ['exchangeConductanceLpm', 'Regional CO₂ exchange conductance', 'L/min', 1, 200, 1],
        ]} />
        <Toggle label="Circulation model" checked={circulationEnabled} onChange={(enabled) => onChange({ circulationEnabled: enabled })} />
        {circulationEnabled ? <Fields value={circulation} onChange={(value) => onChange({ circulation: value })} fields={[
          ['heartRateBpm', 'Heart rate', '/min', 35, 180, 1],
          ['restingCardiacOutputLpm', 'Baseline cardiac output', 'L/min', 1, 12, 0.1],
          ['pulmonaryResistanceMmHgPerLpm', 'Baseline pulmonary vascular resistance', 'mmHg/(L/min)', 0.2, 10, 0.1],
          ['initialVenousVolumeDeficitL', 'Starting venous volume deficit', 'mL', 0, 1800, 50, 1000],
        ]} /> : null}
        <Toggle label="Oxygenation and arterial blood gases" checked={oxygenationEnabled && oxygenationAvailable}
          disabled={!oxygenationAvailable} onChange={(enabled) => onChange({ oxygenationEnabled: enabled })} />
        {!oxygenationAvailable ? <p className="regional-note">Oxygenation and ABGs require circulation and the fault-free circuit.</p> : null}
        {oxygenationEnabled && oxygenationAvailable ? <Fields value={oxygenation} onChange={(value) => onChange({ oxygenation: value })} fields={[
          ['hemoglobinGdl', 'Haemoglobin', 'g/dL', 3, 22, 0.1],
          ['oxygenDemandMlPerMinute', 'Oxygen consumption', 'mL/min', 40, 800, 5],
        ]} /> : null}
      </details>
      <details className="demonstrator-group">
        <summary>Circuit, tube and equipment faults</summary>
        <Fields value={circuit} onChange={(value) => onChange({ circuit: value })} fields={[
          ['expiratoryResistance', 'Expiratory circuit resistance', 'cmH₂O/(L/s)', 0.1, 40, 0.1],
          ['complianceMl', 'Circuit compliance', 'mL/cmH₂O', 0.25, 15, 0.25],
          ['compensationLpm', 'Compensation flow limit', 'L/min', 0, 120, 1],
        ]} />
        <Toggle label="ETT resistance" checked={circuit.tubeEnabled || obstructionNeedsTube} disabled={obstructionNeedsTube}
          onChange={(tubeEnabled) =>
          onChange({ circuit: { ...circuit, tubeEnabled } })} />
        {circuit.tubeEnabled || obstructionNeedsTube ? <Fields value={circuit.tube} onChange={(tube) => onChange({ circuit: { ...circuit, tube } })} fields={[
          ['linearCmH2OPerLps', 'Linear tube resistance', 'cmH₂O/(L/s)', 0, 100, 0.5],
          ['quadraticCmH2OPerLpsSquared', 'Quadratic tube resistance', 'cmH₂O/(L/s)²', 0, 100, 0.5],
        ]} /> : null}
        <Toggle label="Enable equipment faults" checked={faultsEnabled} onChange={(enabled) => onChange({ faultsEnabled: enabled })} />
        {faultsEnabled ? <>
          <p className="regional-note">Faults disable SpO₂ and ABGs in this model. Arterial pressure and capnography remain available with circulation enabled.</p>
          <Toggle label="Patient connected" checked={faults.connected} onChange={(connected) => onChange({ faults: { ...faults, connected } })} />
          <Fields value={faults} onChange={(value) => onChange({ faults: value })} fields={[
            ['secretions', 'ETT secretion obstruction', '%', 0, 100, 1, 100],
            ['kink', 'ETT kink obstruction', '%', 0, 100, 1, 100],
            ['circuitLeakCoefficient', 'Circuit leak coefficient', 'L/s/√cmH₂O', 0, 0.25, 0.005],
            ['cuffLeakCoefficient', 'Cuff leak coefficient', 'L/s/√cmH₂O', 0, 0.25, 0.005],
            ['outletResistance', 'Open outlet resistance', 'cmH₂O/(L/s)', 0.1, 40, 0.1],
          ]} />
        </> : null}
      </details>
    </div>
    <footer className="demonstrator-apply">
      <p className="regional-note">Applying a patient setup clears the traces and keeps the selected ventilator settings.</p>
      <button className="button button-start" type="button" onClick={onApply} disabled={!dirty}>
        {running ? 'Apply patient and restart' : 'Apply patient setup'}
      </button>
      {error ? <p className="settings-error" role="alert">{error}</p> : null}
      {notice ? <p className="regional-note" role="status">{notice}</p> : null}
    </footer>
  </section>;
}
