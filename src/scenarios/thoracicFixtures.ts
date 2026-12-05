import type { LungCompartment, SimulationScenario } from '../domain';
import { severeAsthmaScenario } from './severeAsthma';

const thoracic = severeAsthmaScenario.thoracicMechanics!;
const { airwayTransport: _asthmaAirwayTransport, ...sharedAirwayGas } = severeAsthmaScenario.gasExchange!;
const linearRegion: LungCompartment = {
  id: 'linear', name: 'Linear lung', complianceLPerCmH2O: 0.05, referenceLungRecoilCmH2O: 5,
  inspiratoryResistanceCmH2OPerLps: 10, expiratoryResistanceCmH2OPerLps: 12,
  baselineGasVolumeL: 2.4, perfusionWeight: 1,
};

const linear: SimulationScenario = {
  ...severeAsthmaScenario, id: 'linear-thorax', title: 'Linear lung and chest wall',
  subtitle: 'Thoracic mechanics · calibration fixture',
  compartments: [linearRegion], thoracicMechanics: thoracic, initialRegionalDistendingVolumesL: [0.12],
  gasExchange: sharedAirwayGas,
};

const recruitmentRegions: LungCompartment[] = [
  { id: 'nondependent', name: 'Non-dependent', offset: -2, open: 8, close: 2, on: 1, off: 5, fraction: 1, size: 0.7 },
  { id: 'intermediate', name: 'Intermediate', offset: 0, open: 12, close: 5, on: 2, off: 4, fraction: 0.6, size: 0.8 },
  { id: 'dependent', name: 'Dependent', offset: 3, open: 16, close: 8, on: 4, off: 2, fraction: 0.25, size: 0.9 },
].map(({ id, name, offset, open, close, on, off, fraction, size }) => ({
  ...linearRegion, id, name, complianceLPerCmH2O: 0.020, baselineGasVolumeL: size, referenceLungRecoilCmH2O: 5 - offset,
  nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.18, stiffeningScaleL: 0.1 },
  recruitment: { enabled: true, initialFraction: fraction, minimumFraction: 0.1, openingPressureCmH2O: open,
    closingPressureCmH2O: close, openingTimeSeconds: on, closingTimeSeconds: off,
    openReferenceGasVolumeL: size, closedReferenceGasVolumeL: size - 0.12 },
}));

export const thoracicFixtures = {
  linear,
  stiff: {
    ...linear, id: 'stiff-chest-wall', title: 'Stiff chest wall',
    thoracicMechanics: { ...thoracic, chestWallComplianceLPerCmH2O: 0.04 }, initialRegionalDistendingVolumesL: [0.0666666667],
  },
  recruitable: {
    ...linear, id: 'recruitable-lung', title: 'Heterogeneous recruitment', compartments: recruitmentRegions,
    thoracicMechanics: { ...thoracic, regionalPleuralOffsetsCmH2O: { nondependent: -2, intermediate: 0, dependent: 3 } },
    initialRegionalDistendingVolumesL: [0.06, -0.012, -0.075], regionalForecastHorizonSeconds: 600,
  },
  closure: {
    ...severeAsthmaScenario, id: 'airway-closure-asthma', title: 'Severe Asthma with airway closure',
    subtitle: 'Regional isolation · calibration fixture',
    initialRegionalDistendingVolumesL: [0.04, 0.45], regionalForecastHorizonSeconds: 450,
    compartments: severeAsthmaScenario.compartments!.map((r, i) => i === 0 ? r : {
      ...r, airwayClosure: { enabled: true, initiallyClosed: true, openingPressureCmH2O: 32, closingPressureCmH2O: 7,
        openingExposureSeconds: 0.12, closingExposureSeconds: 0.18 },
    }),
  },
} satisfies Record<string, SimulationScenario>;
