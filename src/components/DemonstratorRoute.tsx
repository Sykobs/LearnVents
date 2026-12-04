import { useState } from 'react';
import type { SimulationState } from '../domain';
import { createDemonstrator, demonstratorPreset, type DemonstratorConfiguration } from '../scenarios/demonstrator';
import { libraryPath } from '../siteRoutes';
import { demonstratorCard } from '../suiteCatalog';
import { PatientMechanicsPanel } from './PatientMechanicsPanel';
import { ScenarioSelection } from './ScenarioSelection';
import { SimulationDialog } from './SimulationDialog';
import { SimulationWorkspace } from './SimulationWorkspace';
import './demonstrator.css';

const back = () => window.location.assign(libraryPath);

export default function DemonstratorRoute() {
  const [model, setModel] = useState(() => {
    const configuration = demonstratorPreset();
    return { configuration, ...createDemonstrator(configuration), revision: 0 };
  });
  const [draft, setDraft] = useState(model.configuration);
  const [opened, setOpened] = useState(false);
  const [briefing, setBriefing] = useState(true);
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
  return <>
    {opened ? <SimulationWorkspace key={model.revision} scenario={model.scenario} teachingMode
      onBack={back} hasNextScenario={false} onNextScenario={back} demonstrator={{
        engine: model.engine,
        openBriefing: () => setBriefing(true),
        renderPatientControls: ({ session, effort }) => <PatientMechanicsPanel configuration={draft}
          effort={effort} dirty={draft !== model.configuration} running={session.status === 'running'} error={error} notice={notice}
          onChange={(changes) => revise((current) => ({ ...current, ...changes }))}
          onPreset={(id) => revise(() => demonstratorPreset(id))}
          onApply={() => applyPatient(session)} />,
      }} /> : <ScenarioSelection />}
    {briefing ? <SimulationDialog className="briefing-dialog" titleId="demonstrator-briefing-title">
      <div className="dialog-body">
        <h2 id="demonstrator-briefing-title" tabIndex={-1}>{demonstratorCard.title}</h2>
        <p className="dialog-lead">Use this model to teach how a patient and ventilator interact. Set up an example, ask learners what they expect to see, then compare their predictions with the waveforms and patient monitor.</p>
        <ol className="demonstrator-briefing-steps">
          <li><strong>Build the patient.</strong> Load a preset or edit the lung regions, chest wall, gas exchange, circulation and circuit. Apply the setup to start a fresh run at the selected ventilator settings.</li>
          <li><strong>Run a demonstration.</strong> Start the simulation, adjust the ventilator or patient effort live, and use inspiratory or expiratory holds to examine pressure. Pause whenever you want to discuss a trace.</li>
          <li><strong>Compare the response.</strong> Use the ventilator view for pressure, flow and volume. Check the patient monitor for oxygenation, CO₂ and circulation. Draw an ABG when the setup supports it.</li>
        </ol>
        <p>Ventilator alarms and the pressure cutoff remain active. There are no assessed objectives or automatic case outcomes.</p>
      </div>
      <div className="dialog-footer briefing-actions">
        <button type="button" className="button button-start" onClick={() => {
          setOpened(true);
          setBriefing(false);
        }}>{opened ? 'Return to demonstration' : 'Open demonstrator'}</button>
        {!opened ? <button type="button" className="button button-secondary" onClick={back}>Back to LearnVents</button> : null}
      </div>
    </SimulationDialog> : null}
  </>;
}
