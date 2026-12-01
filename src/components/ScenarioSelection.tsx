import { useEffect, useRef, useState } from 'react';
import type { SimulationScenario } from '../domain';
import type { SandboxModel } from '../scenarios/sandboxes';
import brandIcon from '../assets/learnvents.svg';

interface Props {
  scenarios: readonly SimulationScenario[];
  sandboxModels: readonly SandboxModel[];
  onSelect: (scenario: SimulationScenario) => void;
  onSandbox: (model: SandboxModel) => void;
}

interface Card {
  id: string;
  scenario: SimulationScenario;
  description: string;
  open: () => void;
}

function ScenarioLadder({ title, cards, sandbox }: { title: string; cards: readonly Card[]; sandbox?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const titleId = sandbox ? 'sandbox-simulations-title' : 'assessed-simulations-title';
  const updateFades = () => {
    const current = list.current;
    if (!current) return;
    const top = current.scrollTop > 1;
    const bottom = current.scrollHeight - current.clientHeight - current.scrollTop > 1;
    setEdges((previous) => previous.top === top && previous.bottom === bottom ? previous : { top, bottom });
  };
  useEffect(() => {
    if (!list.current) return;
    const observer = new ResizeObserver(updateFades);
    observer.observe(list.current);
    updateFades();
    return () => observer.disconnect();
  }, []);
  return (
    <section className="scenario-ladder" aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      <div className="scenario-ladder-window" data-fade-top={edges.top} data-fade-bottom={edges.bottom}>
        <ul ref={list} className="scenario-ladder-list" onScroll={updateFades} tabIndex={0} aria-labelledby={titleId}>
          {cards.map(({ id, scenario, description, open }) => (
            <li key={id}>
              <button type="button" className="scenario-card" onClick={open}>
                <svg className="scenario-card-trace" viewBox="0 0 92 52" fill="none" aria-hidden="true">
                  <path d="M4 28h84" className="scenario-trace-axis scenario-trace-baseline" />
                  <path className="scenario-trace-line" d={scenario.id.includes('asthma')
                    ? 'M4 32h12C20 31 21 9 28 9s15 8 25 19c2 3 1 14 4 14 9-4 19-8 31-9'
                    : 'M4 28h12c4 0 5-17 12-17h17c4 0 5 17 9 17l3 12c6-6 17-11 31-12'} />
                </svg>
                <span className="scenario-card-copy">
                  <span className="scenario-card-meta">{sandbox ? scenario.subtitle.split(' · ')[0] : scenario.level + ' · ' + scenario.durationLabel}</span>
                  <strong>{scenario.title}</strong>
                  <span className="scenario-card-description">{description}</span>
                </span>
                <span className="arrow-circle" aria-hidden="true">↗</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function ScenarioSelection({ scenarios, sandboxModels, onSelect, onSandbox }: Props) {
  return (
    <main className="selection-shell scenario-selection">
      <header className="topbar selection-topbar">
        <a className="brand" href="#home" aria-label="LearnVents home">
          <img className="brand-mark" src={brandIcon} alt="" />
          <span>LearnVents</span>
        </a>
        <div className="topbar-right"><span className="learning-badge"><span /> Learning mode</span></div>
      </header>
      <div className="selection-content">
        <h1>Choose a simulation</h1>
        <div className="scenario-ladders">
          <ScenarioLadder title="Assessed Simulations" cards={scenarios.map((scenario) =>
            ({ id: scenario.id, scenario, description: scenario.learningObjectives[0], open: () => onSelect(scenario) }))} />
          <ScenarioLadder title="Sandbox Simulations" sandbox cards={sandboxModels.map((model) =>
            ({ id: model.id, scenario: model.scenario, description: model.description, open: () => onSandbox(model) }))} />
        </div>
      </div>
    </main>
  );
}
