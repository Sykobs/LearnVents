import { describe, expect, it } from 'vitest';
import {
  calculateAutoPeepCmH2O,
  validateAutoPeepSafetyRules,
} from './autoPeepSafety';

describe('AutoPEEP safety calculations', () => {
  it.each([
    { volume: 0, compliance: 0.05, expected: 0 },
    { volume: 0.25, compliance: 0.05, expected: 5 },
    { volume: 0.4, compliance: 0.1, expected: 4 },
    { volume: -0.1, compliance: 0.05, expected: 0 },
  ])('derives AutoPEEP from retained volume and compliance ($volume L, C=$compliance)', ({ volume, compliance, expected }) => {
    expect(calculateAutoPeepCmH2O(volume, compliance)).toBeCloseTo(expected, 10);
  });

  it('validates the critical and success AutoPEEP thresholds', () => {
    expect(validateAutoPeepSafetyRules({
      acceptableAutoPeepCmH2O: 2,
      excessiveAutoPeepCmH2O: 5,
      terminalPplatCmH2O: 30,
      minimumMeaningfulImprovementCmH2O: 0.25,
      measurementToleranceCmH2O: 0.1,
      maximumUnsafeExposureSeconds: 15,
      maximumRecoveryEvaluationSeconds: 12,
      successAutoPeepThresholdCmH2O: 2,
      successDurationSeconds: 15,
    })).toBeNull();
    expect(validateAutoPeepSafetyRules({
      acceptableAutoPeepCmH2O: 2,
      excessiveAutoPeepCmH2O: 5,
      terminalPplatCmH2O: 30,
      minimumMeaningfulImprovementCmH2O: 0.25,
      measurementToleranceCmH2O: 0.1,
      maximumUnsafeExposureSeconds: 0,
      maximumRecoveryEvaluationSeconds: 12,
      successAutoPeepThresholdCmH2O: 2,
      successDurationSeconds: 15,
    })).not.toBeNull();
    expect(validateAutoPeepSafetyRules({
      acceptableAutoPeepCmH2O: 2,
      excessiveAutoPeepCmH2O: 5,
      terminalPplatCmH2O: 30,
      minimumMeaningfulImprovementCmH2O: 0.25,
      measurementToleranceCmH2O: 0.1,
      maximumUnsafeExposureSeconds: 15,
      maximumRecoveryEvaluationSeconds: 12,
      successAutoPeepThresholdCmH2O: 5,
      successDurationSeconds: 15,
    })).not.toBeNull();
  });
});
