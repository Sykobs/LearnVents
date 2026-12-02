import { lazy, Suspense, useEffect } from 'react';
import { LearnCCRNHome } from './components/LearnCCRNHome';
import { readSiteRoute } from './siteRoutes';

const LearnVents = lazy(() => import('./components/LearnVents'));

export default function App() {
  const route = readSiteRoute(window.location.pathname);
  useEffect(() => {
    document.title = route.page === 'home' ? 'LearnCCRN — Critical care simulation'
      : route.page === 'missing' ? 'Page not found — LearnCCRN' : 'LearnVents — ICU ventilator simulation';
  }, [route.page]);

  if (route.page === 'home') return <LearnCCRNHome />;
  if (route.page === 'missing') return <MissingPage />;
  return <Suspense fallback={<main className="site-message" role="status">Opening LearnVents…</main>}>
    <LearnVents route={route} />
  </Suspense>;
}

function MissingPage() {
  return <main className="site-message">
    <h1>Page not found</h1>
    <a className="button button-start" href="/">LearnCCRN home</a>
  </main>;
}
