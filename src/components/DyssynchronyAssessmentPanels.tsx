import { useState, type ReactNode } from 'react';
import type { DyssynchronyAssessmentResult, SimulationState, VentilatorSettings } from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';
import { diagnosisLabels, waveformClues, type DyssynchronyDiagnosis, type DyssynchronyEncounter, type WaveformClue } from '../scenarios/dyssynchronyAssessment';
import { BriefingPatientProfile } from './ScenarioDialogs';
import { WaveformPanel } from './WaveformPanel';

export const diagnosisObservationSeconds = 10;

export interface DyssynchronyDiagnosisRecord {
  diagnoses: readonly DyssynchronyDiagnosis[];
  clues: readonly WaveformClue[];
  before: SimulationState;
}

export interface DyssynchronyAttempt extends DyssynchronyDiagnosisRecord {
  encounter: DyssynchronyEncounter;
  after: SimulationState;
}

function diagnosisCorrect({ encounter, diagnoses, clues }: DyssynchronyAttempt): boolean {
  return matchChoices(diagnoses, encounter.diagnoses) && matchChoices(clues, encounter.clues);
}

function matchChoices<T>(submitted: readonly T[], expected: readonly T[]): boolean {
  return submitted.length === expected.length && expected.every((item) => submitted.includes(item));
}

function focusDialogTitle(node: HTMLHeadingElement | null) {
  node?.focus();
}

function AssessmentDialog({ title, kicker, wide, children, actions }: {
  title: string; kicker: string; wide?: boolean; children: ReactNode; actions: ReactNode;
}) {
  return <div className="dialog-backdrop">
    <section className={'dialog-card briefing-dialog' + (wide ? ' dyssynchrony-review-dialog' : '')}
      role="dialog" aria-modal="true" aria-labelledby="dyssynchrony-dialog-title">
      <div className="dialog-body">
        <span className="section-kicker">{kicker}</span>
        <h2 id="dyssynchrony-dialog-title" ref={focusDialogTitle} tabIndex={-1}>{title}</h2>
        {children}
      </div>
      <div className="dialog-footer briefing-actions">{actions}</div>
    </section>
  </div>;
}

