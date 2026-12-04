import { useState } from 'react';
import type { PreloadAssessmentRules, PreloadAssessmentState, PreloadBedsideCheck, PreloadCaseSample, PreloadDebrief,
  SimulationState } from '../domain';

type BedsideResult = { kind: PreloadBedsideCheck; message: string; time: number } | { kind: 'escalation' };
const bedsideLabels = { patient: 'Patient', 'arterial-line': 'Arterial line' };

export function PreloadBedsidePanel({ assessment, time, check, escalate }: {
  assessment: PreloadAssessmentState; time: number;
  check: (kind: PreloadBedsideCheck) => string | null; escalate: () => void;
}) {
  const [results, setResults] = useState<BedsideResult[]>([]);
  const showResult = (result: BedsideResult) => {
    setResults((previous) => [result, ...previous.filter(({ kind }) => kind !== result.kind)]);
  };
  const assess = (kind: PreloadBedsideCheck) => {
    const message = check(kind);
    if (message) showResult({ kind, message, time });
  };
  return <section className="simulation-status-panel preload-bedside" aria-label="Bedside assessment">
    <h2>Bedside assessment</h2>
    <div className="preload-bedside-content">
      <div className="preload-bedside-actions">
        <button type="button" className="button button-secondary" onClick={() => assess('patient')}>Check the patient</button>
        <button type="button" className="button button-secondary" onClick={() => assess('arterial-line')}>Check the arterial line</button>
        <button type="button" className="button button-secondary" disabled={assessment.escalationAt !== null} onClick={() => {
          escalate();
          showResult({ kind: 'escalation' });
        }}>
          {assessment.escalationAt === null ? 'Call ICU team' : 'ICU team called'}
        </button>
      </div>
      <details>
        <summary>Review handover</summary>
        <p>Before the PEEP increase, set PEEP was {assessment.baseline.peepCmH2O} cmH₂O,
          MAP was {assessment.baseline.mapMmHg.toFixed(0)} mmHg, cardiac output was {assessment.baseline.cardiacOutputLpm.toFixed(1)} L/min
          and SpO₂ was {assessment.baseline.spO2Percent?.toFixed(0) ?? 'unavailable'}%.</p>
      </details>
      <div aria-live="polite">
        {results.map((result) => result.kind === 'escalation'
          ? assessment.escalationAt !== null && <p key={result.kind}><strong>Call logged at {assessment.escalationAt.toFixed(1)} s.</strong>{' '}
            Escalated acute deterioration of patient to Junior Registrar. Received instructions: <em>Undo prior ventilation changes, reassess post.</em></p>
          : <p key={result.kind}><strong>{bedsideLabels[result.kind]} · {result.time.toFixed(1)} s</strong> {result.message}</p>)}
      </div>
    </div>
  </section>;
}

export function PreloadStatus({ session, assessment, rules }: {
  session: SimulationState; assessment: PreloadAssessmentState; rules: PreloadAssessmentRules;
}) {
  const assessmentSecondsLeft = rules.assessmentSeconds - session.simulationTimeSeconds;
  const objectives = [
    !assessment.patientChecked ? 'Check the patient.' : !assessment.deteriorationAssessed && 'Reassess bedside perfusion after it changes.',
    assessment.escalationAt === null && 'Escalate to the ICU team.',
    !assessment.perfusionAdequate && 'Restore arterial pressure and cardiac output.',
    !assessment.gasExchangeAdequate && 'Restore adequate oxygenation and arterial pH.',
    session.pendingSettings && 'Waiting for the pending ventilator settings to take effect.',
    (session.minuteVentilationLpm ?? 0) < rules.minimumExpiredMinuteVentilationLpm && 'Confirm adequate expired minute ventilation.',
    (session.measurements.deliveredTidalVolumeL?.value ?? 0) < rules.minimumDeliveredVolumeL && 'Confirm adequate delivered tidal volume.',
  ].filter(Boolean);
  return <section className="simulation-status-panel" aria-labelledby="simulation-status-title">
    <h2 id="simulation-status-title">Simulation status</h2>
    <div className="simulation-status-content">
      {session.status === 'completed' ? <p className="status-success">Objectives met</p> : <>
        {assessmentSecondsLeft > 0 ? <p className="status-timer">
          <span>Assessment window</span><strong>{Math.ceil(assessmentSecondsLeft)} <small>s remaining</small></strong>
        </p> : null}
        {objectives.length ? <div className="status-objectives"><strong>Objectives not met</strong>
          <ul>{objectives.map((objective) => <li key={String(objective)}>{objective}</li>)}</ul></div> : null}
        {assessment.unsafeSeconds > 0 ? <p className="status-timer status-warning">
          <span>Severe low perfusion</span><strong>{assessment.unsafeSeconds.toFixed(1)} <small>/ {rules.unsafeSeconds} s</small></strong>
        </p> : null}
        {assessment.stabilitySeconds > 0 ? <p className="status-timer status-success">
          <span>Stability check</span><strong>{assessment.stabilitySeconds.toFixed(1)} <small>/ {rules.stabilitySeconds} s</small></strong>
        </p> : null}
      </>}
    </div>
  </section>;
}

