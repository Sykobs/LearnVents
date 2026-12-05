import { SimulationDialog } from './SimulationDialog';
import { useState, type ReactNode } from 'react';
import type { DyssynchronyAssessmentResult, SimulationState, VentilatorSettings } from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';
import { patternLabels, shuffleAssessmentChoices, waveformClues, type DyssynchronyPattern, type DyssynchronyEncounter, type WaveformClue } from '../scenarios/dyssynchronyAssessment';
import { BriefingPatientProfile } from './ScenarioDialogs';
import { WaveformPanel } from './WaveformPanel';

export const assessmentObservationSeconds = 10;

export interface DyssynchronyAssessmentRecord {
  patterns: readonly DyssynchronyPattern[];
  clues: readonly WaveformClue[];
  before: SimulationState;
}

export interface DyssynchronyAttempt extends DyssynchronyAssessmentRecord {
  encounter: DyssynchronyEncounter;
  after: SimulationState;
}

function assessmentCorrect({ encounter, patterns, clues }: DyssynchronyAttempt): boolean {
  return matchChoices(patterns, encounter.patterns) && matchChoices(clues, encounter.clues);
}

function matchChoices<T>(submitted: readonly T[], expected: readonly T[]): boolean {
  return submitted.length === expected.length && expected.every((item) => submitted.includes(item));
}

function AssessmentDialog({ title, kicker, wide, children, actions }: {
  title: string; kicker: string; wide?: boolean; children: ReactNode; actions: ReactNode;
}) {
  return <SimulationDialog className={'briefing-dialog' + (wide ? ' dyssynchrony-review-dialog' : '')}
    titleId="dyssynchrony-dialog-title">
    <div className="dialog-body">
      <span className="section-kicker">{kicker}</span>
      <h2 id="dyssynchrony-dialog-title" tabIndex={-1}>{title}</h2>
      {children}
    </div>
    <div className="dialog-footer briefing-actions">{actions}</div>
  </SimulationDialog>;
}

