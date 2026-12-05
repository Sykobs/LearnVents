import checkpoint from './asthma-checkpoint.json';
import type { PeriodicMechanicsCheckpoint } from '../engine/regionalLungModel';
import type { LungCompartment, PatientMechanics, PatientProfile, SimulationScenario, VentilatorSettings } from '../domain';
import { requiredAlveolarVentilationLpm } from '../engine/gasExchange';
import { calculatePredictedBodyWeightKg } from '../engine/tidalVolumeSafety';
import { defaultVentilatorEquipment } from '../engine/ventilatorController';

// Educational model inputs. Choose the height that gives a 60 kg PBW with the male reference equation.
const patientProfile: PatientProfile = { heightCm: 152.4 + (60 - 50) / 0.91, pbwReferenceEquation: 'male' };
const pbwKg = calculatePredictedBodyWeightKg(patientProfile);
const patientMechanics: PatientMechanics = {
  complianceLPerCmH2O: 0.04,
  airwayResistanceCmH2OPerLps: 30,
  expiratoryResistanceCmH2OPerLps: 137.5,
  notes: 'Legacy single-compartment fixture only. Live Severe Asthma uses the regional parameters.',
};
export const severeAsthmaCompartments: readonly LungCompartment[] = [
  {
    id: 'fast', name: 'Fast compartment', complianceLPerCmH2O: 0.015,
    nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.25, stiffeningScaleL: 0.15 },
    viscoelasticity: { enabled: true, stiffnessCmH2OPerL: 12, relaxationTimeSeconds: 0.6 },
    inspiratoryResistanceCmH2OPerLps: 50, expiratoryResistanceCmH2OPerLps: 65,
    baselineGasVolumeL: 0.9, perfusionWeight: 0.375,
    nonlinearExpiration: {
      quadraticResistanceCmH2OPerLpsSquared: 50, referenceGasVolumeL: 0.945, resistanceVolumeExponent: 1,
      flowLimitationEnabled: true, referenceMaxFlowLps: 0.45, flowLimitVolumeExponent: 1,
    },
  },
  {
    id: 'slow', name: 'Slow compartment', complianceLPerCmH2O: 0.025,
    nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.4, stiffeningScaleL: 0.2 },
    viscoelasticity: { enabled: true, stiffnessCmH2OPerL: 8, relaxationTimeSeconds: 1.2 },
    inspiratoryResistanceCmH2OPerLps: 35, expiratoryResistanceCmH2OPerLps: 280,
    baselineGasVolumeL: 1.5, perfusionWeight: 0.625,
    nonlinearExpiration: {
      quadraticResistanceCmH2OPerLpsSquared: 200, referenceGasVolumeL: 1.575, resistanceVolumeExponent: 2,
      flowLimitationEnabled: true, referenceMaxFlowLps: 0.03, flowLimitVolumeExponent: 2,
    },
  },
];
const initialSettings: VentilatorSettings = {
  tidalVolumeL: 0.42,
  respiratoryRateBpm: 14,
  peepCmH2O: 3,
  fio2Percent: 40,
  inspiratoryFlowLps: 1,
  flowPattern: 'full-ramp',
  inspiratoryRiseTimeSeconds: 0.05,
  inspiratoryPauseSeconds: 0,
};
const co2ProductionMlPerMin = 190;
const maximumCo2MmHg = 85;

