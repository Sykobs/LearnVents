import { describe, expect, it } from 'vitest';
import type { FlowPattern, VentilatorSettings } from '../domain';
import { estimateAlveolarVentilationLpm, predictAlveolarCo2MmHg } from '../engine/gasExchange';
import { calculateSafetyEquivalentAutoPeepCmH2O, predictSteadyStateHyperinflation } from '../engine/hyperinflationSafety';
import { FLOW_PATTERNS } from '../engine/inspiratoryFlow';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateAlveolarPressureCmH2O, calculateTimeConstant } from '../engine/respiratoryMechanics';
import { calculatePredictedBodyWeightKg } from '../engine/tidalVolumeSafety';
import { calculateBreathTiming, validateVentilatorSettings } from '../engine/volumeControl';
import { legacySevereAsthmaFixture as severeAsthmaScenario } from '../engine/testFixtures';

const { initialSettings, patientMechanics, autoPeepSafetyRules: safety } = severeAsthmaScenario;
const gas = severeAsthmaScenario.gasExchange!;

const configurations = [
  { id: 1, rate: 14, tidalVolumeL: 0.42, autoPeep: 9.92, co2: 45.05 },
  { id: 2, rate: 10, tidalVolumeL: 0.36, autoPeep: 4.91, co2: 81.99 },
  { id: 3, rate: 9, tidalVolumeL: 0.42, autoPeep: 4.83, co2: 70.07 },
  { id: 4, rate: 8, tidalVolumeL: 0.36, autoPeep: 3.31, co2: 102.48 },
].map(({ rate, tidalVolumeL, ...expected }) => ({
  ...expected,
  settings: { ...initialSettings, respiratoryRateBpm: rate, tidalVolumeL, inspiratoryFlowLps: 80 / 60, flowPattern: 'square' } satisfies VentilatorSettings,
}));

function forecastCo2(settings: VentilatorSettings): number | null {
  return predictAlveolarCo2MmHg(
    estimateAlveolarVentilationLpm(settings.tidalVolumeL, settings.respiratoryRateBpm, gas.deadSpaceL),
    gas.co2ProductionMlPerMin,
  );
}

function completeAssessmentHolds(engine: SimulationEngine): void {
  const timing = calculateBreathTiming(initialSettings);
  engine.start();
  expect(engine.requestInspiratoryHold()).toBe(true);
  engine.advance(timing.inspiratoryTimeSeconds + 10);
  expect(engine.requestExpiratoryHold()).toBe(true);
  engine.advance(timing.expiratoryTimeSeconds + 10.01);
}

