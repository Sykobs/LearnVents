import { describe, expect, it } from 'vitest';
import type { PatientMechanics, VentilatorSettings } from '../domain';
import { predictSteadyStateHyperinflation, calculateSafetyEquivalentAutoPeepCmH2O } from './hyperinflationSafety';

const baseSettings: VentilatorSettings = {
  tidalVolumeL: 0.4,
  respiratoryRateBpm: 20,
  peepCmH2O: 5,
  fio2Percent: 40,
  inspiratoryFlowLps: 1,
  inspiratoryPauseSeconds: 0,
};

function settingsForExpiratoryTime(expiratoryTimeSeconds: number): VentilatorSettings {
  const inspiratoryTimeSeconds = baseSettings.tidalVolumeL / baseSettings.inspiratoryFlowLps;
  return {
    ...baseSettings,
    respiratoryRateBpm: 60 / (inspiratoryTimeSeconds + expiratoryTimeSeconds),
  };
}

function mechanicsForTau(tauSeconds: number): PatientMechanics {
  return {
    complianceLPerCmH2O: 0.05,
    airwayResistanceCmH2OPerLps: tauSeconds / 0.05,
    notes: 'Test mechanics.',
  };
}

describe('hyperinflation recovery prediction', () => {
  it.each([
    { tau: 0.6, expiratoryTime: 1.2 },
    { tau: 1.5, expiratoryTime: 2.4 },
    { tau: 3, expiratoryTime: 4.8 },
    { tau: 3, expiratoryTime: 0.8 },
  ])('matches the periodic trapped-volume estimate (tau=$tau, Te=$expiratoryTime)', ({ tau, expiratoryTime }) => {
    const prediction = predictSteadyStateHyperinflation(settingsForExpiratoryTime(expiratoryTime), mechanicsForTau(tau));
    const trappedVolumeL = baseSettings.tidalVolumeL / Math.expm1(expiratoryTime / tau);

    expect(prediction.expiratoryTimeSeconds).toBeCloseTo(expiratoryTime, 10);
    expect(prediction.expiratoryTimeConstantSeconds).toBe(tau);
    expect(prediction.trappedVolumeL).toBeCloseTo(trappedVolumeL, 10);
    expect(prediction.autoPeepCmH2O).toBeCloseTo(trappedVolumeL / 0.05, 10);
  });

  it('rejects settings with non-positive expiratory time and invalid mechanics', () => {
    expect(() => predictSteadyStateHyperinflation({
      ...baseSettings,
      inspiratoryFlowLps: 0.1,
    }, mechanicsForTau(3))).toThrow();
    expect(() => predictSteadyStateHyperinflation(baseSettings, mechanicsForTau(0))).toThrow();
  });

  it('keeps the safety-equivalent lung distension unchanged across PEEP rebasing', () => {
    const initialResidualL = 0.3;
    const compliance = 0.05;
    const afterPeepIncreaseL = initialResidualL - (10 - 5) * compliance;
    const afterPeepDecreaseL = initialResidualL - (2 - 5) * compliance;

    expect(calculateSafetyEquivalentAutoPeepCmH2O(afterPeepIncreaseL, 10, 5, compliance))
      .toBeCloseTo(initialResidualL / compliance, 10);
    expect(calculateSafetyEquivalentAutoPeepCmH2O(afterPeepDecreaseL, 2, 5, compliance))
      .toBeCloseTo(initialResidualL / compliance, 10);
  });

  it('does not improve the prediction from a larger I:E ratio if absolute expiratory time is unchanged', () => {
    const initial = settingsForExpiratoryTime(2.5);
    const shorterTiSameTe = {
      ...baseSettings,
      inspiratoryFlowLps: 1.6,
      respiratoryRateBpm: 60 / (0.25 + 2.5),
    };
    const initialIe = 2.5 / (baseSettings.tidalVolumeL / initial.inspiratoryFlowLps);
    const changedIe = 2.5 / (baseSettings.tidalVolumeL / shorterTiSameTe.inspiratoryFlowLps);
    const initialPrediction = predictSteadyStateHyperinflation(initial, mechanicsForTau(3));
    const changedPrediction = predictSteadyStateHyperinflation(shorterTiSameTe, mechanicsForTau(3));

    expect(changedIe).toBeGreaterThan(initialIe);
    expect(changedPrediction.expiratoryTimeSeconds).toBeCloseTo(initialPrediction.expiratoryTimeSeconds, 10);
    expect(changedPrediction.autoPeepCmH2O).toBeCloseTo(initialPrediction.autoPeepCmH2O, 10);
  });
});
