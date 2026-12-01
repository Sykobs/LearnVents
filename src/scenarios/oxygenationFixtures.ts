import type { SimulationScenario } from '../domain';
import { circulationFixtures } from './circulationFixtures';

const more = circulationFixtures.circulationRecruitable;
const less = circulationFixtures.circulationLimited;
const metabolism = { hemoglobinGdl: 12, oxygenDemandMlPerMinute: 230 };

export const oxygenationFixtures = {
  lowVq: {
    ...less, id: 'low-vq', title: 'Low V/Q',
    subtitle: 'Regional gas exchange · Mechanics Lab',
    initialSettings: { ...less.initialSettings, fio2Percent: 30 },
    compartments: less.compartments!.map((region) => region.id === 'dependent' ? {
      ...region, inspiratoryResistanceCmH2OPerLps: 60, expiratoryResistanceCmH2OPerLps: 35,
    } : region),
    bloodGas: { ...metabolism, shuntByRegion: { dependent: { fixedFraction: 0.02, recruitmentSensitiveFraction: 0 } } },
  },
  recruitableShunt: {
    ...more, id: 'recruitable-shunt', title: 'Recruitable shunt',
    subtitle: 'Regional gas exchange · Mechanics Lab',
    initialSettings: { ...more.initialSettings, fio2Percent: 30 },
    bloodGas: { ...metabolism, shuntByRegion: {
      nondependent: { fixedFraction: 0.12, recruitmentSensitiveFraction: 0.4 },
      dependent: { fixedFraction: 0.21, recruitmentSensitiveFraction: 0.78 },
    } },
  },
} satisfies Record<string, SimulationScenario>;
