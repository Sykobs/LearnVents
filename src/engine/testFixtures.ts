import type { LungCompartment, SimulationScenario } from '../domain';
import { sprint7SevereAsthmaScenario as severeAsthmaScenario } from '../scenarios/severeAsthma';
import { calculatePeriodicSteadyStateResidualVolume } from './respiratoryMechanics';
import { defaultVentilatorEquipment } from './ventilatorController';

/** Preserves the resistance-only model and its calibration as a separate regression. */
export const resistanceOnlySevereAsthmaFixture: SimulationScenario = {
  ...severeAsthmaScenario,
  compartments: severeAsthmaScenario.compartments?.map(({ viscoelasticity: _viscoelasticity, ...region }) => region),
  circuitComplianceLPerCmH2O: 0,
  expiratoryCircuitResistanceCmH2OPerLps: 2,
};

const legacyInitialSettings = { ...severeAsthmaScenario.initialSettings, inspiratoryRiseTimeSeconds: 0 };

/** Retains the Sprint 3 patient for the original mechanics/gas regressions. */
export const legacySevereAsthmaFixture: SimulationScenario = {
  ...resistanceOnlySevereAsthmaFixture,
  compartments: undefined,
  expiratoryCircuitResistanceCmH2OPerLps: undefined,
  initialSettings: legacyInitialSettings,
  initialLungVolumeAbovePeepL: calculatePeriodicSteadyStateResidualVolume(legacyInitialSettings, severeAsthmaScenario.patientMechanics),
};

/** Mathematical regression fixture from the Sprint 2 specification; not a clinical target. */
export const regressionScenario: SimulationScenario = {
  ...legacySevereAsthmaFixture,
  id: 'mechanics-regression-fixture',
  initialSettings: {
    tidalVolumeL: 0.36,
    respiratoryRateBpm: 24,
    peepCmH2O: 3,
    fio2Percent: 40,
    inspiratoryFlowLps: 1,
    inspiratoryPauseSeconds: 0,
  },
  initialLungVolumeAbovePeepL: 0,
  gasExchange: undefined,
  autoPeepSafetyRules: {
    acceptableAutoPeepCmH2O: 2,
    excessiveAutoPeepCmH2O: 5,
    terminalPplatCmH2O: 30,
    minimumMeaningfulImprovementCmH2O: 0.25,
    measurementToleranceCmH2O: 0.1,
    maximumUnsafeExposureSeconds: 15,
    maximumRecoveryEvaluationSeconds: 12,
    successAutoPeepThresholdCmH2O: 2,
    successDurationSeconds: 15,
  },
  patientMechanics: {
    complianceLPerCmH2O: 0.05,
    airwayResistanceCmH2OPerLps: 30,
    notes: 'Mathematical unit-test fixture only.',
  },
};

export const normalLoopCompartment: LungCompartment = {
  id: 'normal', name: 'Normal passive lung', complianceLPerCmH2O: 0.05,
  inspiratoryResistanceCmH2OPerLps: 10, expiratoryResistanceCmH2OPerLps: 10,
  baselineGasVolumeL: 2, perfusionWeight: 1,
};

export const loopComparisonPatients: readonly { name: string; compartments: readonly LungCompartment[] }[] = [
  { name: 'normal', compartments: [normalLoopCompartment] },
  { name: 'high resistance', compartments: [{ ...normalLoopCompartment,
    inspiratoryResistanceCmH2OPerLps: 30, expiratoryResistanceCmH2OPerLps: 30 }] },
  { name: 'low compliance', compartments: [{ ...normalLoopCompartment, complianceLPerCmH2O: 0.02 }] },
  { name: 'heterogeneous linear', compartments: [
    { ...normalLoopCompartment, id: 'fast', complianceLPerCmH2O: 0.015, expiratoryResistanceCmH2OPerLps: 12 },
    { ...normalLoopCompartment, id: 'slow', complianceLPerCmH2O: 0.035, expiratoryResistanceCmH2OPerLps: 34 },
  ] },
  { name: 'nonlinear Severe Asthma', compartments: resistanceOnlySevereAsthmaFixture.compartments! },
];

/** Active equipment with the pre-thoracic mechanics used in regression comparisons. */
export const preThoracicAsthmaFixture: SimulationScenario = {
  ...severeAsthmaScenario,
  autoPeepSafetyRules: {
    ...severeAsthmaScenario.autoPeepSafetyRules,
    initialAssessmentSeconds: 60,
    maximumUnsafeExposureSeconds: 30,
  },
  ventilatorEquipment: defaultVentilatorEquipment,
  initialSettings: { ...severeAsthmaScenario.initialSettings, highPressureAlarmCmH2O: 35, inspiratoryPressureCutoffCmH2O: 45 },
};
