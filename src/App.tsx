import { useState } from 'react';
import { scenarios } from './scenarios/severeAsthma';
import { ScenarioSelection } from './components/ScenarioSelection';
import { SimulationWorkspace } from './components/SimulationWorkspace';
import { MechanicsLab } from './components/MechanicsLab';
import type { SimulationScenario } from './domain';

export default function App() {
  const [activeScenarioIndex, setActiveScenarioIndex] = useState<number | null>(null);
  const [labOpen, setLabOpen] = useState(false);
  const [labScenario, setLabScenario] = useState<SimulationScenario | null>(null);
  const activeScenario = activeScenarioIndex === null ? null : scenarios[activeScenarioIndex] ?? null;

  if (labOpen) {
    return labScenario ? (
      <SimulationWorkspace key="mechanics-lab" scenario={labScenario} teachingMode onBack={() => setLabScenario(null)}
        hasNextScenario={false} onNextScenario={() => undefined} />
    ) : <MechanicsLab scenario={scenarios[0]} onStart={setLabScenario} onBack={() => setLabOpen(false)} />;
  }

  if (activeScenario === null) {
    return (
      <ScenarioSelection
        scenarios={scenarios}
        onSelect={(scenario) => setActiveScenarioIndex(scenarios.findIndex((item) => item.id === scenario.id))}
        onOpenLab={() => setLabOpen(true)}
      />
    );
  }

  return (
    <SimulationWorkspace
      scenario={activeScenario}
      onBack={() => setActiveScenarioIndex(null)}
      hasNextScenario={activeScenarioIndex !== null && activeScenarioIndex + 1 < scenarios.length}
      onNextScenario={() => setActiveScenarioIndex((index) => index === null ? null : index + 1)}
    />
  );
}
