import { useRef, useState, type KeyboardEvent } from 'react';
import './tour.css';
import brandIcon from '../assets/learnccrn.svg';
import { tourPath, demonstratorPath, scenarioPath } from '../siteRoutes';
import { catalogueSections, demonstratorCard, difficulties, type CatalogueCard, type Difficulty } from '../suiteCatalog';
import { ScenarioCardIcon } from './ScenarioCardIcon';

function ScenarioCard({ card, href, preview }: { card: CatalogueCard; href: string; preview?: () => void }) {
  const copy = <>
    <ScenarioCardIcon scenarioId={card.graphic} />
    <span className="scenario-card-arrow" aria-hidden="true">→</span>
    <div className="scenario-card-copy">
      {card.difficulty ? <span className="scenario-card-difficulty" data-difficulty={card.difficulty}>{card.difficulty}</span> : null}
      <h2>{card.title}</h2>
      <p>{card.description}</p>
    </div>
  </>;
  return preview ? <button className="scenario-card" type="button" onClick={preview}>{copy}</button> : <a className="scenario-card" href={href}>{copy}</a>;
}

export function ScenarioSelection({ preview, filtered }: { preview?: (suite: 'tutorial' | 'assessed' | 'sandbox', card: CatalogueCard) => void; filtered?: () => void }) {
  const [activeSuite, setActiveSuite] = useState<(typeof catalogueSections)[number]['suite']>('tutorial');
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('');
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const difficultyControl = useRef<HTMLSelectElement>(null);
  const activeSection = catalogueSections.find(({ suite }) => suite === activeSuite)!;
  const cards: readonly CatalogueCard[] = activeSuite === 'sandbox' ? [demonstratorCard, ...activeSection.cards] : activeSection.cards;
  const canFilter = activeSection.cards.some((card) => card.difficulty);
  const visibleCards = canFilter && difficulty
    ? cards.filter((card) => card.difficulty === difficulty)
    : cards;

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
      <div className="tour-entry"><h1>LearnVents</h1>
        {!preview && <a className="button button-secondary" href={tourPath}>Take the simulator tour →</a>}
      </div>
      <nav className="catalogue-navigation" aria-label="Simulation catalogue">
        <div className="catalogue-tabs" role="tablist" aria-label="Categories">
          {catalogueSections.map(({ suite, title, cards }, index) =>
            <button ref={(tab) => { tabs.current[index] = tab; }} key={suite} type="button" role="tab" id={suite + '-tab'}
              aria-controls={suite + '-catalogue'} aria-selected={activeSuite === suite} tabIndex={activeSuite === suite ? 0 : -1}
              onClick={() => setActiveSuite(suite)} onKeyDown={(event) => moveTab(event, index)}>
              {title} <span className="catalogue-count">({cards.length + (suite === 'sandbox' ? 1 : 0)})</span>
            </button>)}
        </div>
        {canFilter ? <label className="catalogue-filter">
          <span>Difficulty</span>
          <select ref={difficultyControl} value={difficulty} onChange={(event) => { setDifficulty(event.currentTarget.value as Difficulty | ''); if (event.currentTarget.value) filtered?.(); }}>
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
                <ScenarioCard preview={preview && (() => preview(suite, card))} card={card} href={card === demonstratorCard ? demonstratorPath : scenarioPath(suite, card.id)} />
              </li>)}
            </ul> : <div className="catalogue-empty">
              <p>No results at {difficulty.toLowerCase()} difficulty.</p>
              <button className="button button-secondary" type="button" onClick={() => {
                setDifficulty('');
                difficultyControl.current?.focus();
              }}>Show all levels</button>
            </div>}
          </> : null}
        </section>)}
    </div>
  </main>;
}
