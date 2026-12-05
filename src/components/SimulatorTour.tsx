import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { credit, explore } from '../scenarios/tourProgress';
import { chapters, parseCompleted, tourKey, type Chapter, type Reporter } from '../scenarios/simulatorTour';
import { demonstratorPath, libraryPath, type ScenarioSuite } from '../siteRoutes';
import type { CatalogueCard } from '../suiteCatalog';
import DemonstratorRoute from './DemonstratorRoute';
import { ScenarioSelection } from './ScenarioSelection';
import { SimulationDialog } from './SimulationDialog';
import { TourContext } from './tourContext';
import './tour.css';

const BriefingPractice = lazy(async () => {
  const { assessedCases } = await import('../scenarios/assessedCases');
  const { SimulationWorkspace } = await import('./SimulationWorkspace');
  const scenario = await assessedCases.ards();
  return { default: ({ leave }: { leave: () => void }) => <SimulationWorkspace scenario={scenario} assessed teachingMode onBack={leave} hasNextScenario={false} onNextScenario={leave} /> };
});

const workflow = (suite: ScenarioSuite, id: string) => {
  if (suite === 'tutorial') return 'Follow the step prompts, make a prediction or select evidence, then use the recorded result to explain your answer. Feedback lets you revisit your reasoning. Quiz progress can resume in this browser.';
  if (suite === 'sandbox') return id === 'demonstrator'
    ? 'The Demonstrator opens directly into the configurable workspace used in this tour. Build a patient and run your own comparisons.'
    : 'Read the model briefing and choose from the setup options offered for this model. Start an unscored run, then vary one setting and observe the response.';
  const specific = id === 'dyssynchrony-assessment'
    ? 'At each bed, observe the recording, identify the pattern and supporting evidence, then adjust settings and verify the response. The debrief compares your answers and the before and after traces.'
    : id === 'haemodynamic-deterioration'
    ? 'Use the handover, bedside assessments and Call ICU team action. Findings appear newest first. Review the timing of your actions in the debrief.'
    : id === 'ards' ? 'Track the case objectives across ventilation, oxygenation and perfusion. Holds and timed ABGs help verify your changes.'
    : 'Use the objectives and flow trace to follow expiration. Check your changes with measurements and review the outcome feedback.';
  return 'Begin from the briefing. View simulation briefing pauses a run for review. Reset starts a fresh attempt. ' + specific;
};

function MenuPractice({ report }: { report: Reporter }) {
  const [preview, setPreview] = useState<{ suite: ScenarioSuite; card: CatalogueCard }>();
  return <>
    <ScenarioSelection preview={(suite, card) => setPreview({ suite, card })} filtered={() => report('filter')} />
    {preview && <SimulationDialog titleId="preview-name" className="tour-preview">
      <small>Workflow preview</small>
      <h2 id="preview-name" tabIndex={-1}>{preview.card.title}</h2>
      <p>{workflow(preview.suite, preview.card.id)}</p>
      <button className="button button-start" onClick={() => { report(preview.suite); setPreview(undefined); }}>Back to practice menu</button>
    </SimulationDialog>}
  </>;
}

