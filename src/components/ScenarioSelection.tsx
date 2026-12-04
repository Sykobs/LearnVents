import { useEffect, useRef, useState } from 'react';
import brandIcon from '../assets/learnccrn.svg';
import { demonstratorPath, scenarioPath, type ScenarioSuite } from '../siteRoutes';
import { catalogueTracks, demonstratorCard, type CatalogueCard } from '../suiteCatalog';
import { ScenarioCardIcon } from './ScenarioCardIcon';

function ScenarioCard({ card, href }: { card: CatalogueCard; href: string }) {
  return <a className="scenario-card" href={href}>
    <div className="scenario-card-graphic"><ScenarioCardIcon scenarioId={card.graphic} /></div>
    <div className="scenario-card-copy">
      <h3>{card.title}</h3>
      {card.difficulty ? <span className="scenario-card-difficulty" data-difficulty={card.difficulty}>{card.difficulty}</span> : null}
      <p>{card.description}</p>
    </div>
    <span className="arrow-circle" aria-hidden="true">→</span>
  </a>;
}

function ScenarioTrack({ title, cards, suite }: { title: string; cards: readonly CatalogueCard[]; suite: ScenarioSuite }) {
  const list = useRef<HTMLOListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const titleId = suite + '-track-title';
  const updateEdges = () => {
    const element = list.current;
    if (!element) return;
    const start = element.scrollLeft <= 2;
    const end = element.scrollWidth - element.clientWidth - element.scrollLeft <= 2;
    setEdges((previous) => previous.start === start && previous.end === end ? previous : { start, end });
  };
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    updateEdges();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateEdges);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scroll = (direction: number) => {
    const element = list.current;
    if (!element) return;
    const card = element.firstElementChild;
    const gap = Number.parseFloat(getComputedStyle(element).columnGap);
    const cardWidth = card ? card.getBoundingClientRect().width + gap : element.clientWidth;
    const stride = Math.max(1, Math.floor(element.clientWidth / cardWidth)) * cardWidth;
    element.scrollBy({ left: direction * stride,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  return <section className={'scenario-track track-' + suite} aria-labelledby={titleId}>
    <div className="scenario-track-heading">
      <h2 id={titleId}>{title}</h2>
      <div className="track-controls">
        <button type="button" aria-label={title + ' scroll left'} disabled={edges.start} onClick={() => scroll(-1)}>←</button>
        <button type="button" aria-label={title + ' scroll right'} disabled={edges.end} onClick={() => scroll(1)}>→</button>
      </div>
    </div>
    <ol ref={list} className="scenario-track-list" aria-labelledby={titleId} tabIndex={0} onScroll={updateEdges}>
      {cards.map((card) => <li key={card.id}>
        <ScenarioCard card={card} href={scenarioPath(suite, card.id)} />
      </li>)}
    </ol>
  </section>;
}

export function ScenarioSelection() {
  return <main className="selection-shell scenario-selection">
    <header className="topbar selection-topbar">
      <a className="brand" href="/" aria-label="LearnCCRN home">
        <img className="brand-mark" src={brandIcon} alt="" />
        <span>LearnCCRN</span>
      </a>
    </header>
    <div className="selection-content">
      <h1>LearnVents</h1>
      <div className="scenario-tracks">
        {catalogueTracks.map((track) => <ScenarioTrack key={track.suite} {...track} />)}
        <section className="demonstrator-catalogue" aria-labelledby="demonstrator-catalogue-title">
          <div className="scenario-track-heading"><h2 id="demonstrator-catalogue-title">Sandbox Simulation</h2></div>
          <ScenarioCard card={demonstratorCard} href={demonstratorPath} />
        </section>
      </div>
    </div>
  </main>;
}
