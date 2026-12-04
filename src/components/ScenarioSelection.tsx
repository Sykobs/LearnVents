import { useRef, useState, type KeyboardEvent } from 'react';
import brandIcon from '../assets/learnccrn.svg';
import { demonstratorPath, scenarioPath, type ScenarioSuite } from '../siteRoutes';
import { catalogueSections, demonstratorCard, difficulties, type CatalogueCard, type Difficulty } from '../suiteCatalog';
import { ScenarioCardIcon } from './ScenarioCardIcon';

function ScenarioCard({ card, href, featured = false }: { card: CatalogueCard; href: string; featured?: boolean }) {
  const Heading = featured ? 'h3' : 'h2';
  return <a className="scenario-card" href={href}>
    <ScenarioCardIcon scenarioId={card.graphic} />
    <span className="scenario-card-arrow" aria-hidden="true">→</span>
    <div className="scenario-card-copy">
      {card.difficulty ? <span className="scenario-card-difficulty" data-difficulty={card.difficulty}>{card.difficulty}</span> : null}
      <Heading>{card.title}</Heading>
      <p>{card.description}</p>
    </div>
  </a>;
}

export function ScenarioSelection() {
  const [activeSuite, setActiveSuite] = useState<ScenarioSuite>('tutorial');
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('');
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const difficultyControl = useRef<HTMLSelectElement>(null);
  const activeSection = catalogueSections.find(({ suite }) => suite === activeSuite)!;
  const canFilter = activeSection.cards.some((card) => card.difficulty);
  const visibleCards = canFilter && difficulty
    ? activeSection.cards.filter((card) => card.difficulty === difficulty)
    : activeSection.cards;

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = catalogueSections.length;
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % count; break;
      case 'ArrowLeft': next = (index + count - 1) % count; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    setActiveSuite(catalogueSections[next].suite);
    tabs.current[next]?.focus();
  }

  return <main className="selection-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="LearnCCRN home">
        <img className="brand-mark" src={brandIcon} alt="" />
        <span>LearnCCRN</span>
      </a>
    </header>
    <div className="selection-content">
      <h1>LearnVents</h1>
      <nav className="catalogue-navigation" aria-label="Simulation catalogue">
        <div className="catalogue-tabs" role="tablist" aria-label="Categories">
          {catalogueSections.map(({ suite, title, cards }, index) =>
            <button ref={(tab) => { tabs.current[index] = tab; }} key={suite} type="button" role="tab" id={suite + '-tab'}
              aria-controls={suite + '-catalogue'} aria-selected={activeSuite === suite} tabIndex={activeSuite === suite ? 0 : -1}
              onClick={() => setActiveSuite(suite)} onKeyDown={(event) => moveTab(event, index)}>
              {title} <span className="catalogue-count">({cards.length})</span>
            </button>)}
        </div>
        {canFilter ? <label className="catalogue-filter">
          <span>Difficulty</span>
          <select ref={difficultyControl} value={difficulty} onChange={(event) => setDifficulty(event.currentTarget.value as Difficulty | '')}>
            <option value="">All levels</option>
            {difficulties.map((level) => <option key={level} value={level}>{level}</option>)}
          </select>
        </label> : null}
      </nav>
      {catalogueSections.map(({ suite, subtitle }) =>
        <section className="catalogue-panel" key={suite} role="tabpanel" id={suite + '-catalogue'}
          aria-labelledby={suite + '-tab'} hidden={activeSuite !== suite} tabIndex={0}>
          {activeSuite === suite ? <>
            <p className="catalogue-subtitle">{subtitle}</p>
            <span className="catalogue-result-count" role="status">
              {visibleCards.length} {visibleCards.length === 1 ? 'result' : 'results'}
            </span>
            {visibleCards.length ? <ul className="catalogue-grid">
              {visibleCards.map((card) => <li key={card.id}>
                <ScenarioCard card={card} href={scenarioPath(suite, card.id)} />
              </li>)}
            </ul> : <div className="catalogue-empty">
              <p>No results at {difficulty.toLowerCase()} difficulty.</p>
              <button className="button button-secondary" type="button" onClick={() => {
                setDifficulty('');
                difficultyControl.current?.focus();
              }}>Show all levels</button>
            </div>}
            {suite === 'sandbox' ? <section className="demonstrator-catalogue" aria-labelledby="demonstrator-catalogue-title">
              <h2 id="demonstrator-catalogue-title">Sandbox Simulation</h2>
              <ScenarioCard card={demonstratorCard} href={demonstratorPath} featured />
            </section> : null}
          </> : null}
        </section>)}
    </div>
  </main>;
}
