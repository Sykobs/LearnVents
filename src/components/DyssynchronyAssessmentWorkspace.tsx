import { useState } from 'react';
import { dyssynchronyEncounters } from '../scenarios/dyssynchronyAssessment';
import { DyssynchronyDebrief, DyssynchronySummary, type DyssynchronyAttempt } from './DyssynchronyAssessmentPanels';
import { SimulationWorkspace } from './SimulationWorkspace';

export function DyssynchronyAssessmentWorkspace({ onBack }: { onBack: () => void }) {
  const [index, setIndex] = useState(0);
  const [attempts, setAttempts] = useState<readonly DyssynchronyAttempt[]>([]);
  const [finished, setFinished] = useState(false);
  const encounter = dyssynchronyEncounters[index];
  const current = attempts[index];
  const next = dyssynchronyEncounters[index + 1];

  if (finished) return <DyssynchronySummary attempts={attempts} onBack={onBack}
    onRestart={() => { setIndex(0); setAttempts([]); setFinished(false); }} />;

  if (current) return <DyssynchronyDebrief key={encounter.scenario.id} attempt={current} actions={<>
    {next ? <button type="button" className="button button-start" onClick={() => setIndex(index + 1)}>
      {next.optional ? 'Start the optional mixed challenge' : 'Continue to ' + next.label}
    </button> : null}
    {!next || next.optional ? <button type="button" className={'button ' + (next ? 'button-secondary' : 'button-start')}
      onClick={() => setFinished(true)}>See assessment results</button> : null}
    <button type="button" className="button button-secondary" onClick={onBack}>Back to scenarios</button>
  </>} />;

  return <SimulationWorkspace key={encounter.scenario.id} scenario={encounter.scenario}
    onBack={onBack} hasNextScenario={false} onNextScenario={onBack}
    assessedDyssynchrony={{ encounter,
      onFinish: (attempt) => setAttempts((previous) => previous[index] ? previous : [...previous, attempt]),
      onSkip: encounter.optional ? () => setFinished(true) : undefined,
    }} />;
}
