import { useEffect, useState } from 'react';
import type { HoldMode, ManeuverEvent, MeasurementRecord, PatientProfile, SimulationMeasurements, SimulationState } from '../domain';
import { calculatePredictedBodyWeightKg } from '../engine/tidalVolumeSafety';
import type { BreathTiming } from '../engine/volumeControl';

interface Props {
  measurements: SimulationMeasurements;
  patientProfile: PatientProfile;
  vcvTiming?: Pick<BreathTiming, 'meanInspiratoryFlowLps' | 'inspiratoryTimeSeconds'>;
  maneuverEvents: ManeuverEvent[];
  measuredTiming?: boolean;
  gasExchangeEnabled: boolean;
  squareFlow: boolean;
  parallel?: boolean;
  circuit?: SimulationState['circuit'];
  minuteVentilationLpm?: number | null;
  showDeliveredVolumePerKg?: boolean;
}

interface MeasurementField {
  key: keyof SimulationMeasurements;
  label: string;
  unit: string;
  display: (value: number) => string;
  detail?: string;
}

const fieldsAddedByHold: Record<HoldMode, (keyof SimulationMeasurements)[]> = {
  inspiratory: [
    'plateauPressureCmH2O',
    'airwayResistanceCmH2OPerLps',
    'drivingPressureCmH2O',
    'staticComplianceLPerCmH2O',
  ],
  expiratory: [
    'totalPeepCmH2O',
    'autoPeepCmH2O',
    'drivingPressureCmH2O',
    'staticComplianceLPerCmH2O',
  ],
};

const measurementFields: MeasurementField[] = [
  { key: 'peakInspiratoryPressureCmH2O', label: 'PIP', unit: 'cmH₂O', display: (value) => value.toFixed(1) },
  { key: 'exhaledTidalVolumeL', label: 'Exhaled Vt', unit: 'mL', display: (value) => String(Math.round(value * 1000)) },
  { key: 'endTidalCo2MmHg', label: 'EtCO₂', unit: 'mmHg', display: (value) => value.toFixed(1) },
  { key: 'deliveredTidalVolumeL', label: 'Delivered Vt', unit: 'mL', display: (value) => String(Math.round(value * 1000)) },
  { key: 'autoPeepCmH2O', label: 'AutoPEEP', unit: 'cmH₂O', display: (value) => value.toFixed(1) },
  { key: 'deliveredMinusExpiredTidalVolumeL', label: 'Inspired − expired Vt', unit: 'mL', display: (value) => String(Math.round(value * 1000)), detail: 'Volume difference per breath' },
  { key: 'endExpiratoryVolumeChangeL', label: 'End-expiratory lung volume change', unit: 'mL',
    display: (value) => String(Math.round(value * 1000)), detail: 'Modelled change since breath start' },
  { key: 'inspiratoryExpiratoryRatio', label: 'I:E', unit: '', display: (value) => `1:${value.toFixed(1)}`, detail: 'Set timing' },
  { key: 'drivingPressureCmH2O', label: 'Driving pressure (ΔP)', unit: 'cmH₂O', display: (value) => value.toFixed(1) },
  { key: 'expiratoryTimeConstantSeconds', label: 'RCexp', unit: 's', display: (value) => value.toFixed(2), detail: 'R × C' },
  { key: 'dynamicComplianceLPerCmH2O', label: 'Cdyn', unit: 'mL/cmH₂O', display: (value) => (value * 1000).toFixed(1) },
  { key: 'plateauPressureCmH2O', label: 'Plateau pressure', unit: 'cmH₂O', display: (value) => value.toFixed(1) },
  { key: 'totalPeepCmH2O', label: 'Total PEEP', unit: 'cmH₂O', display: (value) => value.toFixed(1) },
  { key: 'airwayResistanceCmH2OPerLps', label: 'Airway resistance', unit: 'cmH₂O/(L/s)', display: (value) => value.toFixed(1) },
  { key: 'staticComplianceLPerCmH2O', label: 'Cstat', unit: 'mL/cmH₂O', display: (value) => (value * 1000).toFixed(1) },
];

function formatTimestamp(record: MeasurementRecord): string {
  return `B${String(record.breathNumber).padStart(2, '0')} · ${record.timestampSeconds.toFixed(2)} s`;
}

function formatManeuver(event: ManeuverEvent): string {
  const name = event.mode === 'inspiratory' ? 'Inspiratory' : 'Expiratory';
  return `${name} hold extended breath ${String(event.breathNumber).padStart(2, '0')} by ${event.durationSeconds.toFixed(1)} s.`;
}

