import { describe, expect, it } from 'vitest';
import type { FlowPattern, SimulationScenario } from '../domain';
import { predictSteadyStateHyperinflation } from './hyperinflationSafety';
import { MEAN_TO_PEAK_RATIO, normalizedInspiredVolume, normalizedInspiratoryFlow } from './inspiratoryFlow';
import { SimulationEngine } from './simulationEngine';
import { regressionScenario } from './testFixtures';
import { calculateBreathTiming, calculateInspiratoryExpiratoryRatio, validateVentilatorSettings } from './volumeControl';

const profiles: { pattern: FlowPattern; ratio: number; flow: (x: number) => number }[] = [
  { pattern: 'square', ratio: 1, flow: () => 1 },
  { pattern: 'full-ramp', ratio: 0.5, flow: (x) => 1 - x },
  { pattern: 'half-ramp', ratio: 0.75, flow: (x) => 1 - x / 2 },
  { pattern: 'sine', ratio: 2 / Math.PI, flow: (x) => Math.sin(Math.PI * x) },
];

const scenario: SimulationScenario = {
  ...regressionScenario,
  initialLungVolumeAbovePeepL: 0.12,
  patientMechanics: { ...regressionScenario.patientMechanics, airwayResistanceCmH2OPerLps: 6 },
  autoPeepSafetyRules: {
    ...regressionScenario.autoPeepSafetyRules,
    maximumUnsafeExposureSeconds: 10_000,
    successDurationSeconds: 10_000,
  },
};

const settings = { ...scenario.initialSettings, respiratoryRateBpm: 20, inspiratoryPauseSeconds: 0.2 };

