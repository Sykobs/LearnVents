import { describe, expect, it } from 'vitest';
import type { PatientMechanics, SimulationScenario, VentilatorSettings } from '../domain';
import { SimulationEngine } from './simulationEngine';
import { calculateTimeConstant } from './respiratoryMechanics';
import { regressionScenario } from './testFixtures';
import { calculateBreathTiming } from './volumeControl';

function makeScenario(
  settings: VentilatorSettings = regressionScenario.initialSettings,
  mechanics: PatientMechanics = regressionScenario.patientMechanics,
  initialLungVolumeAbovePeepL = 0,
): SimulationScenario {
  return {
    ...regressionScenario,
    initialSettings: { ...settings },
    patientMechanics: { ...mechanics },
    initialLungVolumeAbovePeepL,
  };
}

function settingsForTimes(expiratoryTimeSeconds: number, inspiratoryPauseSeconds = 0): VentilatorSettings {
  const base = regressionScenario.initialSettings;
  const inspiratoryTimeSeconds = base.tidalVolumeL / base.inspiratoryFlowLps;
  return {
    ...base,
    respiratoryRateBpm: 60 / (inspiratoryTimeSeconds + expiratoryTimeSeconds + inspiratoryPauseSeconds),
    inspiratoryPauseSeconds,
  };
}

function mechanicsForTau(tauSeconds: number, complianceLPerCmH2O = 0.05): PatientMechanics {
  return {
    ...regressionScenario.patientMechanics,
    complianceLPerCmH2O,
    airwayResistanceCmH2OPerLps: tauSeconds / complianceLPerCmH2O,
  };
}

function simulateCycles(
  settings: VentilatorSettings,
  mechanics: PatientMechanics,
  cycles: number,
  initialLungVolumeAbovePeepL = 0,
) {
  const scenario = makeScenario(settings, mechanics, initialLungVolumeAbovePeepL);
  // Long-cycle mechanics regressions should reach their analytic state without
  // being stopped by the separately tested educational error timer.
  scenario.autoPeepSafetyRules = {
    ...scenario.autoPeepSafetyRules,
    maximumUnsafeExposureSeconds: 1e9,
    successDurationSeconds: 1e9,
  };
  const engine = new SimulationEngine(scenario);
  engine.start();
  engine.advance(calculateBreathTiming(settings).cycleTimeSeconds * cycles);
  return engine.getSnapshot();
}

