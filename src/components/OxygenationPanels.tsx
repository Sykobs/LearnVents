import { useEffect, useRef } from 'react';
import type { ArterialBloodGas, OxygenationState } from '../domain';
import { pathFor } from './waveformChart';

export interface BloodGasSample {
  id: number;
  timeSeconds: number;
  fio2Percent: number;
  peepCmH2O: number;
  result: ArterialBloodGas;
}

export function formatSampleTime(seconds: number): string {
  const hundredths = Math.round(seconds * 100);
  return `${Math.floor(hundredths / 6000)}:${((hundredths % 6000) / 100).toFixed(2).padStart(5, '0')}`;
}

const rows: readonly [label: string, unit: string, value: (sample: BloodGasSample) => string][] = [
  ['pH', '', (sample) => sample.result.pH.toFixed(2)],
  ['PaCO₂', 'mmHg', (sample) => sample.result.paCo2MmHg.toFixed(1)],
  ['PaO₂', 'mmHg', (sample) => sample.result.paO2MmHg.toFixed(1)],
  ['Bicarbonate', 'mmol/L', (sample) => sample.result.bicarbonateMmolPerL.toFixed(1)],
  ['SaO₂', '%', (sample) => sample.result.saO2Percent.toFixed(1)],
  ['PaO₂/FiO₂', 'mmHg', (sample) => (100 * sample.result.paO2MmHg / sample.fio2Percent).toFixed(0)],
  ['FiO₂', '%', (sample) => String(sample.fio2Percent)],
  ['Set PEEP', 'cmH₂O', (sample) => String(sample.peepCmH2O)],
];

export function BloodGasDialog({ sample, previous, onClose }: {
  sample: BloodGasSample; previous?: BloodGasSample; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="dialog-card abg-dialog" aria-labelledby="abg-dialog-title" onClose={onClose}>
      <div className="dialog-body">
        <h2 id="abg-dialog-title">Arterial blood gas</h2>
        <table className="abg-results">
          <thead><tr><th scope="col">Measurement</th><th scope="col">{formatSampleTime(sample.timeSeconds)}</th>
            {previous ? <th scope="col">{formatSampleTime(previous.timeSeconds)} <small>Previous</small></th> : null}</tr></thead>
          <tbody>{rows.map(([label, unit, value]) => (
            <tr key={label}><th scope="row">{label} <small>{unit}</small></th>
              <td>{value(sample)}</td>{previous ? <td>{value(previous)}</td> : null}</tr>
          ))}</tbody>
        </table>
        <button className="button button-secondary" type="button" onClick={() => dialog.current?.close()}>Close results</button>
      </div>
    </dialog>
  );
}

const identity = (value: number) => value;
const windowSeconds = 120;

export function OxygenationPanel({ oxygenation }: { oxygenation: OxygenationState }) {
  const end = oxygenation.trend.at(-1)?.timeSeconds ?? 0;
  const points = oxygenation.trend.filter((point) => point.timeSeconds >= end - windowSeconds);
  const trough = points.reduce((lowest, point) => point.value === null ? lowest : Math.min(lowest, point.value), 90);
  const low = Math.max(0, Math.floor((trough - 3) / 5) * 5);
  const path = pathFor(points, identity, low, 100, end, 'linear', windowSeconds);
  return (
    <section className="waveforms-panel oxygenation-panel" aria-labelledby="spo2-title">
      <div className="section-heading wave-heading">
        <h2 id="spo2-title">SpO₂</h2>
        <div className="co2-trend-value">Simulated saturation <strong>
          {oxygenation.spO2Percent === null ? 'No signal' : `${oxygenation.spO2Percent.toFixed(1)}%`}
        </strong></div>
      </div>
      <div className="wave-chart">
        <div className="y-labels"><span>100%</span><span>{low}%</span></div>
        <div className="chart-grid">
          <svg viewBox="0 0 540 110" preserveAspectRatio="none" role="img" aria-label="Simulated oxygen saturation trend">
            <path d={path} stroke="var(--sky)" />
          </svg>
        </div>
      </div>
      <div className="x-labels"><span>oldest</span><span>2 min rolling window</span><span>now</span></div>
    </section>
  );
}
