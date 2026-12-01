import type { LungCompartment, SimulationScenario } from '../domain';
import { thoracicFixtures } from './thoracicFixtures';

const base = thoracicFixtures.linear;
const cardiovascular = { heartRateBpm: 75, restingCardiacOutputLpm: 5, pulmonaryResistanceMmHgPerLpm: 1.8 };

function fixture(recruitable: boolean): SimulationScenario {
  const compartments: LungCompartment[] = [
    { id: 'nondependent', name: 'Non-dependent region', gasL: 1.2, fraction: 0.9, resistance: 11, opening: 14 },
    { id: 'dependent', name: 'Dependent region', gasL: 1.2, fraction: 0.45, resistance: 15, opening: 15 },
  ].map(({ id, name, gasL, fraction, resistance, opening }) => ({
    ...base.compartments![0], id, name, baselineGasVolumeL: gasL, perfusionWeight: id === 'dependent' ? 0.6 : 0.4,
    complianceLPerCmH2O: 0.03, inspiratoryResistanceCmH2OPerLps: resistance, expiratoryResistanceCmH2OPerLps: resistance,
    referenceLungRecoilCmH2O: id === 'dependent' ? 3 : 6,
    nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.23, stiffeningScaleL: 0.16 },
    recruitment: { enabled: true, initialFraction: fraction, minimumFraction: 0.15,
      openingPressureCmH2O: recruitable ? opening : opening + 15, closingPressureCmH2O: 2,
      openingTimeSeconds: 2.5, closingTimeSeconds: 5, closedReferenceGasVolumeL: gasL - 0.38, openReferenceGasVolumeL: gasL },
  }));
  return {
    ...base,
    id: recruitable ? 'circulation-recruitable' : 'circulation-limited',
    title: recruitable ? 'PEEP and circulation · more recruitable' : 'PEEP and circulation · less recruitable',
    subtitle: 'Heart–lung interaction · Mechanics Lab',
    initialSettings: { ...base.initialSettings, peepCmH2O: 5, tidalVolumeL: 0.32, flowPattern: 'square' },
    compartments,
    thoracicMechanics: { ...base.thoracicMechanics!, regionalPleuralOffsetsCmH2O: { nondependent: -1, dependent: 2 } },
    initialRegionalDistendingVolumesL: [0.08, -0.15],
    cardiovascular,
  };
}

export const circulationFixtures = { circulationRecruitable: fixture(true), circulationLimited: fixture(false) };
