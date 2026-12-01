import { describe, expect, it } from 'vitest';
import { regressionScenario } from './testFixtures';
import {
  calculateAirwayPressure,
  calculatePeriodicSteadyStateResidualVolume,
  calculateTimeConstant,
  integratePassiveExpiration,
  rebaseLungVolumeForPeepChange,
} from './respiratoryMechanics';
import { calculateBreathTiming } from './volumeControl';

describe('single-compartment respiratory mechanics', () => {
  it('calculates the time constant in seconds', () => {
    expect(calculateTimeConstant(regressionScenario.patientMechanics)).toBeCloseTo(1.5, 10);
    expect(() => calculateTimeConstant({ ...regressionScenario.patientMechanics, complianceLPerCmH2O: Number.NaN }))
      .toThrow(/greater than zero/i);
  });

  it('calculates airway pressure from PEEP, elastic pressure, resistance, and flow', () => {
    expect(calculateAirwayPressure(3, 0.36, 0.05, 30, 1)).toBeCloseTo(40.2, 10);
  });

  it('calculates inspiratory and expiratory timing for the regression fixture', () => {
    const timing = calculateBreathTiming(regressionScenario.initialSettings);
    expect(timing.inspiratoryTimeSeconds).toBeCloseTo(0.36, 10);
    expect(timing.expiratoryTimeSeconds).toBeCloseTo(2.14, 10);
  });

  it('integrates passive exponential emptying and returns airway pressure to set PEEP', () => {
    const initialVolume = 0.48;
    const duration = 0.4;
    const step = integratePassiveExpiration(
      initialVolume,
      duration,
      regressionScenario.initialSettings.peepCmH2O,
      regressionScenario.patientMechanics,
    );
    expect(step.lungVolumeL).toBeCloseTo(initialVolume * Math.exp(-duration / 1.5), 10);
    expect(step.flowLps).toBeLessThan(0);
    expect(step.airwayPressureCmH2O).toBeCloseTo(3, 10);
  });

  it.each([
    { tau: 0.5, expiratoryTime: 0.5 },
    { tau: 1.5, expiratoryTime: 2.14 },
    { tau: 2.4, expiratoryTime: 0.8 },
    { tau: 3, expiratoryTime: 4 },
  ])('uses exact exponential expiration for tau=$tau s and Te=$expiratoryTime s', ({ tau, expiratoryTime }) => {
    const compliance = 0.05;
    const mechanics = {
      ...regressionScenario.patientMechanics,
      complianceLPerCmH2O: compliance,
      airwayResistanceCmH2OPerLps: tau / compliance,
    };
    const endInspiratoryVolume = 0.52;
    const expectedEndExpiratoryVolume = endInspiratoryVolume * Math.exp(-expiratoryTime / tau);
    const step = integratePassiveExpiration(endInspiratoryVolume, expiratoryTime, 3, mechanics);

    expect(calculateTimeConstant(mechanics)).toBeCloseTo(tau, 10);
    expect(step.lungVolumeL).toBeCloseTo(expectedEndExpiratoryVolume, 10);
    expect(step.flowLps).toBeCloseTo(-expectedEndExpiratoryVolume / tau, 10);
    expect(step.airwayPressureCmH2O).toBeCloseTo(3, 10);
  });

  it('calculates analytical periodic steady state without requiring it as an initial condition', () => {
    const { tidalVolumeL, peepCmH2O } = regressionScenario.initialSettings;
    const residual = calculatePeriodicSteadyStateResidualVolume(
      regressionScenario.initialSettings,
      regressionScenario.patientMechanics,
    );
    const tau = calculateTimeConstant(regressionScenario.patientMechanics);
    const expiratoryTime = calculateBreathTiming(regressionScenario.initialSettings).expiratoryTimeSeconds;
    const alpha = Math.exp(-expiratoryTime / tau);
    expect(residual).toBeCloseTo((tidalVolumeL * alpha) / (1 - alpha), 10);
    expect(residual).toBeCloseTo(tidalVolumeL / (Math.exp(expiratoryTime / tau) - 1), 10);
    expect(peepCmH2O + residual / regressionScenario.patientMechanics.complianceLPerCmH2O)
      .toBeGreaterThan(peepCmH2O);
  });

  it.each([
    { volume: 0.2, previousPeep: 3, nextPeep: 8 },
    { volume: 0.05, previousPeep: 8, nextPeep: 2 },
  ])('preserves absolute volume when PEEP changes from $previousPeep to $nextPeep', ({ volume, previousPeep, nextPeep }) => {
    const compliance = regressionScenario.patientMechanics.complianceLPerCmH2O;
    const rebasedVolume = rebaseLungVolumeForPeepChange(volume, previousPeep, nextPeep, compliance);
    expect(rebasedVolume + compliance * nextPeep).toBeCloseTo(volume + compliance * previousPeep, 12);
  });
});
