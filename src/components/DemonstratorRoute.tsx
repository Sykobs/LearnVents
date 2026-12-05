import { useTour } from './tourContext';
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
  const tour = useTour();
  const windows = useSandboxWindows();
  const [model, setModel] = useState(() => {
    const configuration = demonstratorPreset(tour ? 'healthy' : undefined);
    if (tour?.chapter === 'fault') {
      configuration.faultsEnabled = true;
      configuration.faults = { ...configuration.faults, connected: false };
    }
    const initial = createDemonstrator(configuration);
    if (tour && !['clock', 'patient', 'windows'].includes(tour.chapter)) initial.engine.start();
    return { configuration, ...initial, revision: 0 };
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
      tour?.report('apply');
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
          onChange={(changes) => { revise((current) => ({ ...current, ...changes })); if (changes.regions) tour?.report('region-edit'); }}
          onPreset={(id) => { revise(() => demonstratorPreset(id)); tour?.report('preset'); }}
          onApply={() => applyPatient(session)} />,
      }} />;
}