describe('inspiratory flow profiles', () => {
  it.each(profiles)('preserves set peak and tidal volume with a rise setting for $pattern', ({ pattern, ratio }) => {
    const rise = 0.035;
    const changed = { ...settings, flowPattern: pattern, inspiratoryRiseTimeSeconds: rise };
    const timing = calculateBreathTiming(changed);
    const effectiveRise = pattern === 'sine' ? 0 : rise;
    const { inspiratoryTimeSeconds: ti } = timing;
    expect(timing.inspiratoryRiseTimeSeconds).toBe(effectiveRise);
    expect(ti).toBeCloseTo(effectiveRise + (changed.tidalVolumeL / changed.inspiratoryFlowLps - effectiveRise / 2) / ratio, 12);
    const x = effectiveRise / ti;
    expect(normalizedInspiratoryFlow(pattern, 0, x)).toBe(0);
    expect(normalizedInspiratoryFlow(pattern, effectiveRise ? x : 0.5, x)).toBe(1);
    if (effectiveRise) {
      expect(normalizedInspiratoryFlow(pattern, x / 2, x)).toBe(0.5);
      expect(ti * normalizedInspiredVolume(pattern, x, x)).toBeCloseTo(rise / 2, 12);
    }
    const engine = new SimulationEngine({ ...scenario, initialSettings: changed });
    engine.start();
    engine.advance(Math.ceil(ti * 100) / 100 + 0.01);
    const snapshot = engine.getSnapshot();
    expect(snapshot.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(changed.tidalVolumeL, 12);
    expect(snapshot.measurements.peakInspiratoryFlowLps?.value).toBe(changed.inspiratoryFlowLps);
    if (effectiveRise) {
      const knee = snapshot.waveforms.flowLps.find(({ timeSeconds }) => Math.abs(timeSeconds - rise) < 1e-9);
      expect(knee?.value).toBe(changed.inspiratoryFlowLps);
    }
  });

  it('rejects a negative rise or one that uses up the available volume before the peak', () => {
    expect(validateVentilatorSettings({ ...settings, inspiratoryRiseTimeSeconds: -0.01 })).toMatch(/cannot be negative/);
    expect(validateVentilatorSettings({ ...settings, tidalVolumeL: 0.05, inspiratoryRiseTimeSeconds: 0.2 })).toMatch(/reach peak flow/);
  });

  it.each(profiles)('models $pattern shape, mean flow and breath timing', ({ pattern, ratio, flow }) => {
    for (const x of [0, 0.25, 0.5, 0.75, 1]) {
      expect(normalizedInspiratoryFlow(pattern, x)).toBeCloseTo(flow(x), 12);
    }
    expect(MEAN_TO_PEAK_RATIO[pattern]).toBeCloseTo(ratio, 12);
    expect(normalizedInspiredVolume(pattern, 0)).toBe(0);
    expect(normalizedInspiredVolume(pattern, 1)).toBeCloseTo(ratio, 12);

    const changed = { ...settings, flowPattern: pattern };
    const timing = calculateBreathTiming(changed);
    const ti = settings.tidalVolumeL / (settings.inspiratoryFlowLps * ratio);
    expect(timing.meanInspiratoryFlowLps).toBeCloseTo(settings.inspiratoryFlowLps * ratio, 12);
    expect(timing.inspiratoryTimeSeconds).toBeCloseTo(ti, 12);
    expect(timing.expiratoryTimeSeconds).toBeCloseTo(3 - ti - 0.2, 12);
    expect(calculateInspiratoryExpiratoryRatio(changed)).toBeCloseTo((3 - ti - 0.2) / (ti + 0.2), 12);
  });

  it.each(profiles)('delivers the prescribed volume and measures the true pressure maximum for $pattern', ({ pattern, ratio, flow }) => {
    const duration = 0.6;
    const peakFlow = settings.tidalVolumeL / (duration * ratio);
    const engine = new SimulationEngine({
      ...scenario, initialSettings: { ...settings, flowPattern: pattern, inspiratoryFlowLps: peakFlow },
    });
    const startVolume = scenario.initialLungVolumeAbovePeepL!;
    const compliance = scenario.patientMechanics.complianceLPerCmH2O;
    const resistance = scenario.patientMechanics.airwayResistanceCmH2OPerLps;
    const samples = 10_000;
    let volume = startVolume;
    let expectedPip = settings.peepCmH2O + volume / compliance + resistance * peakFlow * flow(0);
    for (let i = 1; i <= samples; i += 1) {
      const x = i / samples;
      volume += peakFlow * duration * flow((i - 0.5) / samples) / samples;
      expectedPip = Math.max(expectedPip, settings.peepCmH2O + volume / compliance + resistance * peakFlow * flow(x));
    }

    engine.start();
    engine.advance(duration / 2);
    const midpoint = engine.getSnapshot().waveforms.flowLps.at(-1)!;
    expect(midpoint.value).toBeCloseTo(peakFlow * flow(0.5), 10);
    engine.advance(duration / 2);
    const inspiration = engine.getSnapshot();
    expect(inspiration.lungVolumeL).toBeCloseTo(startVolume + settings.tidalVolumeL, 12);
    expect(inspiration.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(settings.tidalVolumeL, 12);
    expect(inspiration.measurements.peakInspiratoryFlowLps?.value).toBeCloseTo(peakFlow, 12);
    expect(inspiration.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(expectedPip, 5);
    if (pattern === 'full-ramp' || pattern === 'sine') {
      expect(inspiration.measurements.peakInspiratoryPressureCmH2O!.timestampSeconds).toBeLessThan(duration);
    }

    engine.advance(3 - duration);
    const expiration = engine.getSnapshot();
    const expired = expiration.measurements.exhaledTidalVolumeL!.value;
    expect(expiration.lungVolumeL + expired).toBeCloseTo(startVolume + settings.tidalVolumeL, 12);
    expect(expiration.lungVolumeL).toBeCloseTo((startVolume + settings.tidalVolumeL) * Math.exp(-2.2 / 0.3), 12);
  });

  it.each(profiles)('preserves equilibrium trapping for $pattern when Ti is held fixed', ({ pattern, ratio }) => {
    const duration = 0.6;
    const mechanics = regressionScenario.patientMechanics;
    const changed = { ...settings, flowPattern: pattern, inspiratoryFlowLps: settings.tidalVolumeL / (duration * ratio) };
    const engine = new SimulationEngine({ ...scenario, patientMechanics: mechanics, initialSettings: changed });
    engine.start();
    engine.advance(60);
    const prediction = predictSteadyStateHyperinflation(changed, mechanics);
    const expectedTrappedL = settings.tidalVolumeL / Math.expm1(2.2 / 1.5);
    expect(prediction.trappedVolumeL).toBeCloseTo(expectedTrappedL, 12);
    expect(engine.getSnapshot().autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O)
      .toBeCloseTo(expectedTrappedL / mechanics.complianceLPerCmH2O, 9);
  });

  it('queues shape changes at the next breath, then uses the longer Ti to predict more trapping at fixed peak flow', () => {
    const engine = new SimulationEngine({ ...scenario, initialSettings: settings });
    engine.start();
    engine.updateSettings({ flowPattern: 'full-ramp' });
    engine.advance(2.99);
    expect(engine.getSnapshot().activeSettings.flowPattern ?? 'square').toBe('square');
    engine.advance(0.01);
    const changed = engine.getSnapshot().activeSettings;
    expect(changed.flowPattern).toBe('full-ramp');
    expect(predictSteadyStateHyperinflation(changed, scenario.patientMechanics).trappedVolumeL)
      .toBeGreaterThan(predictSteadyStateHyperinflation(settings, scenario.patientMechanics).trappedVolumeL);

    const coupled = { ...settings, inspiratoryFlowLps: 0.2, respiratoryRateBpm: 20 };
    expect(validateVentilatorSettings(coupled)).toBeNull();
    expect(validateVentilatorSettings({ ...coupled, flowPattern: 'full-ramp' })).toMatch(/no time for expiration/i);
  });

  it('clears the square-only resistance reading when a variable-flow breath becomes active', () => {
    const engine = new SimulationEngine({ ...scenario, initialSettings: settings });
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(0.75);
    expect(engine.requestInspiratoryHold()).toBe(true);
    expect(engine.getSnapshot().measurements.airwayResistanceCmH2OPerLps?.value).toBeCloseTo(6, 9);
    engine.updateSettings({ flowPattern: 'sine' });
    engine.advance(3);
    expect(engine.getSnapshot().activeSettings.flowPattern).toBe('sine');
    expect(engine.getSnapshot().measurements.airwayResistanceCmH2OPerLps).toBeNull();
    engine.requestInspiratoryHold();
    engine.advance(3);
    expect(engine.requestInspiratoryHold()).toBe(true);
    expect(engine.getSnapshot().measurements.plateauPressureCmH2O?.breathNumber).toBe(2);
    expect(engine.getSnapshot().measurements.airwayResistanceCmH2OPerLps).toBeNull();
  });
});
