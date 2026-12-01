import type { PatientProfile } from '../domain';

/** Calculates PBW from height and the selected reference equation; actual weight is not used. */
export function calculatePredictedBodyWeightKg(profile: PatientProfile): number {
  if (!Number.isFinite(profile.heightCm) || profile.heightCm <= 0) {
    throw new RangeError('Patient height must be a finite value greater than zero.');
  }
  const heightAboveReferenceCm = profile.heightCm - 152.4;
  const baseWeightKg = profile.pbwReferenceEquation === 'male' ? 50 : 45.5;
  const predictedWeightKg = baseWeightKg + 0.91 * heightAboveReferenceCm;
  if (!Number.isFinite(predictedWeightKg) || predictedWeightKg <= 0) {
    throw new RangeError('Patient profile does not produce a positive predicted body weight.');
  }
  return predictedWeightKg;
}

