import { useState } from 'react';
import { severeAsthmaScenario } from './scenarios/severeAsthma';
import { ardsScenario } from './scenarios/ards';
import { sandboxModels, type SandboxModel } from './scenarios/sandboxes';
import { ScenarioSelection } from './components/ScenarioSelection';
import { SimulationWorkspace } from './components/SimulationWorkspace';
import { SandboxBriefing } from './components/SandboxBriefing';
import type { SimulationScenario } from './domain';

const assessedScenarios = [severeAsthmaScenario, ardsScenario];

export default function App() {
  const [activeScenarioIndex, setActiveScenarioIndex] = useState<number | null>(null);
  const [sandboxBriefing, setSandboxBriefing] = useState<SandboxModel | null>(null);
  const [sandboxScenario, setSandboxScenario] = useState<SimulationScenario | null>(null);
  const activeScenario = activeScenarioIndex === null ? null : assessedScenarios[activeScenarioIndex];
  const nextScenario = activeScenarioIndex === null ? null : assessedScenarios[activeScenarioIndex + 1];

  if (sandboxScenario) {
    return <SimulationWorkspace key={sandboxScenario.id} scenario={sandboxScenario} teachingMode
      onBack={() => setSandboxScenario(null)} hasNextScenario={false} onNextScenario={() => undefined} />;
  }
  if (activeScenario) {
    return <SimulationWorkspace key={activeScenario.id} scenario={activeScenario}
      onBack={() => setActiveScenarioIndex(null)} hasNextScenario={Boolean(nextScenario)}
      onNextScenario={() => setActiveScenarioIndex((index) => index === null ? null : index + 1)} />;
  }
  return (
    <>
      <ScenarioSelection scenarios={assessedScenarios} sandboxModels={sandboxModels}
        onSelect={(scenario) => setActiveScenarioIndex(assessedScenarios.indexOf(scenario))}
        onSandbox={setSandboxBriefing} />
      {sandboxBriefing ? <SandboxBriefing key={sandboxBriefing.id} model={sandboxBriefing}
        onStart={(scenario) => { setSandboxBriefing(null); setSandboxScenario(scenario); }}
        onBack={() => setSandboxBriefing(null)} /> : null}
    </>
  );
}
