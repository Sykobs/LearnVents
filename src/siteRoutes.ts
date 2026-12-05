export const libraryPath = '/learnvents';
export const tourPath = libraryPath + '/tour';
export const demonstratorPath = libraryPath + '/demonstrator';

export type ScenarioSuite = 'tutorial' | 'assessed' | 'sandbox';

export function scenarioPath(suite: ScenarioSuite, id: string): string {
  return libraryPath + '/' + suite + '/' + encodeURIComponent(id);
}

export function readSiteRoute(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  if (!path) return { page: 'home' } as const;
  if (path === libraryPath) return { page: 'library' } as const;
  if (path === tourPath) return { page: 'tour' } as const;
  if (path === demonstratorPath) return { page: 'demonstrator' } as const;
  const match = /^\/learnvents\/(tutorial|assessed|sandbox)\/([^/]+)$/.exec(path);
  if (match) {
    try {
      return { page: match[1] as ScenarioSuite, id: decodeURIComponent(match[2]) } as const;
    } catch {
      return { page: 'missing' } as const;
    }
  }
  return { page: 'missing' } as const;
}
