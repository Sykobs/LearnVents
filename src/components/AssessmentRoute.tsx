import { lazy } from 'react';
import { assessedCases } from '../scenarios/assessedCases';
import { libraryPath, scenarioPath } from '../siteRoutes';
import { assessedCards } from '../suiteCatalog';

const goToLibrary = () => window.location.assign(libraryPath);

const AssessmentWorkspaces = {
  'dyssynchrony-assessment': lazy(async () => {
    const { DyssynchronyAssessmentWorkspace } = await import('./DyssynchronyAssessmentWorkspace');
    return { default: () => <DyssynchronyAssessmentWorkspace onBack={goToLibrary} /> };
  }),
  'haemodynamic-deterioration': loadAssessment('haemodynamic-deterioration'),
  ards: loadAssessment('ards'),
  'severe-asthma': loadAssessment('severe-asthma'),
};

function loadAssessment(id: Exclude<keyof typeof assessedCases, 'dyssynchrony-assessment'>) {
  return lazy(async () => {
    const [scenario, { SimulationWorkspace }] = await Promise.all([assessedCases[id](), import('./SimulationWorkspace')]);
    const next = assessedCards[assessedCards.findIndex((card) => card.id === id) + 1];
    return { default: () => <SimulationWorkspace assessed scenario={scenario} onBack={goToLibrary} hasNextScenario={Boolean(next)}
      onNextScenario={() => { if (next) window.location.assign(scenarioPath('assessed', next.id)); }} /> };
  });
}

export default function AssessmentRoute({ id }: { id: string }) {
  const Workspace = AssessmentWorkspaces[id as keyof typeof AssessmentWorkspaces];
  return <Workspace />;
}