describe('severe asthma scenario definition', () => {
  it('sets the revised mechanics and calculates the periodic starting state', () => {
    expect(patientMechanics).toMatchObject({
      complianceLPerCmH2O: 0.04,
      airwayResistanceCmH2OPerLps: 30,
      expiratoryResistanceCmH2OPerLps: 137.5,
    });
    expect(calculateTimeConstant(patientMechanics)).toBe(5.5);
    expect(calculatePredictedBodyWeightKg(severeAsthmaScenario.patientProfile)).toBeCloseTo(60, 10);
    expect(initialSettings).toMatchObject({
      tidalVolumeL: 0.42, peepCmH2O: 3, respiratoryRateBpm: 14, inspiratoryFlowLps: 1,
      flowPattern: 'full-ramp', inspiratoryPauseSeconds: 0,
    });
    const timing = calculateBreathTiming(initialSettings);
    expect(timing.inspiratoryTimeSeconds).toBeCloseTo(0.84, 10);
    expect(timing.expiratoryTimeSeconds).toBeCloseTo(3.446, 3);
    const starting = new SimulationEngine(severeAsthmaScenario).getSnapshot();
    expect(starting.lungVolumeL).toBeCloseTo(0.482, 3);
    expect(starting.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeCloseTo(12.05, 2);
    expect(starting.measurements.autoPeepCmH2O).toBeNull();
    expect(starting.measurements.totalPeepCmH2O).toBeNull();
    expect(starting.measurements.plateauPressureCmH2O).toBeNull();
    expect(starting.gasExchange?.alveolarCo2MmHg).toBe(55);
    expect(forecastCo2(initialSettings)).toBeCloseTo(45.05, 2);
    expect(gas.completion.minimumTidalVolumeL).toBeCloseTo(0.24, 10);
    expect(gas.completion.maximumTidalVolumeL).toBeCloseTo(0.48, 10);
  });

  it('retains a clear negative expiratory flow late in the second breath', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    const { cycleTimeSeconds } = calculateBreathTiming(severeAsthmaScenario.initialSettings);
    engine.advance(2 * cycleTimeSeconds - 0.15);

    const endExpiratoryFlowLpm = (engine.getSnapshot().waveforms.flowLps.at(-1)?.value ?? 0) * 60;
    expect(endExpiratoryFlowLpm).toBeLessThan(-3);
  });

  it('measures the starting pressures through both holds during the assessment period', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    completeAssessmentHolds(engine);
    const { measurements, autoPeepSafety, status, maneuverEvents } = engine.getSnapshot();
    expect(maneuverEvents.map(({ mode, durationSeconds }) => [mode, Math.round(durationSeconds)]))
      .toEqual([['inspiratory', 10], ['expiratory', 10]]);
    expect(measurements.plateauPressureCmH2O?.value).toBeCloseTo(25.55, 2);
    expect(measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(45.05, 2);
    expect(measurements.totalPeepCmH2O?.value).toBeCloseTo(15.05, 2);
    expect(measurements.autoPeepCmH2O?.value).toBeCloseTo(12.05, 2);
    expect(measurements.exhaledTidalVolumeL?.value).toBeCloseTo(0.42, 10);
    expect(status).toBe('running');
    expect(autoPeepSafety.criticalErrorActive).toBe(false);
    expect(autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);
  });

  it('uses inspiratory resistance to locate the within-breath pressure peak', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.updateSettings({ inspiratoryFlowLps: 0.6, respiratoryRateBpm: 9 });
    engine.start();
    engine.advance(1.4);
    const peak = engine.getSnapshot().measurements.peakInspiratoryPressureCmH2O!;
    const peakFlowLps = 0.6 * (1 - 0.2 / 1.4);
    const inspiredL = (0.6 + peakFlowLps) * 0.2 / 2;
    const expectedPressure = 3 + (severeAsthmaScenario.initialLungVolumeAbovePeepL! + inspiredL) / 0.04 + peakFlowLps * 30;
    expect(peak.timestampSeconds).toBeCloseTo(0.2, 9);
    expect(peak.value).toBeCloseTo(expectedPressure, 9);
  });

  it('starts sustained exposure after assessment and retains the independent plateau alarm', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.advance(44.99);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorActive).toBe(false);
    engine.advance(0.02);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBeCloseTo(0.01, 8);
    engine.advance(15);
    expect(engine.getSnapshot().error).toMatchObject({ type: 'critical', timeSeconds: 60 });

    engine.reset();
    engine.updateSettings({ tidalVolumeL: 0.65 });
    engine.start();
    engine.advance(2);
    expect(engine.getSnapshot().error?.type).toBe('terminal');
  });

  it('stores clinical observations separately from model measurements', () => {
    expect(severeAsthmaScenario.scriptedObservations.length).toBeGreaterThan(0);
    expect(severeAsthmaScenario.scriptedObservations.every((item) => item.text.length > 0)).toBe(true);
    expect('measurements' in severeAsthmaScenario).toBe(false);
  });
});

