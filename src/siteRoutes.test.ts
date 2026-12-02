import { describe, expect, it } from 'vitest';
import { libraryPath, readSiteRoute, scenarioPath } from './siteRoutes';
import { assessedScenarios } from './suiteCatalog';
import { sandboxModels } from './scenarios/sandboxes';

describe('LearnCCRN navigation', () => {
  it('recognises the homepage and LearnVents library', () => {
    expect(readSiteRoute('/')).toEqual({ page: 'home' });
    expect(readSiteRoute(libraryPath)).toEqual({ page: 'library' });
    expect(readSiteRoute(libraryPath + '/')).toEqual({ page: 'library' });
  });

  it('round-trips every assessed and sandbox deep link', () => {
    for (const { id } of assessedScenarios) {
      expect(readSiteRoute(scenarioPath('assessed', id))).toEqual({ page: 'assessed', id });
    }
    for (const { id } of sandboxModels) {
      expect(readSiteRoute(scenarioPath('sandbox', id) + '/')).toEqual({ page: 'sandbox', id });
    }
  });

  it('handles invalid route shapes and malformed encoded IDs', () => {
    for (const path of ['/learnpacing', '/learnvents/other/ards', '/learnvents/assessed/%xy', '/learnvents/sandbox/']) {
      expect(readSiteRoute(path)).toEqual({ page: 'missing' });
    }
  });
});
