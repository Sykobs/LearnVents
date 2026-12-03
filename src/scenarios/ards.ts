import regionalInitialState from './ards-prehistory.json';
import type { SimulationScenario } from '../domain';
import { oxygenationFixtures } from './oxygenationFixtures';

const base = oxygenationFixtures.recruitableShunt;

export const ardsScenario: SimulationScenario = {
  ...base,
  id: 'ards',
  title: 'ARDS Following Pneumonia',
  subtitle: 'Acute hypoxaemic respiratory failure · invasive ventilation',
  level: 'Advanced',
  durationLabel: '10–15 min',
  patientProfile: { heightCm: 152.4 + 20 / 0.91, pbwReferenceEquation: 'male' },
  patientMechanics: { ...base.patientMechanics, complianceLPerCmH2O: 0.035 },
  initialSettings: {
    ...base.initialSettings, ventilation: { mode: 'VCV' }, tidalVolumeL: 0.59, respiratoryRateBpm: 22,
    inspiratoryFlowLps: 1, flowPattern: 'square', inspiratoryRiseTimeSeconds: 0.05,
    inspiratoryPauseSeconds: 0, peepCmH2O: 6, fio2Percent: 50,
  },
  initialRegionalDistendingVolumesL: undefined,
  regionalInitialState,
  compartments: base.compartments!.map((region) => {
    const dependent = region.id === 'dependent';
    return { ...region, complianceLPerCmH2O: 0.020,
      nonlinearCompliance: { enabled: true, stiffeningThresholdL: dependent ? 0.24 : 0.18, stiffeningScaleL: 0.15 },
      recruitment: { ...region.recruitment!, initialFraction: dependent ? 0.37 : 0.82, minimumFraction: dependent ? 0.22 : 0.68,
        openingPressureCmH2O: dependent ? 20 : 15, closingPressureCmH2O: dependent ? 10 : 5,
        openingTimeSeconds: 4, closingTimeSeconds: 3 },
    };
  }),
  bloodGas: { ...base.bloodGas, shuntByRegion: {
    nondependent: { fixedFraction: 0.15, recruitmentSensitiveFraction: 0.26 },
    dependent: { fixedFraction: 0.24, recruitmentSensitiveFraction: 0.76 },
  } },
  cardiovascular: { ...base.cardiovascular!, restingCardiacOutputLpm: 4.65 },
  autoPeepSafetyRules: { ...base.autoPeepSafetyRules, terminalPplatCmH2O: 40, enforceRegionalDistension: false },
  ardsAssessment: {
    prehistoryBreaths: 66, tidalVolumeMlPerKg: [4, 7], plateauLimitCmH2O: 30, drivingPressureWarningCmH2O: 15, minimumSpO2Percent: 90,
    minimumMapMmHg: 65, minimumPH: 7.25, stabilitySeconds: 30, assessmentSeconds: 60,
    unsafeSeconds: 30, failureSaO2Percent: 75, failureMapMmHg: 50, failurePH: 7.10,
  },
  learningObjectives: [
    'Set lung-protective ventilation using measured tidal volume and an inspiratory hold.',
    'Distinguish a response to FiO₂ from recruitment after a PEEP change.',
    'Compare oxygenation, arterial pH and circulation before and after ventilator changes.',
  ],
  scriptedObservations: [{ id: 'presentation', label: 'Presentation',
    text: 'An intubated adult with bilateral infiltrates following pneumonia remains hypoxaemic despite supplemental oxygen. The patient is passively ventilated.' }],
};
