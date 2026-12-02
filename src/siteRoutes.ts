export const libraryPath = '/learnvents';

export function scenarioPath(suite: 'assessed' | 'sandbox', id: string): string {
  return libraryPath + '/' + suite + '/' + encodeURIComponent(id);
}

export function readSiteRoute(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  if (!path) return { page: 'home' } as const;
  if (path === libraryPath) return { page: 'library' } as const;
  const match = /^\/learnvents\/(assessed|sandbox)\/([^/]+)$/.exec(path);
  if (match) {
    try {
      return { page: match[1] as 'assessed' | 'sandbox', id: decodeURIComponent(match[2]) } as const;
    } catch {
      return { page: 'missing' } as const;
    }
  }
  return { page: 'missing' } as const;
}
