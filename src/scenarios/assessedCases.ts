import type { SimulationScenario } from '../domain';

export const assessedCases = {
  'dyssynchrony-assessment': async () => (await import('./dyssynchronyAssessment')).dyssynchronyEncounters[0].scenario,
  'haemodynamic-deterioration': async () => (await import('./preloadSensitivity')).preloadSensitivityScenario,
  ards: async () => (await import('./ards')).ardsScenario,
  'severe-asthma': async () => (await import('./severeAsthma')).severeAsthmaScenario,
} satisfies Record<string, () => Promise<SimulationScenario>>;
