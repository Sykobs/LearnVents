import type { AutoPeepSafetyRules } from '../domain';

export function calculateAutoPeepCmH2O(endExpiratoryVolumeL: number, complianceLPerCmH2O: number): number {
  if (!Number.isFinite(endExpiratoryVolumeL)) {
    throw new RangeError('End-expiratory volume must be finite.');
  }
  if (!Number.isFinite(complianceLPerCmH2O) || complianceLPerCmH2O <= 0) {
    throw new RangeError('Compliance must be finite and greater than zero.');
  }
  // A PEEP increase can leave the preserved absolute volume below the new reference.
  return Math.max(0, endExpiratoryVolumeL) / complianceLPerCmH2O;
}

export function validateAutoPeepSafetyRules(rules: AutoPeepSafetyRules): string | null {
  const initialAssessmentSeconds = rules.initialAssessmentSeconds ?? 0;
  const positiveValues = [
    rules.acceptableAutoPeepCmH2O,
    rules.excessiveAutoPeepCmH2O,
    rules.terminalPplatCmH2O,
    rules.minimumMeaningfulImprovementCmH2O,
    rules.maximumUnsafeExposureSeconds,
    rules.maximumRecoveryEvaluationSeconds,
    rules.successAutoPeepThresholdCmH2O,
    rules.successDurationSeconds,
  ];
  if (!positiveValues.every(Number.isFinite) || positiveValues.some((value) => value <= 0)) {
    return 'Hyperinflation safety parameters must be finite and greater than zero.';
  }
  if (!Number.isFinite(rules.measurementToleranceCmH2O) || rules.measurementToleranceCmH2O < 0) {
    return 'Measurement tolerance must be finite and non-negative.';
  }
  if (!Number.isFinite(initialAssessmentSeconds) || initialAssessmentSeconds < 0) {
    return 'The initial assessment period must be finite and non-negative.';
  }
  if (rules.acceptableAutoPeepCmH2O > rules.excessiveAutoPeepCmH2O) {
    return 'The acceptable AutoPEEP limit must not exceed the excessive limit.';
  }
  if (rules.successAutoPeepThresholdCmH2O > rules.acceptableAutoPeepCmH2O) {
    return 'The success threshold must be at or below the acceptable AutoPEEP limit.';
  }
  if (rules.minimumMeaningfulImprovementCmH2O <= rules.measurementToleranceCmH2O) {
    return 'Meaningful improvement must exceed the measurement tolerance.';
  }
  return null;
}
