import type { SimulationState } from '../domain';

type Circuit = NonNullable<SimulationState['circuit']>;
type Reading = readonly [label: string, value: number | null | undefined, unit: string, precision?: number];

function Readings({ heading, rows }: { heading: string; rows: readonly Reading[] }) {
  return (
    <section className="circuit-group">
      <h3>{heading}</h3>
      <dl>
        {rows.map(([label, value, unit, precision = 1]) => value !== undefined ? (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value === null ? '—' : <><strong>{value.toFixed(precision)}</strong> <span>{unit}</span></>}</dd>
          </div>
        ) : null)}
      </dl>
    </section>
  );
}

const inLitresPerMinute = (flow: number | undefined) => flow === undefined ? undefined : 60 * flow;
const inMillilitres = (volume: number | null | undefined) => volume == null ? volume : 1000 * volume;

export function CircuitMechanicsPanel({ circuit }: { circuit: Circuit }) {
  return (
    <section className="measurements-panel circuit-readouts" aria-labelledby="circuit-mechanics-title">
      <div className="section-heading measure-heading">
        <h2 id="circuit-mechanics-title">Circuit mechanics</h2>
        {circuit.patientConnected !== undefined ? (
          <span className={`circuit-connection${circuit.patientConnected ? '' : ' circuit-disconnected'}`}>
            {circuit.patientConnected ? 'Circuit connected' : 'Circuit disconnected'}
          </span>
        ) : null}
      </div>
      <div className="circuit-groups">
        <Readings heading="Live circuit" rows={[
          ['Proximal pressure', circuit.pressureCmH2O, 'cmH₂O'],
          ['Tracheal pressure', circuit.trachealPressureCmH2O, 'cmH₂O'],
          ['Stored gas', inMillilitres(circuit.storedVolumeL), 'mL'],
          ['Source flow', inLitresPerMinute(circuit.sourceFlowLps), 'L/min'],
          ['Makeup flow', inLitresPerMinute(circuit.makeupFlowLps), 'L/min'],
          ['Expiratory valve flow', inLitresPerMinute(circuit.valveFlowLps), 'L/min'],
          ['Valve opening', circuit.valveOpening === undefined ? undefined : 100 * circuit.valveOpening, '%', 0],
        ]} />
        <Readings heading="Breath volumes" rows={[
          ['Net lung inspired volume', inMillilitres(circuit.patientTidalVolumeL), 'mL', 0],
          ['Lung expired volume', inMillilitres(circuit.lungExpiredVolumeL), 'mL', 0],
          ['ETT inspired volume', inMillilitres(circuit.ettInspiredVolumeL), 'mL', 0],
          ['ETT expired volume', inMillilitres(circuit.ettExpiredVolumeL), 'mL', 0],
          ['Gross inspired gas', inMillilitres(circuit.grossPatientInspiredVolumeL), 'mL'],
          ['Inspiratory storage change', inMillilitres(circuit.storageChangeL), 'mL'],
        ]} />
        <Readings heading="Relaxed pressure estimates" rows={[
          ['Patient only', circuit.patientOnlyEquilibriumCmH2O, 'cmH₂O'],
          [circuit.circuitEquilibriumStatus === 'circuit-only' ? 'Isolated circuit' : 'Closed circuit and patient', circuit.closedSystemEquilibriumCmH2O, 'cmH₂O'],
          ['Communicating compliance', inMillilitres(circuit.communicatingQuasiStaticComplianceLPerCmH2O), 'mL/cmH₂O'],
        ]} />
        {circuit.patientConnected !== undefined ? <Readings heading="Patient and leak flows" rows={[
          ['ETT flow', inLitresPerMinute(circuit.ettFlowLps), 'L/min'],
          ['Lung flow', inLitresPerMinute(circuit.lungFlowLps), 'L/min'],
          ['Circuit leak', inLitresPerMinute(circuit.circuitLeakFlowLps), 'L/min'],
          ['Cuff leak', inLitresPerMinute(circuit.cuffLeakFlowLps), 'L/min'],
          ['Ventilator outlet', inLitresPerMinute(circuit.outletFlowLps), 'L/min'],
        ]} /> : null}
      </div>
    </section>
  );
}
