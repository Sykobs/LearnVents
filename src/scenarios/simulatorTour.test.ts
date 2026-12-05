import { describe, expect, it } from 'vitest';
import { chapters, parseCompleted, type Chapter } from './simulatorTour';
import { credit } from './tourProgress';
import { readSiteRoute, tourPath } from '../siteRoutes';

describe('simulator orientation', () => {
  it('has a dedicated direct route independent of quiz and case IDs', () => {
    expect(readSiteRoute(tourPath + '/')).toEqual({ page: 'tour' });
    expect(readSiteRoute(tourPath + '/other')).toEqual({ page: 'missing' });
  });
  it('ignores invalid, stale and duplicate saved chapters', () => {
    for (const raw of [null, 'not JSON', '{}', '7']) expect(parseCompleted(raw)).toEqual([]);
    expect(parseCompleted('["patient","patient","clock",false,"obsolete"]')).toEqual(['clock', 'patient']);
  });
  it('has unique chapters and each checklist can be earned in the displayed order', () => {
    expect(new Set(chapters.map(c => c.id)).size).toBe(chapters.length);
    for (const chapter of chapters) {
      let earned: string[] = [];
      for (const [event] of chapter.tasks) earned = credit(chapter, earned, event);
      expect(earned).toEqual(chapter.tasks.map(t => t[0]));
      const check = (chapter as Chapter).check;
      if (check) expect(check[2][check[3]]).toBeTruthy();
    }
  });
  it('requires editing the loaded preset before applying it', () => {
    const patient = chapters.find(c => c.id === 'patient')!;
    expect(credit(patient, ['preset'], 'apply')).toEqual(['preset']);
    expect(credit(patient, ['preset', 'region-edit'], 'preset')).toEqual(['preset']);
  });
  it('does not count repeated or unrelated actions', () => {
    const clock = chapters[0];
    const earned = ['start'];
    for (const event of ['start', 'ets', 'reset'] as const) expect(credit(clock, earned, event)).toBe(earned);
  });
});