const signals = [
  ['Set PEEP', 'cmH₂O', 'peepCmH2O'],
  ['Estimated pleural pressure', 'cmH₂O', 'pleuralCmH2O'],
  ['Venous return', 'L/min', 'venousReturnLpm'],
  ['Cardiac output', 'L/min', 'cardiacOutputLpm'],
  ['MAP', 'mmHg', 'mapMmHg'],
] as const satisfies readonly (readonly [string, string, keyof PreloadCaseSample])[];

export function PreloadOutcomeDetails({ result }: { result: PreloadDebrief }) {
  const { baseline, lowestMap, final, timeline } = result;
  const peakSetPeep = Math.max(...timeline.map((sample) => sample.peepCmH2O));
  const width = 300;
  const chartHeight = 34;
  const x = (time: number) => width * time / Math.max(final.timeSeconds, 1);
  const rows = [
    ['Before the change', baseline], ['Lowest MAP · ' + lowestMap.timeSeconds.toFixed(1) + ' s', lowestMap], ['End of case', final],
  ] as const;
  return <div className="success-debrief preload-outcome">
    <div className="preload-results-scroll">
      <table className="abg-results">
        <thead><tr><th scope="col">Point in case</th><th scope="col">PEEP <small>cmH₂O</small></th>
          <th scope="col">MAP <small>mmHg</small></th><th scope="col">Cardiac output <small>L/min</small></th><th scope="col">SpO₂ <small>%</small></th></tr></thead>
        <tbody>{rows.map(([label, sample]) => <tr key={label}><th scope="row">{label}</th>
          <td>{sample.peepCmH2O}</td><td>{sample.mapMmHg.toFixed(1)}</td><td>{sample.cardiacOutputLpm.toFixed(2)}</td>
          <td>{sample.spO2Percent?.toFixed(1) ?? '—'}</td></tr>)}</tbody>
      </table>
    </div>
    <p>{result.escalationAt === null ? 'An ICU team call was not recorded.' : `You called the ICU team at ${result.escalationAt.toFixed(1)} s.`}
      {' '}{result.patientChecked ? 'You checked bedside perfusion.' : 'No bedside perfusion check was recorded.'}
      {result.lineChecked ? ' You verified the arterial line.' : ''}</p>
    <p>In practice, do not adjust PEEP without a medical directive.</p>
    {lowestMap.spO2Percent !== null && baseline.spO2Percent !== null && lowestMap.spO2Percent >= baseline.spO2Percent - 2
      ? <p>SpO₂ stayed close to baseline at the lowest MAP. Blood flow fell despite the preserved saturation.</p> : null}
    {final.peepCmH2O < peakSetPeep && final.mapMmHg > lowestMap.mapMmHg + 5
      ? <p>After the PEEP reduction, lower pleural pressure allowed venous return to recover. Cardiac output and MAP rose as blood moved through the pulmonary circulation.</p> : null}
    <details>
      <summary>Review the heart–lung timeline</summary>
      {result.checks?.length ? <ul>{result.checks.map(({ atSeconds, kind, finding }, index) =>
        <li key={index}><strong>{atSeconds.toFixed(1)} s · {kind === 'patient' ? 'Patient check' : 'Arterial line check'}</strong> {finding}</li>)}</ul> : null}
      {signals.map(([label, unit, key]) => {
        const values = timeline.map((sample) => sample[key]);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const range = Math.max(max - min, 0.1);
        const y = (value: number) => chartHeight - 3 - (chartHeight - 6) * (value - min) / range;
        const path = timeline.map((sample, index) => index === 0 ? `M0 ${y(sample[key])}`
          : key === 'peepCmH2O' ? `H${x(sample.timeSeconds)}V${y(sample[key])}`
            : `L${x(sample.timeSeconds)} ${y(sample[key])}`).join(' ');
        return <figure className="preload-timeline-row" key={key}><figcaption>{label} <small>{unit}</small></figcaption>
          <svg viewBox={`0 0 ${width} ${chartHeight}`} preserveAspectRatio="none" role="img"
            aria-label={`${label} over simulated time, ${min.toFixed(1)} to ${max.toFixed(1)} ${unit}`}>
            <path d={`M0 ${chartHeight - 1}H${width}`} stroke="var(--muted)" fill="none" />
            <path d={`M${x(lowestMap.timeSeconds)} 0V${chartHeight}`} stroke="var(--muted)" strokeDasharray="2 3" />
            <path d={path} stroke={key === 'mapMmHg' ? 'var(--arterial-color)' : 'var(--mint)'} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>
        </figure>;
      })}
      <div className="x-labels"><span>Start</span><span>Dashed line marks lowest MAP</span><span>{final.timeSeconds.toFixed(1)} s</span></div>
    </details>
  </div>;
}