export function DyssynchronyBriefing({ encounter, onBegin, onBack, paused }: {
  encounter: DyssynchronyEncounter; onBegin: () => void; onBack: () => void; paused?: boolean;
}) {
  return <AssessmentDialog title={encounter.scenario.title} kicker={encounter.label} actions={<>
    {paused ? <span className="briefing-pause-status" role="status">Simulation paused</span> : null}
    <button type="button" className="button button-start" onClick={onBegin}>{paused ? 'Resume simulation' : 'Begin encounter'}</button>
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
      <p>You will assess four beds. Your waveform assessment and ventilator adjustments are scored separately. Each bed uses a fixed ventilation mode.</p>
      <p className="briefing-start">Severe pressure stops the encounter. You can retry that bed with its starting settings.</p>
    </div>
    <div className="briefing-section">
      <h3>Learning objectives</h3>
      <ul>{encounter.scenario.learningObjectives.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>
  </AssessmentDialog>;
}

function ChoiceList<T extends string>({ title, labels, order, choices, onToggle }: {
  title: string; labels: Record<T, string>; order: readonly T[]; choices: readonly T[]; onToggle: (selection: T[]) => void;
}) {
  return <fieldset className="dyssynchrony-choices">
    <legend>{title}</legend>
    {order.map((key) => <label key={key}>
      <input type="checkbox" checked={choices.includes(key)}
        onChange={(event) => onToggle(event.currentTarget.checked ? [...choices, key] : choices.filter((choice) => choice !== key))} />
      {labels[key]}
    </label>)}
  </fieldset>;
}

export function DyssynchronyEncounterPanel({ encounter, session, recorded, submit, finish }: {
  encounter: DyssynchronyEncounter; session: SimulationState; recorded: boolean;
  submit: (patterns: readonly DyssynchronyPattern[], clues: readonly WaveformClue[]) => void;
  finish: () => void;
}) {
  const [patternOrder] = useState(() => shuffleAssessmentChoices(patternLabels));
  const [clueOrder] = useState(() => shuffleAssessmentChoices(waveformClues));
  const [patterns, setPatterns] = useState<DyssynchronyPattern[]>([]);
  const [clues, setClues] = useState<WaveformClue[]>([]);
  const [showChoices, setShowChoices] = useState(false);
  const readyToAssess = session.simulationTimeSeconds >= assessmentObservationSeconds;
  const result = session.dyssynchronyAssessment!;
  const [low, high] = encounter.scenario.dyssynchronyAssessment!.deliveredTidalVolumeL;
  const completeWindow = result.observedEfforts === result.requiredEfforts;

  return <section className="dyssynchrony-encounter simulation-status-panel" aria-labelledby="encounter-status-title">
    <div>
      <span className="section-kicker">{encounter.label}</span>
      <h2 id="encounter-status-title">{recorded ? 'Adjust and verify' : 'Observe and assess'}</h2>
    </div>
    {!recorded ? <>
      <p>{encounter.handover}</p>
      <div className="dyssynchrony-panel-actions">
        <button className="button button-secondary" type="button" aria-expanded={showChoices}
          disabled={!readyToAssess} onClick={() => setShowChoices((open) => !open)}>
          {showChoices ? 'Hide assessment form' : 'Record assessment'}
        </button>
        {!readyToAssess ? <span>Observe the first {assessmentObservationSeconds} seconds before recording your assessment.</span> : null}
      </div>
      {showChoices ? <form className="dyssynchrony-assessment-form" onSubmit={(event) => {
        event.preventDefault();
        if (patterns.length && clues.length) submit(patterns, clues);
      }}>
        <ChoiceList title="Which pattern or patterns do you see?" labels={patternLabels} order={patternOrder} choices={patterns} onToggle={setPatterns} />
        <ChoiceList title="Which waveform findings support your assessment?" labels={waveformClues} order={clueOrder} choices={clues} onToggle={setClues} />
        <button className="button button-start" type="submit" disabled={!patterns.length || !clues.length}>Submit assessment</button>
      </form> : null}
    </> : <>
      <p>Restore one assisted breath per patient effort. Deliver {Math.round(low * 1000)}–{Math.round(high * 1000)} mL per breath without reaching the pressure cutoff. Keep minute ventilation above {encounter.scenario.dyssynchronyAssessment!.minimumInspiredMinuteVentilationLpm}L/min.</p>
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
    compare('Ramp', initial.pressureRiseTimeSeconds, final.pressureRiseTimeSeconds, ' s');
    compare('Inspiratory time max', initial.maximumInspiratorySeconds, final.maximumInspiratorySeconds, ' s');
    compare('Apnoea delay', initial.apneaDelaySeconds, final.apneaDelaySeconds, ' s');
  }
  const oldTrigger = initial?.trigger ?? before.assistControlTrigger;
  const newTrigger = final?.trigger ?? after.assistControlTrigger;
  if (newTrigger?.kind === 'pressure') {
    compare('Trigger sensitivity', oldTrigger?.kind === 'pressure' ? oldTrigger.dropCmH2O : undefined, newTrigger.dropCmH2O, ' cmH₂O');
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

function RecordedWaveforms({ capture, scored }: { capture: SimulationState; scored: boolean }) {
  const breathing = capture.spontaneousBreathing!;
  const log = breathing.dyssynchrony!;
  const window = scored ? capture.dyssynchronyAssessment?.window : undefined;
  const start = window?.start ?? capture.simulationTimeSeconds - WAVEFORM_WINDOW_SECONDS;
  const end = window?.end ?? capture.simulationTimeSeconds;
  return <WaveformPanel waveforms={capture.waveforms} measurements={capture.measurements}
    holdActive={capture.holdActive} holdRequest={capture.holdRequest} autoPeepSafety={capture.autoPeepSafety}
    activeTidalVolumeL={capture.measurements.deliveredTidalVolumeL?.value ?? capture.activeSettings.tidalVolumeL}
    error={null} sandboxMode={false} gasExchangeEnabled={false} assessmentReplay
    replayWindow={window}
    breathingEvents={breathing.events} dyssynchrony={{ ...log, events: log.events.filter((event) => event.timeSeconds >= start && event.timeSeconds <= end) }}
    showBreathingMarkers />;
}

export function DyssynchronyDebrief({ attempt, actions }: { attempt: DyssynchronyAttempt; actions: ReactNode }) {
  const [trace, setTrace] = useState<'before' | 'after'>('before');
  const { encounter, before, after } = attempt;
  const result = after.dyssynchronyAssessment!;
  const findings = verificationFindings(result, encounter.scenario.dyssynchronyAssessment!.minimumInspiredMinuteVentilationLpm);
  const changes = changedSettings(before.activeSettings, after.activeSettings);
  const patternCorrect = matchChoices(attempt.patterns, encounter.patterns);
  const evidenceCorrect = matchChoices(attempt.clues, encounter.clues);
  const assessmentResult = patternCorrect && evidenceCorrect ? 'Correct pattern and supporting evidence'
    : (patternCorrect ? 'Correct pattern' : 'Incorrect pattern') + ' and ' +
      (evidenceCorrect ? 'correct supporting evidence' : 'incorrect supporting evidence');

  return <AssessmentDialog title={encounter.label + ' debrief'} kicker="Encounter review" wide actions={actions}>
    <h3 className="dyssynchrony-review-result">{assessmentResult}</h3>
    <div className="dyssynchrony-review-grid">
      {[
        { title: 'Your answer', patterns: attempt.patterns, clues: attempt.clues },
        { title: 'Correct answer', patterns: encounter.patterns, clues: encounter.clues },
      ].map(({ title, patterns, clues }) => <div className="dyssynchrony-answer" key={title}>
        <h4>{title}</h4>
        <div>
          <p><strong>Pattern</strong></p>
          <ul>{patterns.map((key) => <li key={key}>{patternLabels[key]}</li>)}</ul>
        </div>
        <div>
          <p><strong>Supporting waveform evidence</strong></p>
          <ul>{clues.map((key) => <li key={key}>{waveformClues[key]}</li>)}</ul>
        </div>
      </div>)}
    </div>
    <p className="dyssynchrony-review-explanation">{encounter.explanation}</p>
    <section className="dyssynchrony-correction">
      <h3>Correction</h3>
      <p>{result.passed ? 'Verified across three consecutive patient efforts.' : 'Correction was not verified on the submitted settings.'}</p>
      {result.inspiredMinuteVentilationLpm !== null ? <p>Inspired ventilation · {result.inspiredMinuteVentilationLpm.toFixed(1)} L/min</p> : null}
      {findings.length ? <ul>{findings.map((item) => <li key={item}>{item}</li>)}</ul> : null}
      {changes.length ? <><h3>Settings applied</h3><ul>{changes.map((item) => <li key={item}>{item}</li>)}</ul></> : <p>No ventilator setting changes applied.</p>}
    </section>
    <div className="dyssynchrony-panel-actions dyssynchrony-review-traces" role="group" aria-label="Waveform comparison">
      <button type="button" className="button button-secondary" aria-pressed={trace === 'before'} onClick={() => setTrace('before')}>Before adjustments</button>
      <button type="button" className="button button-secondary" aria-pressed={trace === 'after'} onClick={() => setTrace('after')}>After adjustments</button>
    </div>
    <RecordedWaveforms capture={attempt[trace]} scored={trace === 'after'} />
  </AssessmentDialog>;
}

export function DyssynchronySummary({ attempts, onBack, onRestart }: {
  attempts: readonly DyssynchronyAttempt[]; onBack: () => void; onRestart: () => void;
}) {
  return <AssessmentDialog title="Assessment complete" kicker="Ventilator dyssynchrony" actions={<>
    <button type="button" className="button button-start" onClick={onBack}>Return to scenarios</button>
    <button type="button" className="button button-secondary" onClick={onRestart}>Restart assessment</button>
  </>}>
    <p className="dialog-lead">{attempts.filter(assessmentCorrect).length} of {attempts.length} waveform assessments correct · {attempts.filter(({ after }) => after.dyssynchronyAssessment?.passed).length} of {attempts.length} corrections verified</p>
    <ul className="dyssynchrony-summary">{attempts.map((attempt) => <li key={attempt.encounter.scenario.id}>
      <strong>{attempt.encounter.label}</strong>
      <span>{assessmentCorrect(attempt) ? 'Assessment correct' : 'Assessment needs review'} · {attempt.after.dyssynchronyAssessment?.passed ? 'Correction verified' : 'Correction unverified'}</span>
    </li>)}</ul>
  </AssessmentDialog>;
}
