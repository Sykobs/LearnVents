import type { PatientMechanics, VentilatorSettings } from '../domain';
import { calculateBreathTiming } from './volumeControl';

/** Time constant for passive expiration. */
export function calculateTimeConstant(mechanics: PatientMechanics): number {
  const expiratoryResistance = mechanics.expiratoryResistanceCmH2OPerLps ?? mechanics.airwayResistanceCmH2OPerLps;
  if (
    !Number.isFinite(mechanics.airwayResistanceCmH2OPerLps) ||
    !Number.isFinite(expiratoryResistance) ||
    !Number.isFinite(mechanics.complianceLPerCmH2O) ||
    mechanics.airwayResistanceCmH2OPerLps <= 0 ||
    expiratoryResistance <= 0 ||
    mechanics.complianceLPerCmH2O <= 0
  ) {
    throw new RangeError('Patient resistance and compliance must be greater than zero.');
  }
  return expiratoryResistance * mechanics.complianceLPerCmH2O;
}

/** Rebases volume above PEEP equilibrium while preserving the absolute lung volume. */
export function rebaseLungVolumeForPeepChange(
  volumeAbovePeepL: number,
  previousPeepCmH2O: number,
  nextPeepCmH2O: number,
  complianceLPerCmH2O: number,
): number {
  if (
    !Number.isFinite(volumeAbovePeepL) ||
    !Number.isFinite(previousPeepCmH2O) ||
    !Number.isFinite(nextPeepCmH2O) ||
    !Number.isFinite(complianceLPerCmH2O) ||
    complianceLPerCmH2O <= 0
  ) {
    throw new RangeError('Volume, PEEP, and compliance values must be finite; compliance must be positive.');
  }
  return volumeAbovePeepL - (nextPeepCmH2O - previousPeepCmH2O) * complianceLPerCmH2O;
}

export function calculateAirwayPressure(
  setPeepCmH2O: number,
  lungVolumeL: number,
  complianceLPerCmH2O: number,
  resistanceCmH2OPerLps: number,
  flowLps: number,
): number {
  return setPeepCmH2O + lungVolumeL / complianceLPerCmH2O + resistanceCmH2OPerLps * flowLps;
}

/** Passive alveolar pressure from set PEEP and elastic recoil above that reference. */
export function calculateAlveolarPressureCmH2O(
  setPeepCmH2O: number,
  lungVolumeL: number,
  complianceLPerCmH2O: number,
): number {
  return setPeepCmH2O + lungVolumeL / complianceLPerCmH2O;
}

export interface ExpirationStep {
  lungVolumeL: number;
  flowLps: number;
  airwayPressureCmH2O: number;
}

/** Exact integration of passive exponential emptying over one fixed simulation step. */
export function integratePassiveExpiration(
  lungVolumeL: number,
  durationSeconds: number,
  setPeepCmH2O: number,
  mechanics: PatientMechanics,
): ExpirationStep {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    throw new RangeError('Expiration duration must be finite and non-negative.');
  }
  const tau = calculateTimeConstant(mechanics);
  const nextVolume = lungVolumeL * Math.exp(-durationSeconds / tau);
  const flowLps = -nextVolume / tau;
  return {
    lungVolumeL: nextVolume,
    flowLps,
    airwayPressureCmH2O: calculateAirwayPressure(
      setPeepCmH2O,
      nextVolume,
      mechanics.complianceLPerCmH2O,
      mechanics.expiratoryResistanceCmH2OPerLps ?? mechanics.airwayResistanceCmH2OPerLps,
      flowLps,
    ),
  };
}

/** Residual volume that makes the first breath periodic under the initial settings. */
export function calculatePeriodicSteadyStateResidualVolume(
  settings: VentilatorSettings,
  mechanics: PatientMechanics,
): number {
  const timing = calculateBreathTiming(settings);
  return settings.tidalVolumeL / Math.expm1(timing.expiratoryTimeSeconds / calculateTimeConstant(mechanics));
}
