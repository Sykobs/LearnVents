import { lazy, useEffect } from 'react';
import { libraryPath, type readSiteRoute } from '../siteRoutes';
import { catalogueSections, demonstratorCard } from '../suiteCatalog';
import { ScenarioSelection } from './ScenarioSelection';

const SimulatorTour = lazy(() => import('./SimulatorTour'));
const AssessmentRoute = lazy(() => import('./AssessmentRoute'));
const SandboxRoute = lazy(() => import('./SandboxRoute'));
const TutorialWorkspace = lazy(() => import('./TutorialWorkspace'));
const DemonstratorRoute = lazy(() => import('./DemonstratorRoute'));

type SuiteRoute = Exclude<ReturnType<typeof readSiteRoute>, { page: 'home' | 'missing' }>;

export default function LearnVents({ route }: { route: SuiteRoute }) {
  const card = route.page === 'demonstrator' ? demonstratorCard
    : route.page === 'library' || route.page === 'tour' ? undefined : catalogueSections.find(({ suite }) => suite === route.page)
    ?.cards.find(({ id }) => id === route.id);
  useEffect(() => {
    document.title = route.page === 'tour' ? 'Simulator tour - LearnVents' : card ? card.title + ' - LearnVents'
      : route.page === 'library' ? 'LearnVents - ICU ventilator simulation' : 'Simulation not found - LearnVents';
  }, [card, route.page]);

  if (route.page === 'tour') return <SimulatorTour />;
  if (route.page === 'library') return <ScenarioSelection />;
  if (route.page === 'demonstrator') return <DemonstratorRoute />;
  if (!card) return <main className="site-message">
    <h1>Simulation not found</h1>
    <a className="button button-start" href={libraryPath}>Back to LearnVents</a>
  </main>;
  if (route.page === 'tutorial') return <TutorialWorkspace id={card.id} />;
  if (route.page === 'assessed') return <AssessmentRoute id={card.id} />;
  return <SandboxRoute id={card.id} />;
}