function Practice({ chapter, index, finish, leave, retry, next }: {
  chapter: Chapter; index: number; finish: (id: string) => void; leave: () => void; retry: () => void; next: () => void;
}) {
  const [events, setEvents] = useState<string[]>([]);
  const [answer, setAnswer] = useState<number>();
  const [help, setHelp] = useState('');
  const [folded, setFolded] = useState(false);
  const guide = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const report = useCallback<Reporter>((event) => {
    if (chapter.tasks.some(task => task[0] === event)) setEvents(old => credit(chapter, old, event));
  }, [chapter]);
  const context = useMemo(() => ({ chapter: chapter.id, report }), [chapter, report]);
  const task = chapter.tasks.find(t => !events.includes(t[0]));
  const check = chapter.check;
  const done = !task && (!check || answer === check[3]);
  const count = chapter.tasks.length + (check ? 1 : 0);
  const target = task?.[1] ?? (!done && check ? check[0] : '');
  const prompt = task ? task[2] : done ? 'Chapter complete' : check![1];
  const hint = task ? task[3] : done ? check?.[4] ?? 'You can keep exploring or move on to the next chapter.' : 'Check the display, then choose an answer.';
  useEffect(() => { if (done) finish(chapter.id); }, [done, finish, chapter]);
  useEffect(() => { setHelp(''); }, [prompt]);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    const resize = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--tour-offset', ((guide.current?.offsetHeight ?? 0) + 16) + 'px');
    });
    if (guide.current) resize.observe(guide.current);
    return () => { resize.disconnect(); document.documentElement.style.removeProperty('--tour-offset'); };
  }, []);
  const locate = () => {
    if (!target) return;
    setHelp('');
    let el = area.current?.querySelector<HTMLElement>(target);
    if (!el && ['single', 'pair'].includes(task?.[0] ?? '')) el = area.current?.querySelector('.equipment-alarm-panel');
    if (!el) {
      const panel = target.startsWith('[data-setting') ? 'controls' : chapter.id === 'patient' || task?.[0] === 'effort' ? 'patient'
        : chapter.id === 'monitor' ? 'monitor' : ['delivery', 'interaction', 'backup'].includes(chapter.id) && task?.[0] !== 'markers' ? 'controls' : 'ventilator';
      const launcher = area.current?.querySelector<HTMLElement>('[data-panel="' + panel + '"]');
      const show = launcher?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
      if (show) flushSync(() => show.click());
      el = area.current?.querySelector<HTMLElement>(target);
      if (!el) {
        el = launcher;
        setHelp('If the panel is detached, choose Return here. Check the mode or restart this chapter if the control is unavailable.');
      }
    }
    if (!el) return;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS' && el.tagName !== 'SUMMARY') (parent as HTMLDetailsElement).open = true;
    }
    if (!el.matches('summary,button,input,select,a,[tabindex]')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start' });
  };
  const last = index === chapters.length - 1;
  return <div className="tour-run">
    <aside className="tour-guide" aria-label="Simulator tour" ref={guide}>
      <div className="tour-guide-inner">
        <div className="tour-meta">
          <h2 ref={title} tabIndex={-1}><small>Practice {index + 1}/{chapters.length}</small> {chapter.title}</h2>
          <button aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? 'Expand guide' : 'Collapse guide'}</button>
          <button onClick={leave}>Chapters</button>
          <a href={libraryPath}>Exit tour</a>
        </div>
        <div className="tour-instruction" role="status" aria-atomic="true">
          <strong>{!done && <small>{events.length + 1}/{count} · </small>}{prompt}</strong>
          {!folded && <p>{hint}</p>}
        </div>
        {!folded && !task && !done && check && <div className="tour-answers">
          {check[2].map((choice, i) => <button key={choice} onClick={() => {
            setAnswer(i);
            if (i === check[3]) title.current?.focus({ preventScroll: true });
          }}>{choice}</button>)}
          {answer !== undefined && <span role="status">Take another look at the display and try again.</span>}
        </div>}
        <div className="tour-actions">
          {target && <button className="tour-primary" onClick={locate}>Show me where</button>}
          {done && <button className="tour-primary" onClick={next}>{last ? 'Review progress' : 'Next chapter'}</button>}
          {!folded && <button onClick={retry}>Restart chapter</button>}
          {!done && !folded && <button onClick={next}>Skip chapter</button>}
        </div>
        {!folded && <details className="tour-checklist">
          <summary>Chapter checklist{explore[chapter.id] ? ' and further practice' : ''}</summary>
          <ol>{chapter.tasks.map(([id,, instruction]) => <li key={id}>{events.includes(id) ? '✓ Done · ' : ''}{instruction}</li>)}
            {check && <li>{done ? '✓ Done · ' : ''}{check[1]}</li>}
          </ol>
          {explore[chapter.id] && <p><strong>Try after completing this chapter. </strong>{explore[chapter.id]}</p>}
        </details>}
        {help && !folded && <p role="status">{help}</p>}
      </div>
    </aside>
    {target && <style>{'.tour-practice ' + target + '{outline:2px solid #60dec8;outline-offset:4px}'}</style>}
    <div className="tour-practice" ref={area}><TourContext.Provider value={context}>
      {chapter.id === 'catalogue' ? <MenuPractice report={report} /> : chapter.id === 'briefing' ? <Suspense fallback={<p role="status">Opening practice case…</p>}><BriefingPractice leave={leave} /></Suspense> : <DemonstratorRoute />}
    </TourContext.Provider></div>
  </div>;
}

export default function SimulatorTour() {
  const [completed, setCompleted] = useState(() => {
    try { return parseCompleted(localStorage.getItem(tourKey)); } catch { return []; }
  });
  const [saved, setSaved] = useState(true);
  const [index, setIndex] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    try { localStorage.setItem(tourKey, JSON.stringify(completed)); setSaved(true); } catch { setSaved(false); }
  }, [completed]);
  useEffect(() => { if (index === null) { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); } }, [index]);
  const finish = useCallback((id: string) => setCompleted(old => old.includes(id) ? old : [...old, id]), []);
  const first = chapters.findIndex(c => !completed.includes(c.id));
  const leave = () => setIndex(null);
  if (index !== null) return <Practice key={index + '-' + revision} chapter={chapters[index]} index={index} finish={finish}
    leave={leave} retry={() => setRevision(r => r + 1)} next={() => index + 1 === chapters.length ? leave() : setIndex(index + 1)} />;
  return <main className="tour-home">
    <a href={libraryPath}>← LearnVents menu</a>
    <header>
      <small>LearnVents / Guided practice</small>
      <h1 ref={heading} tabIndex={-1}>{first < 0 ? 'Simulator tour complete' : 'Get to know the simulator'}</h1>
      <p>{first < 0 ? 'You’ve practised every chapter. Open the Demonstrator to build your own patient, or choose a quiz or simulation from the menu.'
        : 'Practise with the real controls on an unscored patient. Work through the chapters in order or pick a feature you want to try.'}</p>
      {first >= 0 ? <button className="tour-primary" onClick={() => setIndex(first)}>{completed.length ? 'Continue tour' : 'Start tour'} →</button>
        : <a className="tour-primary" href={demonstratorPath}>Open Demonstrator Model →</a>}
      {completed.length > 0 && <button onClick={() => { setCompleted([]); setIndex(0); }}>Restart tour</button>}
    </header>
    <div className="tour-progress"><h2>Practice chapters</h2><span>{completed.length} of {chapters.length} complete</span></div>
    <progress aria-label="Completed chapters" value={completed.length} max={chapters.length} />
    <p>{saved ? 'Completed chapters are saved in this browser.' : 'Progress is available during this visit only.'} Each chapter starts fresh. Use “Show me where” to find a control.</p>
    <ol>{chapters.map((chapter, i) => <li key={chapter.id}>
      <button onClick={() => setIndex(i)}>
        <small>{String(i + 1).padStart(2, '0')} / {completed.includes(chapter.id) ? '✓ Complete' : chapter.id === 'catalogue' ? 'Menu practice' : 'Practice patient'}</small>
        <strong>{chapter.title}</strong><span>{chapter.summary}</span>
      </button>
    </li>)}</ol>
  </main>;
}