export function DyssynchronyBriefing({ encounter, onBegin, onBack, onSkip }: {
  encounter: DyssynchronyEncounter; onBegin: () => void; onBack: () => void; onSkip?: () => void;
}) {
  return <AssessmentDialog title={encounter.scenario.title} kicker={encounter.label} actions={<>
    <button type="button" className="button button-start" onClick={onBegin}>Begin encounter</button>
    {onSkip ? <button type="button" className="button button-secondary" onClick={onSkip}>Skip to assessment results</button> : null}
    <button type="button" className="button button-secondary" onClick={onBack}>Back to scenarios</button>
  </>}>
    <p className="dialog-lead">{encounter.handover}</p>
    <BriefingPatientProfile scenario={encounter.scenario} />
    <div className="scenario-objective">
      <h3>Objective</h3>
      <p>Identify the waveform pattern and the evidence for it. Then adjust the ventilator and verify the patient’s response over three consecutive efforts.</p>
    </div>
    <div className="briefing-section">
      <h3>Assessment</h3>
      <p>Diagnosis and correction are scored separately. This assessment includes three required encounters and an optional mixed challenge. Each encounter uses a fixed ventilation mode.</p>
      <p className="briefing-start">Severe pressure stops the encounter. You can retry that bed with its starting settings.</p>
    </div>
    <div className="briefing-section">
      <h3>Learning objectives</h3>
      <ul>{encounter.scenario.learningObjectives.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  </AssessmentDialog>;
}

function ChoiceList<T extends string>({ title, labels, choices, onToggle }: {
  title: string; labels: Record<T, string>; choices: readonly T[]; onToggle: (selection: T[]) => void;
}) {
  return <fieldset className="dyssynchrony-choices">
    <legend>{title}</legend>
    {(Object.keys(labels) as T[]).map((key) => <label key={key}>
      <input type="checkbox" checked={choices.includes(key)}
        onChange={(event) => onToggle(event.currentTarget.checked ? [...choices, key] : choices.filter((choice) => choice !== key))} />
      {labels[key]}
    </label>)}
  </fieldset>;
}

export function DyssynchronyEncounterPanel({ encounter, session, recorded, submit, finish }: {
  encounter: DyssynchronyEncounter; session: SimulationState; recorded: boolean;
  submit: (diagnoses: readonly DyssynchronyDiagnosis[], clues: readonly WaveformClue[]) => void;
  finish: () => void;
}) {
  const [diagnoses, setDiagnoses] = useState<DyssynchronyDiagnosis[]>([]);
  const [clues, setClues] = useState<WaveformClue[]>([]);
  const [showChoices, setShowChoices] = useState(false);
  const readyToDiagnose = session.simulationTimeSeconds >= diagnosisObservationSeconds;
  const result = session.dyssynchronyAssessment!;
  const [low, high] = encounter.scenario.dyssynchronyAssessment!.deliveredTidalVolumeL;
  const completeWindow = result.observedEfforts === result.requiredEfforts;

  return <section className="dyssynchrony-encounter simulation-status-panel" aria-labelledby="encounter-status-title">
    <div>
      <span className="section-kicker">{encounter.label}</span>
      <h2 id="encounter-status-title">{recorded ? 'Adjust and verify' : 'Observe and diagnose'}</h2>
    </div>
    {!recorded ? <>
      <p>{encounter.handover}</p>
      <div className="dyssynchrony-panel-actions">
        <button className="button button-secondary" type="button" aria-expanded={showChoices}
          disabled={!readyToDiagnose} onClick={() => setShowChoices((open) => !open)}>
          {showChoices ? 'Hide diagnosis form' : 'Record diagnosis'}
        </button>
        {!readyToDiagnose ? <span>Observe the first {diagnosisObservationSeconds} seconds to unlock diagnosis.</span> : null}
      </div>
      {showChoices ? <form className="dyssynchrony-diagnosis" onSubmit={(event) => {
        event.preventDefault();
        if (diagnoses.length && clues.length) submit(diagnoses, clues);
      }}>
        <ChoiceList title="Which pattern or patterns do you see?" labels={diagnosisLabels} choices={diagnoses} onToggle={setDiagnoses} />
        <ChoiceList title="Which waveform findings support your diagnosis?" labels={waveformClues} choices={clues} onToggle={setClues} />
        <button className="button button-start" type="submit" disabled={!diagnoses.length || !clues.length}>Submit diagnosis</button>
      </form> : null}
    </> : <>
      <p>Restore one assisted breath per patient effort. Deliver {Math.round(low * 1000)}–{Math.round(high * 1000)} mL per breath and at least {encounter.scenario.dyssynchronyAssessment!.minimumInspiredMinuteVentilationLpm} L/min of inspired ventilation, without reaching the pressure cutoff.</p>
      <p role="status">{session.pendingSettings ? 'Waiting for the updated settings to take effect.'
        : result.passed ? 'Correction verified over three consecutive efforts.'
        : completeWindow ? 'Correction criteria still unmet. Adjust and reassess, or submit this result.'
        : 'Verification window · ' + result.observedEfforts + ' of ' + result.requiredEfforts + ' effort intervals observed.'}</p>
      <div className="dyssynchrony-panel-actions">
        <button className={'button ' + (result.passed ? 'button-start' : 'button-secondary')} type="button"
          disabled={!completeWindow} onClick={finish}>
          {result.passed ? 'Review encounter' : 'Finish without verified correction'}
        </button>
      </div>
    </>}
  </section>;
}

function changedSettings(before: VentilatorSettings, after: VentilatorSettings): string[] {
  const changes: string[] = [];
  const compare = (label: string, from: string | number | undefined, to: string | number | undefined, unit = '') => {
    if (from !== to && to !== undefined) changes.push(label + ' changed to ' + to + unit);
  };
  compare('Tidal volume', Math.round(before.tidalVolumeL * 1000), Math.round(after.tidalVolumeL * 1000), ' mL');
  compare('Peak inspiratory flow', Math.round(before.inspiratoryFlowLps * 60), Math.round(after.inspiratoryFlowLps * 60), ' L/min');
  compare('Flow pattern', before.flowPattern, after.flowPattern);
  compare('Inspiratory rise time', before.inspiratoryRiseTimeSeconds, after.inspiratoryRiseTimeSeconds, ' s');
  compare('Respiratory rate', before.respiratoryRateBpm, after.respiratoryRateBpm, '/min');
  compare('PEEP', before.peepCmH2O, after.peepCmH2O, ' cmH₂O');
  const initial = before.ventilation?.mode === 'PSV' ? before.ventilation : null;
  const final = after.ventilation?.mode === 'PSV' ? after.ventilation : null;
  if (initial && final) {
    compare('ETS', initial.expiratoryTriggerPercent, final.expiratoryTriggerPercent, '%');
    compare('Pressure support', initial.pressureSupportCmH2O, final.pressureSupportCmH2O, ' cmH₂O');
    compare('Pressure rise time', initial.pressureRiseTimeSeconds, final.pressureRiseTimeSeconds, ' s');
    compare('Maximum inspiratory time', initial.maximumInspiratorySeconds, final.maximumInspiratorySeconds, ' s');
    compare('Apnoea delay', initial.apneaDelaySeconds, final.apneaDelaySeconds, ' s');
  }
  const oldTrigger = initial?.trigger ?? before.assistControlTrigger;
  const newTrigger = final?.trigger ?? after.assistControlTrigger;
  if (newTrigger?.kind === 'pressure') {
    compare('Pressure trigger', oldTrigger?.kind === 'pressure' ? oldTrigger.dropCmH2O : undefined, newTrigger.dropCmH2O, ' cmH₂O drop');
  } else if (newTrigger?.kind === 'flow') {
    compare('Flow trigger', oldTrigger?.kind === 'flow' ? oldTrigger.thresholdLps * 60 : undefined,
      Number((newTrigger.thresholdLps * 60).toFixed(2)), ' L/min');
  }
  return changes;
}

function verificationFindings(result: DyssynchronyAssessmentResult, minimumVentilation: number): string[] {
  const labels: [number, string][] = [
    [result.unassistedEfforts, 'efforts without a patient-triggered breath'], [result.extraAssists, 'extra assists during the same effort'],
    [result.stackedEfforts, 'efforts with breath stacking'], [result.flowStarvedEfforts, 'efforts with a sustained flow shortfall'],
    [result.autoTriggers, 'auto-triggered breaths'], [result.timedBreaths, 'timed or backup breaths'],
    [result.volumeViolations, 'breaths outside the tidal-volume target or still in progress'],
    [result.pressureCutoffs, 'breaths that reached the pressure cutoff'],
  ];
  return [
    ...labels.filter(([count]) => count > 0).map(([count, label]) => count + ' ' + label),
    ...(result.inspiredMinuteVentilationLpm !== null && result.inspiredMinuteVentilationLpm < minimumVentilation
      ? ['Inspired ventilation below the case target'] : []),
  ];
}

function RecordedWaveforms({ capture }: { capture: SimulationState }) {
  const breathing = capture.spontaneousBreathing!;
  const log = breathing.dyssynchrony!;
  const start = capture.simulationTimeSeconds - WAVEFORM_WINDOW_SECONDS;
  return <WaveformPanel waveforms={capture.waveforms} measurements={capture.measurements}
    holdActive={capture.holdActive} holdRequest={capture.holdRequest} autoPeepSafety={capture.autoPeepSafety}
    activeTidalVolumeL={capture.measurements.deliveredTidalVolumeL?.value ?? capture.activeSettings.tidalVolumeL}
    error={null} sandboxMode={false} gasExchangeEnabled={false} assessmentReplay
    breathingEvents={breathing.events} dyssynchrony={{ ...log, events: log.events.filter((event) => event.timeSeconds >= start) }}
    showBreathingMarkers />;
}

export function DyssynchronyDebrief({ attempt, actions }: { attempt: DyssynchronyAttempt; actions: ReactNode }) {
  const [trace, setTrace] = useState<'before' | 'after'>('before');
  const { encounter, before, after } = attempt;
  const result = after.dyssynchronyAssessment!;
  const findings = verificationFindings(result, encounter.scenario.dyssynchronyAssessment!.minimumInspiredMinuteVentilationLpm);
  const changes = changedSettings(before.activeSettings, after.activeSettings);
  return <AssessmentDialog title={encounter.label + ' debrief'} kicker="Encounter review" wide actions={actions}>
    <div className="dyssynchrony-review-grid">
      <div>
        <h3>Diagnosis</h3>
        <p>{diagnosisCorrect(attempt) ? 'Correct pattern and supporting evidence.' : 'Diagnosis or supporting evidence needs review.'}</p>
        <p><strong>Your diagnosis</strong> · {attempt.diagnoses.map((key) => diagnosisLabels[key]).join(', ')}</p>
        <p><strong>Modelled pattern</strong> · {encounter.diagnoses.map((key) => diagnosisLabels[key]).join(', ')}</p>
        <p><strong>Your waveform evidence</strong> · {attempt.clues.map((key) => waveformClues[key]).join(' ')}</p>
        <p>{encounter.explanation}</p>
        <h3>Supporting waveform evidence</h3>
        <ul>{encounter.clues.map((key) => <li key={key}>{waveformClues[key]}</li>)}</ul>
      </div>
      <div>
        <h3>Correction</h3>
        <p>{result.passed ? 'Verified across three consecutive patient efforts.' : 'Correction was not verified on the submitted settings.'}</p>
        {result.inspiredMinuteVentilationLpm !== null ? <p>Inspired ventilation · {result.inspiredMinuteVentilationLpm.toFixed(1)} L/min</p> : null}
        {findings.length ? <ul>{findings.map((item) => <li key={item}>{item}</li>)}</ul> : null}
        {changes.length ? <><h3>Settings applied</h3><ul>{changes.map((item) => <li key={item}>{item}</li>)}</ul></> : <p>No ventilator setting changes applied.</p>}
      </div>
    </div>
    <div className="dyssynchrony-panel-actions dyssynchrony-review-traces" role="group" aria-label="Waveform comparison">
      <button type="button" className="button button-secondary" aria-pressed={trace === 'before'} onClick={() => setTrace('before')}>Before adjustments</button>
      <button type="button" className="button button-secondary" aria-pressed={trace === 'after'} onClick={() => setTrace('after')}>After adjustments</button>
    </div>
    <RecordedWaveforms capture={attempt[trace]} />
  </AssessmentDialog>;
}

export function DyssynchronySummary({ attempts, onBack, onRestart }: {
  attempts: readonly DyssynchronyAttempt[]; onBack: () => void; onRestart: () => void;
}) {
  const required = attempts.filter((attempt) => !attempt.encounter.optional);
  return <AssessmentDialog title="Assessment complete" kicker="Ventilator dyssynchrony" actions={<>
    <button type="button" className="button button-start" onClick={onBack}>Return to scenarios</button>
    <button type="button" className="button button-secondary" onClick={onRestart}>Restart assessment</button>
  </>}>
    <p className="dialog-lead">{required.filter(diagnosisCorrect).length} of {required.length} diagnoses supported · {required.filter(({ after }) => after.dyssynchronyAssessment?.passed).length} of {required.length} corrections verified</p>
    <ul className="dyssynchrony-summary">{attempts.map((attempt) => <li key={attempt.encounter.scenario.id}>
      <strong>{attempt.encounter.label}</strong>
      <span>{diagnosisCorrect(attempt) ? 'Diagnosis supported' : 'Diagnosis needs review'} · {attempt.after.dyssynchronyAssessment?.passed ? 'Correction verified' : 'Correction unverified'}</span>
    </li>)}</ul>
  </AssessmentDialog>;
}
