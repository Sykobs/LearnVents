import { useState } from 'react';
import type { SimulationState } from '../domain';
import { createDemonstrator, demonstratorPreset, type DemonstratorConfiguration } from '../scenarios/demonstrator';
import { libraryPath } from '../siteRoutes';
import { PatientMechanicsPanel } from './PatientMechanicsPanel';
import { useSandboxWindows } from './SandboxWindows';
import { SimulationWorkspace } from './SimulationWorkspace';
import './demonstrator.css';

const back = () => window.location.assign(libraryPath);

export default function DemonstratorRoute() {
  const windows = useSandboxWindows();
  const [model, setModel] = useState(() => {
    const configuration = demonstratorPreset();
    return { configuration, ...createDemonstrator(configuration), revision: 0 };
  });
  const [draft, setDraft] = useState(model.configuration);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const revise = (edit: (draft: DemonstratorConfiguration) => DemonstratorConfiguration) => {
    setDraft(edit);
    setError(null);
    setNotice('');
  };
  const applyPatient = (session: SimulationState) => {
    try {
      const next = createDemonstrator(draft, session.settings, session.spontaneousBreathing?.settings);
      const running = session.status === 'running';
      if (running) next.engine.start();
      setModel({ configuration: draft, ...next, revision: model.revision + 1 });
      setError(null);
      setNotice(running ? 'Patient setup applied. The simulation restarted.' : 'Patient setup applied. Start the simulation when ready.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The simulator could not apply this patient setup.');
    }
  };
  return <SimulationWorkspace key={model.revision} scenario={model.scenario} teachingMode
      onBack={back} hasNextScenario={false} onNextScenario={back} demonstrator={{
        engine: model.engine,
        windows,
        renderPatientControls: ({ session, effort }) => <PatientMechanicsPanel configuration={draft}
          effort={effort} dirty={draft !== model.configuration} running={session.status === 'running'} error={error} notice={notice}
          onChange={(changes) => revise((current) => ({ ...current, ...changes }))}
          onPreset={(id) => revise(() => demonstratorPreset(id))}
          onApply={() => applyPatient(session)} />,
      }} />;
}
