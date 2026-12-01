import type { SimulationScenario } from '../domain';
import brandIcon from '../assets/learnvents.svg';

interface Props {
  scenarios: SimulationScenario[];
  onSelect: (scenario: SimulationScenario) => void;
  onOpenLab: () => void;
}

export function ScenarioSelection({ scenarios, onSelect, onOpenLab }: Props) {
  return (
    <main className="selection-shell scenario-selection">
      <header className="topbar selection-topbar">
        <a className="brand" href="#home" aria-label="LearnVents home">
          <img className="brand-mark" src={brandIcon} alt="" />
          <span>LearnVents</span>
        </a>
        <div className="topbar-right"><span className="learning-badge"><span /> Learning mode</span></div>
      </header>

      <section className="selection-content">
        <div className="eyebrow">ICU ventilator simulator</div>
        <h1>Choose a scenario</h1>

        <div className="scenario-grid">
          {scenarios.map((scenario) => (
            <button
              className="scenario-card"
              key={scenario.id}
              onClick={() => onSelect(scenario)}
              type="button"
            >
              <div className="scenario-art" aria-hidden="true">
                <svg className="scenario-trace" viewBox="0 0 320 128" fill="none" focusable="false">
                  <path className="scenario-trace-axis" d="M16 8v104h288" />
                  <path className="scenario-trace-axis scenario-trace-baseline" d="M16 64h288" />
                  <path className="scenario-trace-line" d="M16 74H39C54 74 54 22 75 22C96 22 112 40 139 64C144 69 143 105 152 105C182 84 230 76 304 73" />
                </svg>
              </div>
              <div className="scenario-card-copy">
                <div className="scenario-card-meta"><span className="status-dot" /> CASE STUDY <span className="meta-spacer" /> {scenario.durationLabel}</div>
                <div className="scenario-title-row"><h2>{scenario.title}</h2><span className="arrow-circle" aria-hidden="true">↗</span></div>
                <p>{scenario.subtitle}</p>
                <div className="scenario-tags"><span>{scenario.level}</span><span>Volume control</span></div>
                <div className="objective-preview"><span>Learning focus</span><p>{scenario.learningObjectives[0]}</p></div>
              </div>
            </button>
          ))}
          <div className="coming-card" aria-label="More scenarios coming soon">
            <div className="coming-icon" aria-hidden="true">＋</div>
            <strong>More scenarios</strong>
            <span>New cases are on the way</span>
          </div>
        </div>

        <button className="button button-secondary mechanics-lab-entry" type="button" onClick={onOpenLab}>Open mechanics lab</button>
        <div className="selection-footer"><span className="footer-spark">✳</span> Designed for learning. Not for clinical decision-making.</div>
      </section>
    </main>
  );
}
