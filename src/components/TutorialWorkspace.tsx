import { useEffect, useRef, useState } from 'react';
import { calculateInspiratoryExpiratoryRatio } from '../engine/volumeControl';
import { tutorials, type TutorialDefinition, type TutorialEvidence } from '../scenarios/tutorials';
import { libraryPath } from '../siteRoutes';
import { tutorialCards } from '../suiteCatalog';
import { CapnographyEvidence } from './CapnographyEvidence';
import { WaveformPanel } from './WaveformPanel';

interface CompletedStep {
  step: string;
  choice: string;
}

const timingRows: readonly [string, string, (sample: TutorialEvidence) => number | undefined][] = [
  ['Set respiratory rate', '/min', ({ activeSettings }) => activeSettings.respiratoryRateBpm],
  ['Cycle time', 's', ({ timing }) => timing?.cycleTimeSeconds],
  ['Inspiratory time', 's', ({ timing }) => timing && timing.cycleTimeSeconds - timing.expiratoryTimeSeconds],
  ['Expiratory time', 's', ({ timing }) => timing?.expiratoryTimeSeconds],
];

function readProgress(key: string, version: number): CompletedStep[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    return saved?.version === version && Array.isArray(saved.completed) ? saved.completed : [];
  } catch {
    return [];
  }
}

function saveProgress(key: string, version: number, completed: readonly CompletedStep[]) {
  try { localStorage.setItem(key, JSON.stringify({ version, completed })); } catch { /* The lesson can run without storage. */ }
}

function replay(definition: TutorialDefinition, variant: string, key: string) {
  const session = definition.start(variant);
  const steps = definition.steps(variant);
  const completed: CompletedStep[] = [];
  const feedback: string[] = [];
  for (const saved of readProgress(key, definition.version)) {
    const step = steps[completed.length];
    if (!saved || !step || step.id !== saved.step || !step.choices.some(({ id }) => id === saved.choice)) break;
    const result = step.run(session, saved.choice);
    if (!result.complete) break;
    completed.push(saved);
    feedback.push(result.feedback);
  }
  return { session, completed, feedback };
}