export function MeasurementsPanel({ measurements, patientProfile, vcvTiming, maneuverEvents, gasExchangeEnabled, squareFlow,
  parallel, circuit, minuteVentilationLpm, showDeliveredVolumePerKg, measuredTiming }: Props) {
  const pbwKg = calculatePredictedBodyWeightKg(patientProfile);
  const latestManeuver = maneuverEvents.at(-1);
  const latestManeuverKey = latestManeuver
    ? `${maneuverEvents.length}:${latestManeuver.mode}:${latestManeuver.breathNumber}:${latestManeuver.endedAtSeconds}`
    : null;
  const [highlightedMetrics, setHighlightedMetrics] = useState<Set<keyof SimulationMeasurements>>(() => new Set());

  useEffect(() => {
    if (!latestManeuver) {
      setHighlightedMetrics(new Set());
      return;
    }
    setHighlightedMetrics(new Set(fieldsAddedByHold[latestManeuver.mode]));
    const timeoutId = window.setTimeout(() => setHighlightedMetrics(new Set()), 1800);
    return () => window.clearTimeout(timeoutId);
  }, [latestManeuverKey]);

  return (
    <aside className="measurements-panel">
      <div className="section-heading measure-heading">
        <h2>Measurements</h2>
      </div>
      <div className="measure-list">
        {vcvTiming ? <>
          <div className="measure-row">
            <div className="measure-label"><span>Mean flow</span><small>Set flow profile</small></div>
            <div className="measure-value"><strong>{(vcvTiming.meanInspiratoryFlowLps * 60).toFixed(1)}</strong><span>L/min</span></div>
          </div>
          <div className="measure-row">
            <div className="measure-label"><span>Flow delivery time</span><small>Set flow profile</small></div>
            <div className="measure-value"><strong>{vcvTiming.inspiratoryTimeSeconds.toFixed(2)}</strong><span>s</span></div>
          </div>
        </> : null}
        {circuit ? ([
          ['Commanded Vt', circuit.commandedTidalVolumeL],
          ['Source Vt', circuit.sourceTidalVolumeL],
        ] as const).filter(([label, volume]) => label !== 'Commanded Vt' || volume !== null).map(([label, volume]) => (
          <div className="measure-row" key={label}>
            <div className="measure-label"><span>{label}</span></div>
            <div className="measure-value">{volume === null ? <span>Awaiting breath</span> : <><strong>{Math.round(volume * 1000)}</strong><span>mL</span></>}</div>
          </div>
        )) : null}
        {minuteVentilationLpm !== undefined && minuteVentilationLpm !== null ? (
          <div className="measure-row"><div className="measure-label"><span>Minute ventilation</span><small>From expired tidal volume</small></div>
            <div className="measure-value"><strong>{minuteVentilationLpm.toFixed(1)}</strong><span>L/min</span></div></div>
        ) : null}
        {gasExchangeEnabled && !measurements.endTidalCo2MmHg ? (
          <div className="measure-row">
            <div className="measure-label"><span>EtCO₂</span><small>No valid alveolar sample</small></div>
            <div className="measure-value"><span>Unavailable</span></div>
          </div>
        ) : null}
        {measurementFields.map((field) => {
          const record = measurements[field.key];
          if (!record) return null;
          const recentlyAdded = highlightedMetrics.has(field.key)
            && record.timestampSeconds === latestManeuver?.endedAtSeconds;
          return (
            <div className={`measure-row ${recentlyAdded ? 'is-new' : ''}`} key={field.key}>
              <div className="measure-label"><span>{circuit && field.key === 'deliveredTidalVolumeL' ? circuit.patientConnected === undefined ? 'Patient Vt' : 'Connector inspired Vt' : field.label}</span><small>{field.key === 'inspiratoryExpiratoryRatio' && measuredTiming ? 'Measured timing' : field.detail ?? formatTimestamp(record)}</small>{record.incompleteEquilibration ? <small className="measurement-caution">Potentially incomplete equilibration</small> : null}</div>
              <div className="measure-value">
                <strong>{field.display(record.value)}</strong>
                {field.unit ? <span>{field.unit}</span> : null}
                {showDeliveredVolumePerKg && field.key === 'deliveredTidalVolumeL'
                  ? <span>· {(record.value * 1000 / pbwKg).toFixed(1)} mL/kg PBW</span> : null}
              </div>
            </div>
          );
        })}
      </div>
      <section className="patient-profile-card" aria-labelledby="patient-information-title">
        <h3 id="patient-information-title">Patient information</h3>
        <dl>
          <div><dt>Height</dt><dd>{Number(patientProfile.heightCm.toFixed(1))} <small>cm</small></dd></div>
          <div>
            <dt>Predicted Body Weight (PBW)<small>{patientProfile.pbwReferenceEquation} reference</small></dt>
            <dd>{pbwKg.toFixed(1)} <small>kg</small></dd>
          </div>
        </dl>
      </section>
      <div className="measurement-note"><span className="note-symbol">i</span><span>Use an inspiratory hold for plateau pressure and an expiratory hold for AutoPEEP and total PEEP. ΔP and Cstat require both holds. I:E includes inspiratory pause. Cdyn uses peak pressure and varies with the flow pattern. {parallel ? 'A short hold can leave regional pressures unequal.' : squareFlow ? 'The resistance estimate requires a square flow breath and inspiratory hold.' : 'Switch to square flow to measure airway resistance with an inspiratory hold.'}</span></div>
      {latestManeuver ? <div className="maneuver-note">{latestManeuver.interruptedByEffort
        ? 'Patient effort during the hold made its pressure reading unreliable.' : <>✓ {formatManeuver(latestManeuver)}</>}</div> : null}
    </aside>
  );
}
