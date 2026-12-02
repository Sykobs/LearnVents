import { useEffect, useState } from 'react';
import type { SimulationScenario } from '../domain';
import { sandboxModels } from '../scenarios/sandboxes';
import { assessedScenarios, dyssynchronyAssessment } from '../suiteCatalog';
import { libraryPath, scenarioPath, type readSiteRoute } from '../siteRoutes';
import { DyssynchronyAssessmentWorkspace } from './DyssynchronyAssessmentWorkspace';
import { ScenarioSelection } from './ScenarioSelection';
import { SimulationWorkspace } from './SimulationWorkspace';
import { SandboxBriefing } from './SandboxBriefing';

type SuiteRoute = Exclude<ReturnType<typeof readSiteRoute>, { page: 'home' | 'missing' }>;
const goToLibrary = () => window.location.assign(libraryPath);

export default function LearnVents({ route }: { route: SuiteRoute }) {
  const [sandboxScenario, setSandboxScenario] = useState<SimulationScenario | null>(null);
  const assessmentIndex = route.page === 'assessed' ? assessedScenarios.findIndex(({ id }) => id === route.id) : -1;
  const assessment = assessedScenarios[assessmentIndex];
  const next = assessedScenarios[assessmentIndex + 1];
  const model = route.page === 'sandbox' ? sandboxModels.find(({ id }) => id === route.id) : undefined;

  useEffect(() => {
    if (assessment || model) document.title = (assessment ?? model?.scenario)?.title + ' — LearnVents';
    else if (route.page !== 'library') document.title = 'Simulation not found — LearnVents';
  }, [assessment, model, route.page]);

  if (sandboxScenario) {
    return <SimulationWorkspace key={sandboxScenario.id} scenario={sandboxScenario} teachingMode
      onBack={goToLibrary} hasNextScenario={false} onNextScenario={goToLibrary} />;
  }
  if (route.page === 'assessed' && assessment) {
    if (assessment === dyssynchronyAssessment) return <DyssynchronyAssessmentWorkspace onBack={goToLibrary} />;
    return <SimulationWorkspace key={assessment.id} scenario={assessment}
      onBack={goToLibrary} hasNextScenario={Boolean(next)}
      onNextScenario={() => { if (next) window.location.assign(scenarioPath('assessed', next.id)); }} />;
  }
  if (route.page !== 'library' && !model) {
    return <main className="site-message">
      <h1>Simulation not found</h1>
      <a className="button button-start" href={libraryPath}>Back to scenarios</a>
    </main>;
  }
  return <>
    <ScenarioSelection scenarios={assessedScenarios} sandboxModels={sandboxModels} />
    {model ? <SandboxBriefing key={model.id} model={model} onStart={setSandboxScenario} onBack={goToLibrary} /> : null}
  </>;
}