describe('persistent single-compartment respiratory simulation', () => {
  it('starts at the scenario volume rather than initializing at periodic steady state', () => {
    const initialVolume = 0.12;
    const engine = new SimulationEngine(makeScenario(undefined, undefined, initialVolume));

    expect(engine.getSnapshot().lungVolumeL).toBe(initialVolume);
    engine.start();
    engine.advance(0.1);
    expect(engine.getSnapshot().lungVolumeL).toBeGreaterThan(initialVolume);
  });

  it.each([
    { tau: 0.4, expiratoryTime: 3.2 },
    { tau: 0.8, expiratoryTime: 6.4 },
    { tau: 1.5, expiratoryTime: 12 },
  ])('returns close to equilibrium after sufficient expiration (tau=$tau, Te=$expiratoryTime)', ({ tau, expiratoryTime }) => {
    const settings = settingsForTimes(expiratoryTime);
    const state = simulateCycles(settings, mechanicsForTau(tau), 1);
    expect(state.lungVolumeL).toBeLessThan(0.0005);
  });

  it('accumulates residual volume over repeated breaths when expiration is insufficient', () => {
    const settings = settingsForTimes(0.7);
    const firstBreath = simulateCycles(settings, mechanicsForTau(1.5), 1).lungVolumeL;
    const afterFiveBreaths = simulateCycles(settings, mechanicsForTau(1.5), 5).lungVolumeL;
    expect(afterFiveBreaths).toBeGreaterThan(firstBreath);
    expect(afterFiveBreaths).toBeGreaterThan(0.1);
    expect(simulateCycles(settings, mechanicsForTau(1.5), 5).autoPeepSafety.criticalErrorActive).toBe(true);
  });

  it('shows rising end-expiratory volume and continuing expiratory flow in the waveforms', () => {
    const settings = settingsForTimes(0.7);
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(1.5)));
    engine.start();
    const initialFlow = engine.getSnapshot().waveforms.flowLps.at(-1)?.value;
    const cycle = calculateBreathTiming(settings).cycleTimeSeconds;
    engine.advance(cycle);
    const firstBoundary = engine.getSnapshot();
    engine.advance(cycle);
    const secondBoundary = engine.getSnapshot();

    expect(initialFlow).toBeCloseTo(0, 10);
    expect(firstBoundary.waveforms.lungVolumeL.at(-1)?.value).toBeCloseTo(firstBoundary.lungVolumeL, 10);
    expect(secondBoundary.lungVolumeL).toBeGreaterThan(firstBoundary.lungVolumeL);
    expect(secondBoundary.waveforms.flowLps.at(-1)?.value)
      .toBeCloseTo(-secondBoundary.lungVolumeL / calculateTimeConstant(mechanicsForTau(1.5)), 10);
  });

  it('holds lung volume constant during the inspiratory pause', () => {
    const settings = { ...regressionScenario.initialSettings, inspiratoryPauseSeconds: 0.3 };
    const engine = new SimulationEngine(makeScenario(settings));
    engine.start();
    engine.advance(calculateBreathTiming(settings).inspiratoryTimeSeconds);
    const endInspiratoryVolume = engine.getSnapshot().lungVolumeL;
    engine.advance(0.2);

    expect(engine.getSnapshot().phase).toBe('inspiratory-pause');
    expect(engine.getSnapshot().lungVolumeL).toBeCloseTo(endInspiratoryVolume, 12);
  });

  it.each([
    { tau: 0.6, expiratoryTime: 1.2 },
    { tau: 1.5, expiratoryTime: 1.2 },
    { tau: 2.8, expiratoryTime: 1.2 },
  ])('converges toward analytical steady state for tau=$tau and Te=$expiratoryTime', ({ tau, expiratoryTime }) => {
    const settings = settingsForTimes(expiratoryTime);
    const mechanics = mechanicsForTau(tau);
    const timing = calculateBreathTiming(settings);
    const alpha = Math.exp(-timing.expiratoryTimeSeconds / calculateTimeConstant(mechanics));
    const steadyState = settings.tidalVolumeL * alpha / (1 - alpha);
    const state = simulateCycles(settings, mechanics, 160);

    expect(state.lungVolumeL).toBeCloseTo(steadyState, 7);
  });

  it('shows greater trapping when airway resistance increases at fixed compliance', () => {
    const base = regressionScenario.patientMechanics;
    const higherResistance = {
      ...base,
      airwayResistanceCmH2OPerLps: base.airwayResistanceCmH2OPerLps * 1.8,
    };
    const baselineResidual = simulateCycles(regressionScenario.initialSettings, base, 5).lungVolumeL;
    const higherResistanceResidual = simulateCycles(regressionScenario.initialSettings, higherResistance, 5).lungVolumeL;

    expect(calculateTimeConstant(higherResistance)).toBeGreaterThan(calculateTimeConstant(base));
    expect(higherResistanceResidual).toBeGreaterThan(baselineResidual);
  });

  it('shows greater trapping when compliance increases at fixed resistance', () => {
    const base = regressionScenario.patientMechanics;
    const higherCompliance = { ...base, complianceLPerCmH2O: base.complianceLPerCmH2O * 1.8 };
    const baselineResidual = simulateCycles(regressionScenario.initialSettings, base, 5).lungVolumeL;
    const higherComplianceResidual = simulateCycles(regressionScenario.initialSettings, higherCompliance, 5).lungVolumeL;

    expect(calculateTimeConstant(higherCompliance)).toBeGreaterThan(calculateTimeConstant(base));
    expect(higherComplianceResidual).toBeGreaterThan(baselineResidual);
  });

  it('shows greater trapping at a higher respiratory rate', () => {
    const base = regressionScenario.initialSettings;
    const lowerRate = { ...base, respiratoryRateBpm: 20 };
    const higherRate = { ...base, respiratoryRateBpm: 30 };
    const lowerRateResidual = simulateCycles(lowerRate, regressionScenario.patientMechanics, 5).lungVolumeL;
    const higherRateResidual = simulateCycles(higherRate, regressionScenario.patientMechanics, 5).lungVolumeL;

    expect(higherRateResidual).toBeGreaterThan(lowerRateResidual);
  });

  it('gives more expiratory time and less trapping at a higher inspiratory flow', () => {
    const base = regressionScenario.initialSettings;
    const slowerFlow = { ...base, respiratoryRateBpm: 24, inspiratoryFlowLps: 0.6 };
    const fasterFlow = { ...base, respiratoryRateBpm: 24, inspiratoryFlowLps: 1.5 };
    const slowTiming = calculateBreathTiming(slowerFlow);
    const fastTiming = calculateBreathTiming(fasterFlow);
    const slowResidual = simulateCycles(slowerFlow, regressionScenario.patientMechanics, 5).lungVolumeL;
    const fastResidual = simulateCycles(fasterFlow, regressionScenario.patientMechanics, 5).lungVolumeL;

    expect(fastTiming.expiratoryTimeSeconds).toBeGreaterThan(slowTiming.expiratoryTimeSeconds);
    expect(fastResidual).toBeLessThan(slowResidual);
  });

  it('reduces expiratory time and increases trapping when inspiratory pause is added', () => {
    const withoutPause = { ...regressionScenario.initialSettings, inspiratoryPauseSeconds: 0 };
    const withPause = { ...regressionScenario.initialSettings, inspiratoryPauseSeconds: 0.3 };
    const noPauseTiming = calculateBreathTiming(withoutPause);
    const pauseTiming = calculateBreathTiming(withPause);
    const noPauseResidual = simulateCycles(withoutPause, regressionScenario.patientMechanics, 5).lungVolumeL;
    const pauseResidual = simulateCycles(withPause, regressionScenario.patientMechanics, 5).lungVolumeL;

    expect(pauseTiming.expiratoryTimeSeconds).toBeLessThan(noPauseTiming.expiratoryTimeSeconds);
    expect(pauseResidual).toBeGreaterThan(noPauseResidual);
  });

  it('allows trapped volume to decay over subsequent breaths after the rate is reduced', () => {
    const highRate = { ...regressionScenario.initialSettings, respiratoryRateBpm: 40 };
    const engine = new SimulationEngine(makeScenario(highRate));
    engine.start();
    engine.advance(calculateBreathTiming(highRate).cycleTimeSeconds * 6);
    const beforeRateChange = engine.getSnapshot().lungVolumeL;
    const lowRate = { ...highRate, respiratoryRateBpm: 15 };
    engine.updateSettings({ respiratoryRateBpm: lowRate.respiratoryRateBpm });
    engine.advance(calculateBreathTiming(highRate).cycleTimeSeconds);
    const atFirstLowRateBoundary = engine.getSnapshot().lungVolumeL;
    engine.advance(calculateBreathTiming(lowRate).cycleTimeSeconds * 4);

    expect(atFirstLowRateBoundary).toBeGreaterThan(0);
    expect(engine.getSnapshot().lungVolumeL).toBeLessThan(atFirstLowRateBoundary);
    expect(beforeRateChange).toBeGreaterThan(0);
  });

  it('conserves volume across delivered inspiration, expiration, and retained volume', () => {
    const settings = regressionScenario.initialSettings;
    const initialVolume = 0.08;
    const state = simulateCycles(settings, regressionScenario.patientMechanics, 1, initialVolume);
    const measurements = state.measurements;
    const expiredTidalVolume = measurements.exhaledTidalVolumeL?.value;
    const deliveredMinusExpired = measurements.deliveredMinusExpiredTidalVolumeL?.value;
    const deliveredTidalVolume = measurements.deliveredTidalVolumeL?.value;

    expect(deliveredTidalVolume).toBeCloseTo(settings.tidalVolumeL, 10);
    expect(state.lungVolumeL).toBeCloseTo(initialVolume + deliveredTidalVolume! - expiredTidalVolume!, 10);
    expect(deliveredMinusExpired).toBeCloseTo(state.lungVolumeL - initialVolume, 10);
    expect(deliveredMinusExpired).toBeCloseTo(settings.tidalVolumeL - expiredTidalVolume!, 10);
  });

  it('preserves absolute lung volume when a new PEEP is applied at a breath boundary', () => {
    const settings = regressionScenario.initialSettings;
    const compliance = regressionScenario.patientMechanics.complianceLPerCmH2O;
    const engine = new SimulationEngine(makeScenario(settings));
    engine.start();
    engine.advance(calculateBreathTiming(settings).cycleTimeSeconds);
    const beforeChange = engine.getSnapshot();
    const expectedNextVolumeAtOldPeep =
      (beforeChange.lungVolumeL + settings.tidalVolumeL) *
      Math.exp(-calculateBreathTiming(settings).expiratoryTimeSeconds / calculateTimeConstant(regressionScenario.patientMechanics));

    engine.updateSettings({ peepCmH2O: 6 });
    engine.advance(calculateBreathTiming(settings).cycleTimeSeconds);
    const afterChange = engine.getSnapshot();

    expect(afterChange.activeSettings.peepCmH2O).toBe(6);
    expect(afterChange.lungVolumeL + compliance * 6)
      .toBeCloseTo(expectedNextVolumeAtOldPeep + compliance * settings.peepCmH2O, 9);
    expect(afterChange.measurements.autoPeepCmH2O).toBeNull();
    expect(afterChange.autoPeepSafety.autoPeepCmH2O)
      .toBeCloseTo(Math.max(0, afterChange.lungVolumeL) / compliance, 10);
    expect(afterChange.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O)
      .toBeCloseTo((afterChange.lungVolumeL + compliance * (6 - settings.peepCmH2O)) / compliance, 10);
  });

  it('holds lung volume and airway pressure at total PEEP during expiratory hold', () => {
    const settings = regressionScenario.initialSettings;
    const mechanics = regressionScenario.patientMechanics;
    const engine = new SimulationEngine(makeScenario(settings, mechanics));
    expect(engine.getSnapshot().measurements.autoPeepCmH2O).toBeNull();
    engine.start();
    engine.requestExpiratoryHold();
    engine.advance(calculateBreathTiming(settings).cycleTimeSeconds);
    const heldState = engine.getSnapshot();
    expect(heldState.holdActive).toBe('expiratory');
    const residualAtHoldStart = heldState.lungVolumeL;
    const expectedAutoPeep = residualAtHoldStart / mechanics.complianceLPerCmH2O;
    const pressureAtHoldStart = heldState.waveforms.pressureCmH2O.at(-1)?.value ?? 0;
    const safetySampleAtHoldStart = heldState.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O;
    expect(pressureAtHoldStart).toBeCloseTo(settings.peepCmH2O + expectedAutoPeep, 10);

    engine.advance(0.5);
    const heldAfterHalfSecond = engine.getSnapshot();
    const heldPressure = heldAfterHalfSecond.waveforms.pressureCmH2O.at(-1)?.value ?? 0;
    expect(heldAfterHalfSecond.lungVolumeL).toBeCloseTo(residualAtHoldStart, 12);
    expect(heldPressure).toBeCloseTo(pressureAtHoldStart, 10);
    expect(heldAfterHalfSecond.waveforms.flowLps.at(-1)?.value).toBe(0);
    expect(heldAfterHalfSecond.autoPeepSafety.autoPeepCmH2O).toBeCloseTo(expectedAutoPeep, 10);
    expect(heldAfterHalfSecond.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O)
      .toBe(safetySampleAtHoldStart);
    engine.requestExpiratoryHold();
    const measured = engine.getSnapshot().measurements;
    expect(measured.autoPeepCmH2O?.value).toBeCloseTo(expectedAutoPeep, 10);
    expect(measured.totalPeepCmH2O?.value).toBeCloseTo(settings.peepCmH2O + expectedAutoPeep, 10);
    expect(engine.getSnapshot().autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O)
      .toBe(safetySampleAtHoldStart);
  });

  it('shows airway pressure at set PEEP during open expiration while alveolar pressure and flow decay', () => {
    const settings = regressionScenario.initialSettings;
    const mechanics = regressionScenario.patientMechanics;
    const engine = new SimulationEngine(makeScenario(settings, mechanics));
    engine.start();
    engine.advance(calculateBreathTiming(settings).inspiratoryTimeSeconds + 0.25);
    const earlier = engine.getSnapshot();
    const earlierAlveolarPressure = settings.peepCmH2O + earlier.lungVolumeL / mechanics.complianceLPerCmH2O;
    const earlierFlow = earlier.waveforms.flowLps.at(-1)?.value ?? 0;
    engine.advance(0.2);

    const later = engine.getSnapshot();
    const laterAlveolarPressure = settings.peepCmH2O + later.lungVolumeL / mechanics.complianceLPerCmH2O;
    const laterFlow = later.waveforms.flowLps.at(-1)?.value ?? 0;

    expect(later.phase).toBe('expiration');
    expect(earlier.waveforms.pressureCmH2O.at(-1)?.value).toBeCloseTo(settings.peepCmH2O, 10);
    expect(later.waveforms.pressureCmH2O.at(-1)?.value).toBeCloseTo(settings.peepCmH2O, 10);
    expect(later.lungVolumeL).toBeLessThan(earlier.lungVolumeL);
    expect(laterAlveolarPressure).toBeLessThan(earlierAlveolarPressure);
    expect(laterFlow).toBeLessThan(0);
    expect(laterFlow).toBeGreaterThan(earlierFlow);
    expect(later.autoPeepSafety.autoPeepCmH2O).toBeGreaterThan(0);
  });

  it('uses current residual volume to set expiratory flow at the waveform boundary', () => {
    const settings = regressionScenario.initialSettings;
    const mechanics = regressionScenario.patientMechanics;
    const initialVolume = 0.2;
    const engine = new SimulationEngine(makeScenario(settings, mechanics, initialVolume));
    engine.start();

    expect(engine.getSnapshot().waveforms.flowLps.at(-1)?.value)
      .toBeCloseTo(-initialVolume / calculateTimeConstant(mechanics), 10);
  });

  it('does not fail for a large delivered VT when AutoPEEP remains safe', () => {
    const settings = { ...regressionScenario.initialSettings, tidalVolumeL: 0.8, respiratoryRateBpm: 12 };
    const mechanics = { ...regressionScenario.patientMechanics, complianceLPerCmH2O: 1, airwayResistanceCmH2OPerLps: 0.03 };
    const scenario = makeScenario(settings, mechanics);
    scenario.autoPeepSafetyRules = { ...scenario.autoPeepSafetyRules, successDurationSeconds: 1e9 };
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.advance(60);

    expect(engine.getSnapshot().status).toBe('running');
    expect(engine.getSnapshot().error).toBeNull();
    expect(engine.getSnapshot().autoPeepSafety.autoPeepCmH2O).toBeLessThanOrEqual(5);
  });

  it('triggers a critical error after AutoPEEP remains above 5 cmH2O for 15 seconds', () => {
    const settings = regressionScenario.initialSettings;
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.3));
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorActive).toBe(false);
    engine.start();
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorActive).toBe(true);
    engine.advance(15);

    const failed = engine.getSnapshot();
    expect(failed.status).toBe('failed');
    expect(failed.error?.type).toBe('critical');
    if (failed.error?.type === 'critical') {
      expect(failed.error.durationSeconds).toBeCloseTo(15, 8);
      expect(failed.error.autoPeepCmH2O).toBeGreaterThan(5);
      expect(failed.error.thresholdCmH2O).toBe(5);
    }
  });

  it('freezes the critical timer while paused', () => {
    const engine = new SimulationEngine(makeScenario(regressionScenario.initialSettings, mechanicsForTau(3), 0.3));
    engine.start();
    engine.advance(1);
    engine.pause();
    const paused = engine.getSnapshot();
    engine.advance(5);

    expect(engine.getSnapshot().simulationTimeSeconds).toBe(paused.simulationTimeSeconds);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds)
      .toBe(paused.autoPeepSafety.criticalErrorElapsedSeconds);
    engine.start();
    engine.advance(0.5);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds)
      .toBeGreaterThan(paused.autoPeepSafety.criticalErrorElapsedSeconds);
  });

  it('clears accumulated exposure only after AutoPEEP returns to the acceptable range', () => {
    const settings = regressionScenario.initialSettings;
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.3));
    engine.start();
    const cycleSeconds = calculateBreathTiming(settings).cycleTimeSeconds;
    engine.advance(cycleSeconds);
    engine.advance(1);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBeGreaterThan(0);
    engine.updateSettings({ respiratoryRateBpm: 8 });
    engine.advance(cycleSeconds);
    expect(engine.getSnapshot().activeSettings.respiratoryRateBpm).toBe(8);
    engine.advance(calculateBreathTiming({ ...settings, respiratoryRateBpm: 8 }).cycleTimeSeconds);

    expect(engine.getSnapshot().autoPeepSafety.criticalErrorActive).toBe(false);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
  });

  it('treats an end-expiratory AutoPEEP of 5 cmH2O or less as safe', () => {
    const safeSettings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 8 };
    const engine = new SimulationEngine(makeScenario(safeSettings, mechanicsForTau(3), 0.25));
    const beforeStart = engine.getSnapshot();
    expect(beforeStart.autoPeepSafety.autoPeepCmH2O).toBe(5);
    expect(beforeStart.autoPeepSafety.criticalErrorActive).toBe(false);
    engine.start();
    engine.advance(5);

    expect(engine.getSnapshot().status).toBe('running');
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
  });

  it('does not start unsafe exposure for a small increase that remains acceptable', () => {
    const settings = {
      ...regressionScenario.initialSettings,
      tidalVolumeL: 0.1,
      respiratoryRateBpm: 30,
      inspiratoryFlowLps: 1,
    };
    const initialVolumeL = 0.075;
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), initialVolumeL));
    engine.start();
    engine.advance(calculateBreathTiming(settings).cycleTimeSeconds);

    const state = engine.getSnapshot();
    expect(state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeGreaterThan(initialVolumeL / 0.05);
    expect(state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O)
      .toBeLessThanOrEqual(regressionScenario.autoPeepSafetyRules.acceptableAutoPeepCmH2O);
    expect(state.autoPeepSafety.criticalErrorActive).toBe(false);
    expect(state.autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
  });

  it('starts the critical timer when a settings change raises end-expiratory AutoPEEP above 5', () => {
    const safeSettings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 8 };
    const lowRateCycle = calculateBreathTiming(safeSettings).cycleTimeSeconds;
    const highRateSettings = { ...safeSettings, respiratoryRateBpm: 35 };
    const highRateCycle = calculateBreathTiming(highRateSettings).cycleTimeSeconds;
    const engine = new SimulationEngine(makeScenario(safeSettings, mechanicsForTau(3)));
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: highRateSettings.respiratoryRateBpm });
    engine.advance(lowRateCycle);
    expect(engine.getSnapshot().activeSettings.respiratoryRateBpm).toBe(35);
    engine.advance(highRateCycle * 2 + 0.1);
    expect(engine.getSnapshot().autoPeepSafety.autoPeepCmH2O).toBeGreaterThan(5);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorActive).toBe(true);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBeGreaterThan(0);
  });

  it('does not treat a normal inspiratory pressure increase as AutoPEEP exposure', () => {
    const settings = { ...regressionScenario.initialSettings, inspiratoryFlowLps: 3 };
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.1));
    engine.start();
    engine.advance(calculateBreathTiming(settings).inspiratoryTimeSeconds);

    const state = engine.getSnapshot();
    expect(state.measurements.peakInspiratoryPressureCmH2O?.value).toBeGreaterThan(30);
    expect(state.autoPeepSafety.autoPeepCmH2O).toBeLessThan(5);
    expect(state.autoPeepSafety.criticalErrorActive).toBe(false);
    expect(state.autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
  });

  it.each([
    {
      intervention: 'lower respiratory rate',
      settings: { ...regressionScenario.initialSettings, respiratoryRateBpm: 24 },
      changes: { respiratoryRateBpm: 8 },
    },
    {
      intervention: 'reduce delivered tidal volume',
      settings: { ...regressionScenario.initialSettings, respiratoryRateBpm: 24 },
      changes: { tidalVolumeL: 0.2 },
    },
    {
      intervention: 'shorten inspiratory time',
      settings: { ...regressionScenario.initialSettings, respiratoryRateBpm: 18, inspiratoryFlowLps: 0.6 },
      changes: { inspiratoryFlowLps: 3 },
    },
  ])('recognizes recovery after clinicians $intervention', ({ settings, changes }) => {
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.4));
    const originalCycle = calculateBreathTiming(settings).cycleTimeSeconds;
    const sampleAlignedOriginalCycle = Math.ceil(originalCycle * 100) / 100;
    engine.start();
    engine.advance(sampleAlignedOriginalCycle);
    engine.updateSettings(changes);
    engine.advance(sampleAlignedOriginalCycle);

    const evaluating = engine.getSnapshot();
    expect(evaluating.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeGreaterThan(5);
    expect(evaluating.autoPeepSafety.recoveryEvaluationActive).toBe(true);
    expect(evaluating.autoPeepSafety.hyperinflationStatus).toBe('recovering');
    const exposureBeforeEvaluation = evaluating.autoPeepSafety.criticalErrorElapsedSeconds;
    const recoveryTimeBefore = evaluating.autoPeepSafety.recoveryEvaluationElapsedSeconds;

    engine.advance(1);
    const oneSecondLater = engine.getSnapshot();
    expect(oneSecondLater.autoPeepSafety.criticalErrorElapsedSeconds).toBe(exposureBeforeEvaluation);
    expect(oneSecondLater.autoPeepSafety.recoveryEvaluationElapsedSeconds - recoveryTimeBefore).toBeCloseTo(1, 8);

    const changedCycle = calculateBreathTiming(evaluating.activeSettings).cycleTimeSeconds;
    engine.advance(Math.ceil(changedCycle * 100) / 100);
    const measured = engine.getSnapshot();
    expect(measured.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O)
      .toBeLessThan(evaluating.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O);
    expect(
      measured.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O <=
        regressionScenario.autoPeepSafetyRules.acceptableAutoPeepCmH2O ||
      measured.autoPeepSafety.recoveryHasConfirmedImprovement,
    ).toBe(true);
  });

  it('does not qualify a larger I:E ratio when absolute expiratory time is unchanged', () => {
    const settings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 24 };
    const originalTiming = calculateBreathTiming(settings);
    const fasterFlow = { ...settings, inspiratoryFlowLps: 3 };
    const sameExpiratoryTimeRate = 60 /
      (fasterFlow.tidalVolumeL / fasterFlow.inspiratoryFlowLps + originalTiming.expiratoryTimeSeconds);
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.3));
    const cycle = originalTiming.cycleTimeSeconds;
    engine.start();
    engine.advance(cycle);
    const timerBeforeChange = engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds;
    engine.updateSettings({
      inspiratoryFlowLps: fasterFlow.inspiratoryFlowLps,
      respiratoryRateBpm: sameExpiratoryTimeRate,
    });
    engine.advance(cycle);

    const changed = engine.getSnapshot();
    expect(calculateBreathTiming(changed.activeSettings).expiratoryTimeSeconds)
      .toBeCloseTo(originalTiming.expiratoryTimeSeconds, 10);
    expect(changed.autoPeepSafety.recoveryEvaluationActive).toBe(false);
    expect(changed.autoPeepSafety.criticalErrorElapsedSeconds).toBeGreaterThan(timerBeforeChange);
  });

  it('keeps the terminal plateau limit active during a recovery evaluation', () => {
    const settings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 24 };
    const scenario = makeScenario(settings, mechanicsForTau(3), 0.3);
    scenario.autoPeepSafetyRules = { ...scenario.autoPeepSafetyRules, terminalPplatCmH2O: 16.8 };
    const engine = new SimulationEngine(scenario);
    const cycle = calculateBreathTiming(settings).cycleTimeSeconds;
    engine.start();
    engine.advance(cycle);
    engine.updateSettings({ respiratoryRateBpm: 8 });
    engine.advance(cycle);
    expect(engine.getSnapshot().autoPeepSafety.recoveryEvaluationActive).toBe(true);

    engine.advance(calculateBreathTiming(engine.getSnapshot().activeSettings).inspiratoryTimeSeconds + 0.01);
    const failed = engine.getSnapshot();
    expect(failed.status).toBe('failed');
    expect(failed.error?.type).toBe('terminal');
  });

  it('bounds cumulative recovery evaluation despite repeated small setting changes', () => {
    const settings = { ...regressionScenario.initialSettings, respiratoryRateBpm: 40 };
    const scenario = makeScenario(settings, mechanicsForTau(3), 0.3);
    scenario.autoPeepSafetyRules = {
      ...scenario.autoPeepSafetyRules,
      maximumUnsafeExposureSeconds: 30,
      successDurationSeconds: 1e9,
    };
    const engine = new SimulationEngine(scenario);
    const cycle = calculateBreathTiming(settings).cycleTimeSeconds;
    engine.start();
    engine.advance(cycle);
    engine.updateSettings({ tidalVolumeL: 0.1 });
    engine.advance(cycle);
    expect(engine.getSnapshot().autoPeepSafety.recoveryEvaluationActive).toBe(true);

    for (let index = 1; index <= 8; index += 1) {
      engine.updateSettings({ fio2Percent: 40 + index });
      engine.advance(cycle);
    }

    const afterRepeatedChanges = engine.getSnapshot();
    expect(afterRepeatedChanges.autoPeepSafety.recoveryEvaluationActive).toBe(false);
    expect(afterRepeatedChanges.autoPeepSafety.recoveryEvaluationElapsedSeconds)
      .toBeCloseTo(scenario.autoPeepSafetyRules.maximumRecoveryEvaluationSeconds, 8);
    expect(afterRepeatedChanges.status).toBe('running');
  });

  it('completes after end-expiratory AutoPEEP stays below 2 cmH2O for 15 seconds', () => {
    const settings = regressionScenario.initialSettings;
    const engine = new SimulationEngine(makeScenario(settings, mechanicsForTau(3), 0.3));
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 8 });
    engine.advance(30);

    const passed = engine.getSnapshot();
    expect(passed.status).toBe('completed');
    expect(passed.success?.initialAutoPeepCmH2O).toBeCloseTo(6, 10);
    expect(passed.success?.autoPeepCmH2O).toBeLessThan(2);
    expect(passed.success?.initialSettings.respiratoryRateBpm).toBe(24);
    expect(passed.success?.settingsAtSuccess.respiratoryRateBpm).toBe(8);
  });

  it('continues in sandbox mode without passing or failing after success', () => {
    const engine = new SimulationEngine(makeScenario(regressionScenario.initialSettings, mechanicsForTau(3), 0.3));
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 8 });
    engine.advance(30);
    expect(engine.getSnapshot().status).toBe('completed');

    expect(engine.continueInSandbox()).toBe(true);
    expect(engine.getSnapshot().status).toBe('running');
    expect(engine.getSnapshot().sandboxMode).toBe(true);
    engine.advance(60);
    expect(engine.getSnapshot().status).toBe('running');
    expect(engine.getSnapshot().error).toBeNull();
    expect(engine.getSnapshot().success).toBeNull();
  });

  it('retains the terminal Pplat backstop without exposing a predicted plateau value', () => {
    const settings = regressionScenario.initialSettings;
    const engine = new SimulationEngine(makeScenario(settings, regressionScenario.patientMechanics, 0.99));
    engine.start();
    engine.advance(calculateBreathTiming(settings).inspiratoryTimeSeconds);

    const failed = engine.getSnapshot();
    expect(failed.status).toBe('failed');
    expect(failed.error?.type).toBe('terminal');
    if (failed.error?.type === 'terminal') {
      expect(failed.error.plateauPressureCmH2O).toBeCloseTo(30, 8);
      expect(failed.error.thresholdCmH2O).toBe(30);
    }
    expect('predictedPlateauPressureCmH2O' in failed.autoPeepSafety).toBe(false);
  });

  it('freezes the clock, waveforms, and measurements after failure', () => {
    const engine = new SimulationEngine(makeScenario(undefined, mechanicsForTau(3), 0.3));
    engine.start();
    engine.advance(15);
    const before = engine.getSnapshot();
    expect(before.status).toBe('failed');
    expect(before.error?.type).toBe('critical');
    engine.advance(3);
    const after = engine.getSnapshot();

    expect(after.simulationTimeSeconds).toBe(before.simulationTimeSeconds);
    expect(after.waveforms).toEqual(before.waveforms);
    expect(after.measurements).toEqual(before.measurements);
  });

  it('restores the scenario initial state and safety timers on retry', () => {
    const scenario = makeScenario(undefined, mechanicsForTau(3), 0.3);
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.advance(15);
    expect(engine.getSnapshot().status).toBe('failed');
    engine.reset();
    const reset = engine.getSnapshot();

    expect(reset.status).toBe('ready');
    expect(reset.simulationTimeSeconds).toBe(0);
    expect(reset.settings).toEqual(scenario.initialSettings);
    expect(reset.lungVolumeL).toBe(0.3);
    expect(reset.waveforms.pressureCmH2O).toHaveLength(0);
    expect(reset.autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
    expect(reset.error).toBeNull();
  });
});
