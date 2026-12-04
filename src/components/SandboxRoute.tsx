import { lazy, useState } from 'react';
import type { SimulationScenario } from '../domain';
import { sandboxModels } from '../scenarios/sandboxes';
import { libraryPath } from '../siteRoutes';
import { SandboxBriefing } from './SandboxBriefing';
import { ScenarioSelection } from './ScenarioSelection';

const SimulationWorkspace = lazy(async () => ({ default: (await import('./SimulationWorkspace')).SimulationWorkspace }));
const goToLibrary = () => window.location.assign(libraryPath);

export default function SandboxRoute({ id }: { id: string }) {
  const [scenario, setScenario] = useState<SimulationScenario | null>(null);
  const model = sandboxModels.find((entry) => entry.id === id)!;
  if (scenario) return <SimulationWorkspace scenario={scenario} teachingMode
    onBack={goToLibrary} hasNextScenario={false} onNextScenario={goToLibrary} />;
  return <><ScenarioSelection /><SandboxBriefing model={model} onStart={setScenario} onBack={goToLibrary} /></>;
}
