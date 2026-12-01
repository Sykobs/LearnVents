import { describe, expect, it } from 'vitest';
import {
  calculateAirwayResistance,
  calculateDrivingPressure,
  calculateStaticCompliance,
} from './measurements';

describe('paired ventilator measurements', () => {
  it('calculates resistance from same-breath peak and plateau pressures', () => {
    expect(calculateAirwayResistance(42.48, 12.48, 1)).toBeCloseTo(30, 10);
  });

  it('calculates static compliance from exhaled volume and paired pressures', () => {
    expect(calculateStaticCompliance(0.36, 12.48, 5.28)).toBeCloseTo(0.05, 2);
  });

  it('calculates driving pressure from plateau pressure and total PEEP', () => {
    expect(calculateDrivingPressure(12.48, 5.28)).toBeCloseTo(7.2, 10);
  });

  it('does not fabricate a compliance result for a non-positive driving pressure', () => {
    expect(calculateStaticCompliance(0.36, 5, 5)).toBeNull();
  });
});
