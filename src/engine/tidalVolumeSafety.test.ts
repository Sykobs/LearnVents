import { describe, expect, it } from 'vitest';
import { calculatePredictedBodyWeightKg } from './tidalVolumeSafety';

describe('predicted body weight calculation', () => {
  it('uses the male reference equation', () => {
    expect(calculatePredictedBodyWeightKg({ heightCm: 170, pbwReferenceEquation: 'male' }))
      .toBeCloseTo(66.016, 10);
  });

  it('uses the female reference equation', () => {
    expect(calculatePredictedBodyWeightKg({ heightCm: 170, pbwReferenceEquation: 'female' }))
      .toBeCloseTo(61.516, 10);
  });
});
