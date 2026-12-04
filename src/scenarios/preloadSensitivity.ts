import type { SimulationScenario } from '../domain';
import regionalInitialState from './preload-prehistory.json';
import { oxygenationFixtures } from './oxygenationFixtures';
import { defaultVentilatorEquipment } from '../engine/ventilatorController';

const base = oxygenationFixtures.lowVq;

export const preloadSensitivityModel: SimulationScenario = {
  ...base,
  id: 'haemodynamic-deterioration',
  title: 'Haemodynamic Deterioration',
  subtitle: 'Heart–lung interaction · postoperative fluid losses',
  level: 'Advanced',
  durationLabel: '8–12 min',
  initialSettings: {
    ...base.initialSettings, ventilation: { mode: 'VCV' }, peepCmH2O: 5, tidalVolumeL: 0.38,
    respiratoryRateBpm: 20, inspiratoryFlowLps: 0.65, fio2Percent: 40, highPressureAlarmCmH2O: 35,
  },
  initialRegionalDistendingVolumesL: undefined,
  ventilatorEquipment: {
    ...defaultVentilatorEquipment, alarmRules: { 'low-map': { priority: 'urgent' } },
  },
  cardiovascular: { ...base.cardiovascular!, restingCardiacOutputLpm: 5, heartRateBpm: 98, initialVenousVolumeDeficitL: 0.3 },
  thoracicMechanics: {
    enabled: true, referencePleuralPressureCmH2O: -5,
    referenceTotalDistendingVolumeL: 0, chestWallComplianceLPerCmH2O: 0.045,
  },
  compartments: base.compartments!.map(({ recruitment: _recruitment, nonlinearCompliance: _stiffening, ...region }) => ({
    ...region, complianceLPerCmH2O: 0.05, referenceLungRecoilCmH2O: 5,
    inspiratoryResistanceCmH2OPerLps: 14, expiratoryResistanceCmH2OPerLps: 17,
  })),
  bloodGas: { ...base.bloodGas, shuntByRegion: { dependent: { fixedFraction: 0.18, recruitmentSensitiveFraction: 0 } } },
  autoPeepSafetyRules: { ...base.autoPeepSafetyRules, terminalPplatCmH2O: 40, enforceRegionalDistension: false },
  scriptedObservations: [{
    id: 'handover', label: 'Handover',
    text: 'You take over care of an intubated postoperative patient with recent fluid losses. A PEEP increase is planned to improve oxygenation. Watch how the patient responds as the monitors update.',
  }],
  learningObjectives: [
    'Recognise falling perfusion after an increase in positive-pressure ventilation.',
    'Verify the arterial pressure trend against bedside findings and escalate promptly.',
    'Reassess circulation and gas exchange after changing ventilator settings.',
  ],
};

export const preloadSensitivityScenario: SimulationScenario = {
  ...preloadSensitivityModel,
  regionalInitialState,
  preloadAssessment: {
    challengePeepCmH2O: 19, challengeStartSeconds: 3, assessmentSeconds: 30, minimumMapMmHg: 65, minimumOutputFraction: 0.9,
    minimumSpO2Percent: 92, minimumPH: 7.25,
    minimumDeliveredVolumeL: 0.26, minimumExpiredMinuteVentilationLpm: 4,
    failureMapMmHg: 52, failureOutputFraction: 0.7, unsafeSeconds: 16, stabilitySeconds: 30,
  },
};
