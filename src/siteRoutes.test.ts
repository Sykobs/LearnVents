import { describe, expect, it } from 'vitest';
import { demonstratorPath, libraryPath, readSiteRoute, scenarioPath } from './siteRoutes';
import { catalogueSections } from './suiteCatalog';

describe('LearnCCRN navigation', () => {
  it('recognises the homepage and LearnVents library', () => {
    expect(readSiteRoute('/')).toEqual({ page: 'home' });
    expect(readSiteRoute(libraryPath)).toEqual({ page: 'library' });
    expect(readSiteRoute(libraryPath + '/')).toEqual({ page: 'library' });
    expect(readSiteRoute(demonstratorPath + '/')).toEqual({ page: 'demonstrator' });
  });

  it('round-trips every tutorial, assessment and sandbox deep link', () => {
    for (const { suite, cards } of catalogueSections) {
      for (const { id } of cards) {
        expect(readSiteRoute(scenarioPath(suite, id) + '/')).toEqual({ page: suite, id });
      }
    }
  });

  it('handles invalid route shapes and malformed encoded IDs', () => {
    for (const path of ['/learnpacing', '/learnvents/other/ards', '/learnvents/assessed/%xy', '/learnvents/sandbox/']) {
      expect(readSiteRoute(path)).toEqual({ page: 'missing' });
    }
  });
});