export const sprint7SevereAsthmaScenario: SimulationScenario = {
  id: 'severe-asthma',
  title: 'Severe Asthma',
  subtitle: 'Obstructive airway disease · invasive ventilation',
  level: 'Advanced',
  durationLabel: '10–15 min',
  mode: 'VC-CMV',
  compartments: severeAsthmaCompartments,
  expiratoryCircuitResistanceCmH2OPerLps: 3,
  circuitComplianceLPerCmH2O: 0.002,
  regionalExchangeConductanceLpm: 24,
  initialSettings,
  patientMechanics,
  patientProfile,
  gasExchange: {
    deadSpaceL: 0.16,
    co2ProductionMlPerMin,
    initialAlveolarCo2MmHg: 55,
    co2DistributionVolumeL: 10,
    safety: {
      warningMmHg: 70,
      sustainedMmHg: 90,
      sustainedDurationSeconds: 60,
      criticalMmHg: 110,
      criticalDurationSeconds: 15,
      noVentilationWarningSeconds: 12,
      noVentilationFailureSeconds: 30,
      maximumRecoveryEvaluationSeconds: 30,
      minimumRecoveryDropMmHg: 0.2,
    },
    completion: {
      minimumTidalVolumeL: 4 * pbwKg / 1000,
      maximumTidalVolumeL: 8 * pbwKg / 1000,
      minimumAlveolarVentilationLpm: requiredAlveolarVentilationLpm(co2ProductionMlPerMin, maximumCo2MmHg),
      maximumCo2MmHg,
      observationSeconds: 15,
    },
  },
  autoPeepSafetyRules: {
    acceptableAutoPeepCmH2O: 5,
    excessiveAutoPeepCmH2O: 5,
    terminalPplatCmH2O: 30,
    minimumMeaningfulImprovementCmH2O: 0.25,
    measurementToleranceCmH2O: 0.1,
    maximumUnsafeExposureSeconds: 15,
    initialAssessmentSeconds: 45,
    maximumRecoveryEvaluationSeconds: 36,
    successAutoPeepThresholdCmH2O: 5,
    successDurationSeconds: 15,
  },
  learningObjectives: [
    'Recognize expiratory flow that remains below baseline when the next breath begins.',
    'Explore how ventilator settings affect time available for exhalation.',
    'Balance time for exhalation against effective alveolar ventilation.',
  ],
  scriptedObservations: [
    {
      id: 'presentation',
      label: 'Presentation',
      text: 'A severe asthma exacerbation with marked work of breathing and prolonged expiration.',
    },
    {
      id: 'icu-course',
      label: 'Clinical course',
      text: 'The patient deteriorates despite initial treatment and is intubated for progressive respiratory failure.',
    },
  ],
};

const periodicMechanicsCheckpoint: PeriodicMechanicsCheckpoint = {
  key: checkpoint.key,
  prediction: { numericalFailure: undefined, tube: undefined, fault: undefined,
    ...checkpoint.prediction, plateauStatus: 'valid', equilibriumStatus: 'valid' },
};

export const severeAsthmaScenario: SimulationScenario = {
  ...sprint7SevereAsthmaScenario,
  periodicMechanicsCheckpoint,
  ventilatorEquipment: defaultVentilatorEquipment,
  initialSettings: { ...initialSettings, highPressureAlarmCmH2O: 35, inspiratoryPressureCutoffCmH2O: 45 },
  autoPeepSafetyRules: {
    ...sprint7SevereAsthmaScenario.autoPeepSafetyRules,
    initialAssessmentSeconds: 60,
    maximumUnsafeExposureSeconds: 30,
    enforceRegionalDistension: false,
    useCurrentPeepForFailure: true,
  },
  gasExchange: {
    ...sprint7SevereAsthmaScenario.gasExchange!,
    airwayTransport: { regionalDeadSpaceFraction: 0.45, mixingFraction: 0.45 },
    safety: {
      ...sprint7SevereAsthmaScenario.gasExchange!.safety, minimumEffectiveVentilationLpm: 0.10, minimumSensorAlveolarSampleL: 0.001,
    },
  },
  thoracicMechanics: { enabled: true, chestWallComplianceLPerCmH2O: 0.20,
    referencePleuralPressureCmH2O: -5, referenceTotalDistendingVolumeL: 0 },
  compartments: severeAsthmaCompartments.map((region) => ({
    ...region, complianceLPerCmH2O: region.complianceLPerCmH2O * 1.25, referenceLungRecoilCmH2O: 5,
  })),
};