function Evidence({ evidence }: { evidence: readonly TutorialEvidence[] }) {
  const [visible, setVisible] = useState<number | null>(null);
  if (!evidence.length) return null;
  const shownIndex = visible ?? evidence.length - 1;
  const shown = evidence[shownIndex];
  const value = (reading: number | undefined, scale = 1) =>
    reading === undefined ? '—' : (reading * scale).toFixed(scale === 1 ? 1 : 0);
  const controls = evidence.length > 1 ? <div className="tutorial-actions" role="group" aria-label="Choose a recording">
    {evidence.map(({ label }, index) => <button key={label} type="button" className="button button-secondary"
      aria-pressed={shownIndex === index} onClick={() => setVisible(index)}>{label}</button>)}
  </div> : null;

  if (shown.capnogram) return <section className="tutorial-evidence" aria-labelledby="tutorial-evidence-title">
    <h2 id="tutorial-evidence-title">Recorded evidence</h2>
    {controls}
    <CapnographyEvidence key={shownIndex} recording={shown} />
  </section>;

  return <section className="tutorial-evidence" aria-labelledby="tutorial-evidence-title">
    <h2 id="tutorial-evidence-title">Recorded evidence</h2>
    <div className="tutorial-evidence-scroll">
      <table className="abg-results">
        <thead><tr><th scope="col">Measurement</th>{evidence.map(({ label }) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {evidence.every(({ activeSettings }) => activeSettings.ventilation?.mode !== 'PCV') ?
            <tr><th scope="row">Set peak flow <small>L/min</small></th>{evidence.map(({ label, activeSettings }) =>
              <td key={label}>{Math.round(activeSettings.inspiratoryFlowLps * 60)}</td>)}</tr> : null}
          {evidence.some(({ measurements }) => measurements.totalPeepCmH2O) ?
            <tr><th scope="row">Set PEEP <small>cmH₂O</small></th>{evidence.map(({ label, activeSettings }) =>
              <td key={label}>{activeSettings.peepCmH2O}</td>)}</tr> : null}
          {evidence.some(({ timing }) => timing) ? <>
            {timingRows.map(([name, unit, read]) => <tr key={name}><th scope="row">{name} <small>{unit}</small></th>
              {evidence.map((sample) => <td key={sample.label}>{read(sample)?.toFixed(unit === 's' ? 2 : 0) ?? '-'}</td>)}</tr>)}
            <tr><th scope="row">I:E</th>{evidence.map(({ label, activeSettings }) =>
              <td key={label}>1:{calculateInspiratoryExpiratoryRatio(activeSettings).toFixed(1)}</td>)}</tr>
          </> : null}
          {([
            ['Peak airway pressure', 'cmH₂O', 'peakInspiratoryPressureCmH2O', 1],
            ['Plateau pressure', 'cmH₂O', 'plateauPressureCmH2O', 1],
            ['Total PEEP', 'cmH₂O', 'totalPeepCmH2O', 1],
            ['Auto-PEEP', 'cmH₂O', 'autoPeepCmH2O', 1],
            ['Driving pressure', 'cmH₂O', 'drivingPressureCmH2O', 1],
            ['Inspired Vt', 'mL', 'deliveredTidalVolumeL', 1000],
            ['Expired Vt', 'mL', 'exhaledTidalVolumeL', 1000],
            ['Inspired − expired Vt', 'mL', 'deliveredMinusExpiredTidalVolumeL', 1000],
            ['End-expiratory lung volume change (modelled)', 'mL', 'endExpiratoryVolumeChangeL', 1000],
          ] as const).filter(([, , metric]) => evidence.some(({ measurements }) => measurements[metric])).map(([label, unit, metric, scale]) =>
            <tr key={metric}><th scope="row">{label} <small>{unit}</small></th>
              {evidence.map((sample) => <td key={sample.label}>{value(sample.measurements[metric]?.value, scale)}</td>)}</tr>)}
          {evidence.some(({ trappedVolumeL }) => trappedVolumeL !== undefined) ?
            <tr><th scope="row">Trapped volume (modelled) <small>mL</small></th>{evidence.map(({ label, trappedVolumeL }) =>
              <td key={label}>{value(trappedVolumeL, 1000)}</td>)}</tr> : null}
        </tbody>
      </table>
    </div>
    {controls}
    <WaveformPanel key={shownIndex + '-' + shown.simulationTimeSeconds} waveforms={shown.waveforms} measurements={shown.measurements} autoPeepSafety={shown.autoPeepSafety}
      holdActive={null} holdRequest={null} activeTidalVolumeL={shown.activeSettings.tidalVolumeL}
      error={null} sandboxMode gasExchangeEnabled={false} assessmentReplay
      replayWindow={shown.fromSeconds === undefined ? undefined : { start: shown.fromSeconds, end: shown.simulationTimeSeconds }} />
  </section>;
}

function Lesson({ id, definition, variant, onReset }: {
  id: string; definition: TutorialDefinition; variant: string; onReset: () => void;
}) {
  const storageKey = 'learnvents:tutorial:' + id + ':' + variant;
  const [saved] = useState(() => replay(definition, variant, storageKey));
  const [completed, setCompleted] = useState(saved.completed);
  const [feedback, setFeedback] = useState(saved.feedback);
  const [stepIndex, setStepIndex] = useState(saved.completed.length);
  const [attempt, setAttempt] = useState('');
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const steps = definition.steps(variant);
  const step = steps[stepIndex];
  const stepComplete = stepIndex < completed.length;
  const capnography = Boolean(saved.session.evidence[0]?.capnogram);
  const evidence = step?.recording === undefined ? saved.session.evidence : saved.session.evidence.slice(0, step.recording + 1);
  useEffect(() => { stepHeading.current?.focus({ preventScroll: true }); }, [stepIndex]);
  const act = (choice: string) => {
    const result = step.run(saved.session, choice);
    setAttempt(result.feedback);
    if (!result.complete) return;
    const next = [...completed, { step: step.id, choice }];
    setFeedback([...feedback, result.feedback]);
    setCompleted(next);
    saveProgress(storageKey, definition.version, next);
  };

  const checklist = <ol className="tutorial-steps">
    {steps.map(({ id: stepId, title }, index) => <li key={stepId} aria-current={index === stepIndex ? 'step' : undefined}>
      <span>{index < completed.length ? '✓ ' : ''}{title}</span>
      {index < stepIndex && feedback[index] ? <p>{feedback[index]}</p> : null}
    </li>)}
  </ol>;
  const recordedEvidence = <Evidence key={step?.recording ?? 'default'} evidence={evidence} />;

  return <div className={capnography ? 'tutorial-grid capnography-quiz' : 'tutorial-grid'}>
    {capnography && recordedEvidence}
    <section className="tutorial-instructions" aria-label="Tutorial steps">
      {capnography ? <p className="capnography-quiz-progress">{step ? `Question ${stepIndex + 1} of ${steps.length}` : `${completed.length} of ${steps.length} complete`}</p> : checklist}
      {step ? <div className="tutorial-current" key={step.id}>
        <h2 ref={stepHeading} tabIndex={-1}>{step.title}</h2>
        <p>{step.prompt}</p>
        {capnography && <a className="capnography-quiz-jump" href="#tutorial-evidence-title">View recording</a>}
        <div className="tutorial-actions">
          {stepComplete ? <button type="button" className="button button-start" onClick={() => { setStepIndex(stepIndex + 1); setAttempt(''); }}>
            {stepIndex + 1 === steps.length ? 'Finish tutorial' : 'Continue'}
          </button> : step.choices.map(({ id: choice, label }) => <button key={choice} type="button" className="button button-secondary"
            onClick={() => act(choice)}>{label}</button>)}
        </div>
        <p role="status" className="tutorial-feedback">{attempt}</p>
        {!stepComplete ? <details><summary>Hint</summary><p>{step.hint}</p></details> : null}
      </div> : <div className="tutorial-current">
        <h2 ref={stepHeading} tabIndex={-1}>Tutorial complete</h2><p>{definition.takeaway}</p>
      </div>}
      {capnography && <details className="capnography-quiz-review"><summary>Review questions and feedback</summary>{checklist}</details>}
      <div className="tutorial-actions">
        <button type="button" className="button button-secondary" onClick={() => {
          saveProgress(storageKey, definition.version, []);
          onReset();
        }}>Restart tutorial</button>
        <a className="button button-secondary" href={libraryPath}>Return to menu</a>
      </div>
    </section>
    {!capnography && recordedEvidence}
  </div>;
}

export default function TutorialWorkspace({ id }: { id: string }) {
  const card = tutorialCards.find((entry) => entry.id === id)!;
  const definition = tutorials[card.id];
  const variantKey = 'learnvents:tutorial-patient:' + id;
  const [variant, setVariant] = useState(() => {
    try {
      const saved = localStorage.getItem(variantKey);
      if (saved && definition.variants.some((entry) => entry.id === saved)) return saved;
    } catch { /* Fall back to the first patient. */ }
    return definition.variants[0].id;
  });
  const [reset, setReset] = useState(0);
  return <main className="app-shell">
    <header className="topbar"><a className="brand" href={libraryPath}>← LearnVents</a></header>
    <div className="tutorial-shell">
      <h1>{card.title}</h1><p className="tutorial-description">{card.description}</p>
      {definition.variants.length > 1 ? <div className="tutorial-actions" role="group" aria-label="Choose a patient">
        {definition.variants.map(({ id, label }) => <button key={id} type="button" className="button button-secondary"
          aria-pressed={id === variant} onClick={() => {
            try { localStorage.setItem(variantKey, id); } catch { /* Storage is optional. */ }
            setVariant(id);
          }}>{label}</button>)}
      </div> : null}
      <Lesson key={variant + ':' + reset} id={id} definition={definition} variant={variant} onReset={() => setReset(reset + 1)} />
    </div>
  </main>;
}