describe('recalibrated severe asthma feasibility', () => {
  it.each(configurations)('matches the analytical results for configuration $id', ({ settings, autoPeep, co2 }) => {
    expect(predictSteadyStateHyperinflation(settings, patientMechanics).autoPeepCmH2O).toBeCloseTo(autoPeep, 2);
    expect(forecastCo2(settings)).toBeCloseTo(co2, 2);
  });

  it('reduces trapping with configuration 1 but still exceeds the AutoPEEP target', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.updateSettings(configurations[0].settings);
    engine.advance(55);
    const snapshot = engine.getSnapshot();
    expect(snapshot.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeCloseTo(9.92, 1);
    expect(snapshot.status).toBe('running');
    expect(snapshot.autoPeepSafety.criticalErrorActive).toBe(true);
  });

  it.each(configurations.slice(1, 3))('completes with configuration $id after assessment and both full holds', ({ settings }) => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    completeAssessmentHolds(engine);
    engine.advance(45.5 - engine.getSnapshot().simulationTimeSeconds);
    expect(engine.getSnapshot().autoPeepSafety.criticalErrorElapsedSeconds).toBeCloseTo(0.5, 8);
    engine.updateSettings(settings);
    engine.advance(8);
    expect(engine.getSnapshot().autoPeepSafety.recoveryEvaluationActive).toBe(true);
    engine.advance(65);
    const final = engine.getSnapshot();
    expect(final.status).toBe('completed');
    expect(final.error).toBeNull();
    expect(final.success?.settingsAtSuccess).toEqual(settings);
    expect(final.success!.autoPeepCmH2O).toBeLessThanOrEqual(5);
    expect(final.success!.gasExchange!.alveolarCo2MmHg).toBeLessThanOrEqual(85);
  });

  it('rejects configuration 4 on clearance before current CO₂ reaches its ceiling', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.updateSettings(configurations[3].settings);
    engine.advance(80);
    const snapshot = engine.getSnapshot();
    expect(snapshot.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeCloseTo(3.31, 1);
    expect(snapshot.gasExchange!.alveolarCo2MmHg).toBeLessThan(85);
    expect(forecastCo2(configurations[3].settings)).toBeGreaterThan(85);
    expect(snapshot.autoPeepSafety.successConditionActive).toBe(false);
    expect(snapshot.status).toBe('running');
  });

  it('approaches the preset CO₂ equilibrium as a breath-by-breath oscillation', () => {
    const engine = new SimulationEngine({
      ...severeAsthmaScenario,
      autoPeepSafetyRules: { ...safety, maximumUnsafeExposureSeconds: 2_000 },
    });
    engine.start();
    engine.advance(1_200);
    const { measurements, gasExchange } = engine.getSnapshot();
    const estimate = forecastCo2(initialSettings)!;
    expect(gasExchange!.lastBreathAlveolarVentilationLpm).toBeCloseTo(3.64, 8);
    expect(Math.abs(measurements.endTidalCo2MmHg!.value - estimate)).toBeLessThan(0.75);
    expect(Math.abs(gasExchange!.alveolarCo2MmHg - estimate)).toBeLessThan(0.75);
    engine.advance(1);
    expect(engine.getSnapshot().gasExchange!.alveolarCo2MmHg).not.toBe(gasExchange!.alveolarCo2MmHg);
  }, 15_000);

  it('finds multiple solutions over the supported controls and replays one per flow pattern', () => {
    const candidates = new Map<FlowPattern, VentilatorSettings>();
    const predictedCounts = new Map<FlowPattern, number>();
    for (let volumeMl = 250; volumeMl <= 800; volumeMl += 10) {
      const tidalVolumeL = volumeMl / 1000;
      if (tidalVolumeL < gas.completion.minimumTidalVolumeL - 1e-9 ||
          tidalVolumeL > gas.completion.maximumTidalVolumeL + 1e-9) continue;
      for (let rate = 6; rate <= 35; rate += 1) {
        const base = { ...initialSettings, tidalVolumeL, respiratoryRateBpm: rate };
        const co2 = forecastCo2(base);
        if (co2 === null || co2 > gas.completion.maximumCo2MmHg) continue;
        for (let flowLpm = 20; flowLpm <= 120; flowLpm += 5) {
          for (const flowPattern of FLOW_PATTERNS) {
            const settings = { ...base, inspiratoryFlowLps: flowLpm / 60, flowPattern };
            if (validateVentilatorSettings(settings)) continue;
            const prediction = predictSteadyStateHyperinflation(settings, patientMechanics);
            if (prediction.autoPeepCmH2O > safety.successAutoPeepThresholdCmH2O) continue;
            for (let peepCmH2O = 0; peepCmH2O <= 20; peepCmH2O += 1) {
              const steadyPlateau = calculateAlveolarPressureCmH2O(
                peepCmH2O, prediction.trappedVolumeL + tidalVolumeL, patientMechanics.complianceLPerCmH2O,
              );
              // Changing PEEP preserves the absolute volume of the first breath.
              const firstPlateau = calculateAlveolarPressureCmH2O(
                initialSettings.peepCmH2O, severeAsthmaScenario.initialLungVolumeAbovePeepL! + tidalVolumeL,
                patientMechanics.complianceLPerCmH2O,
              );
              const safetyEquivalent = calculateSafetyEquivalentAutoPeepCmH2O(
                prediction.trappedVolumeL, peepCmH2O, initialSettings.peepCmH2O, patientMechanics.complianceLPerCmH2O,
              );
              if (Math.max(firstPlateau, steadyPlateau) >= safety.terminalPplatCmH2O ||
                  safetyEquivalent > safety.successAutoPeepThresholdCmH2O) continue;
              predictedCounts.set(flowPattern, (predictedCounts.get(flowPattern) ?? 0) + 1);
              if (peepCmH2O === initialSettings.peepCmH2O && co2 <= 83 && prediction.autoPeepCmH2O <= 4.8 &&
                  !candidates.has(flowPattern)) candidates.set(flowPattern, settings);
            }
          }
        }
      }
    }
    for (const flowPattern of FLOW_PATTERNS) {
      expect(predictedCounts.get(flowPattern) ?? 0).toBeGreaterThan(1);
      const settings = candidates.get(flowPattern);
      expect(settings, flowPattern).toBeDefined();
      const engine = new SimulationEngine(severeAsthmaScenario);
      engine.start();
      engine.updateSettings(settings!);
      engine.advance(100);
      expect(engine.getSnapshot().status, JSON.stringify(settings)).toBe('completed');
    }
  });
});
