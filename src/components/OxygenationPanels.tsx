import { useEffect, useRef } from 'react';
import type { ArterialBloodGas, CardiovascularState, OxygenationState } from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';
import { WaveformCursor } from './WaveformCursor';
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

export function OxygenationPanel({ oxygenation, pleth }: {
  oxygenation: OxygenationState; pleth: CardiovascularState['pleth'];
}) {
  const saturation = oxygenation.spO2Percent;
  const end = pleth.at(-1)?.timeSeconds ?? 0;
  const hasSignal = saturation !== null && pleth.length > 1;
  const path = hasSignal ? pathFor(pleth, identity, 0, 1.4, end) : '';
  return (
    <section className="waveforms-panel oxygenation-panel" aria-labelledby="spo2-title">
      <div className="section-heading wave-heading">
        <h2 id="spo2-title">SpO₂ pleth</h2>
        <div className="co2-trend-value">SpO₂ <strong>
          {saturation === null ? 'No signal' : saturation.toFixed(1) + '%'}
        </strong></div>
      </div>
      <div className="wave-chart">
        <WaveformCursor className="chart-grid" label="Pulse oximetry pleth trace" unit="a.u." decimals={2}
          traces={hasSignal ? [{ samples: pleth }] : []} start={end - WAVEFORM_WINDOW_SECONDS} end={end} min={0} max={1.4}>
          {hasSignal ? <svg viewBox="0 0 540 110" preserveAspectRatio="none" role="img" aria-label="Simulated pulse oximetry pleth waveform">
            <path d={path} stroke="var(--sky)" />
          </svg> : <span className="chart-empty">{saturation === null ? 'No pulse oximetry signal' : 'Waiting for pulse samples'}</span>}
        </WaveformCursor>
      </div>
      <div className="x-labels pleth-time"><span>oldest</span><span>10 s rolling window</span><span>now</span></div>
    </section>
  );
}
