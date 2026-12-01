import type { PatientMechanics, VentilatorSettings } from '../domain';
import { calculatePeriodicSteadyStateResidualVolume, calculateTimeConstant } from './respiratoryMechanics';
import { calculateBreathTiming } from './volumeControl';

export interface HyperinflationPrediction {
  expiratoryTimeSeconds: number;
  expiratoryTimeConstantSeconds: number;
  trappedVolumeL: number;
  autoPeepCmH2O: number;
}

/** Analytical periodic steady-state estimate for evaluating a settings change only. */
export function predictSteadyStateHyperinflation(
  settings: VentilatorSettings,
  mechanics: PatientMechanics,
): HyperinflationPrediction {
  const timing = calculateBreathTiming(settings);
  if (!Number.isFinite(timing.expiratoryTimeSeconds) || timing.expiratoryTimeSeconds <= 0) {
    throw new RangeError('Predicted hyperinflation requires positive expiratory time.');
  }
  const tauExp = calculateTimeConstant(mechanics);
  const trappedVolumeL = calculatePeriodicSteadyStateResidualVolume(settings, mechanics);
  const autoPeepCmH2O = trappedVolumeL / mechanics.complianceLPerCmH2O;
  if (!Number.isFinite(trappedVolumeL) || trappedVolumeL < 0 || !Number.isFinite(autoPeepCmH2O)) {
    throw new RangeError('Settings and mechanics do not produce a finite hyperinflation prediction.');
  }
  return {
    expiratoryTimeSeconds: timing.expiratoryTimeSeconds,
    expiratoryTimeConstantSeconds: tauExp,
    trappedVolumeL,
    autoPeepCmH2O,
  };
}

/** Re-expresses retained volume at the scenario's original PEEP reference. */
export function calculateSafetyEquivalentAutoPeepCmH2O(
  volumeAboveCurrentPeepL: number,
  currentPeepCmH2O: number,
  referencePeepCmH2O: number,
  complianceLPerCmH2O: number,
): number {
  const values = [volumeAboveCurrentPeepL, currentPeepCmH2O, referencePeepCmH2O, complianceLPerCmH2O];
  if (!values.every(Number.isFinite) || complianceLPerCmH2O <= 0) {
    throw new RangeError('Safety volume, PEEP, and compliance inputs must be finite with positive compliance.');
  }
  const volumeAtReferencePeepL = volumeAboveCurrentPeepL +
    (currentPeepCmH2O - referencePeepCmH2O) * complianceLPerCmH2O;
  return Math.max(0, volumeAtReferencePeepL) / complianceLPerCmH2O;
}
