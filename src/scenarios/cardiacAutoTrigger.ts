import type { SimulationScenario, VentilatorSettings } from '../domain';
import { defaultPressureSupport } from '../engine/pressureSupport';
import { thoracicFixtures } from './thoracicFixtures';

const base = thoracicFixtures.linear;
const settings: VentilatorSettings = {
  ...base.initialSettings, peepCmH2O: 5, tidalVolumeL: 0.42, respiratoryRateBpm: 12,
  flowPattern: 'square', inspiratoryFlowLps: 0.8, inspiratoryPauseSeconds: 0,
};

export const cardiacAutoTriggerScenario: SimulationScenario = {
  ...base,
  id: 'cardiac-auto-trigger',
  title: 'Cardiac Auto-Triggering',
  subtitle: 'Pressure support · ventilator triggering',
  initialSettings: { ...settings, ventilation: {
    ...defaultPressureSupport(settings), trigger: { kind: 'flow', thresholdLps: 0.75 / 60 },
  } },
  initialRegionalDistendingVolumesL: [0.2],
  gasExchange: undefined,
  periodicMechanicsCheckpoint: undefined,
  spontaneousBreathing: {
    respiratoryRateBpm: 14, inspiratoryEffortCmH2O: 0, effortDurationSeconds: 1,
    cardiacAmplitudeCmH2O: 0.6, heartRateBpm: 75,
  },
  learningObjectives: [
    'Recognise ventilator breaths caused by cardiac motion with no respiratory effort.',
    'Compare flow and pressure trigger sensitivity on the same simulated patient.',
    'Observe apnoea backup and restore pressure support with returning patient effort.',
  ],
  scriptedObservations: [],
};
