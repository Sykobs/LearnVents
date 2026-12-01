import { describe, expect, it } from 'vitest';
import type { GasExchangeConfiguration, VentilatorSettings } from '../domain';
import { estimateAlveolarVentilationLpm, integrateAlveolarCo2, predictAlveolarCo2MmHg } from './gasExchange';
import { predictSteadyStateHyperinflation } from './hyperinflationSafety';
import { SimulationEngine } from './simulationEngine';
import { legacySevereAsthmaFixture as severeAsthmaScenario, regressionScenario } from './testFixtures';
import { calculateBreathTiming } from './volumeControl';

const defaults = severeAsthmaScenario.gasExchange!;
const startingSettings = severeAsthmaScenario.initialSettings;
const clearanceTestConfiguration: GasExchangeConfiguration = {
  ...defaults,
  deadSpaceL: 0.12,
  co2ProductionMlPerMin: 180,
  completion: {
    ...defaults.completion,
    minimumTidalVolumeL: 0.3,
    maximumTidalVolumeL: 0.5,
    minimumAlveolarVentilationLpm: 2.25,
    maximumCo2MmHg: 70,
  },
};
const clearanceTestSettings: VentilatorSettings = {
  ...startingSettings,
  respiratoryRateBpm: 12,
  peepCmH2O: 5,
  inspiratoryFlowLps: 1.5,
  flowPattern: 'square',
};

function createEngine(settings: Partial<VentilatorSettings> = {}, gas: Partial<GasExchangeConfiguration> = {}, initialVolume = 0) {
  return new SimulationEngine({
    ...regressionScenario,
    initialSettings: { ...clearanceTestSettings, ...settings },
    initialLungVolumeAbovePeepL: initialVolume,
    patientMechanics: { ...regressionScenario.patientMechanics, airwayResistanceCmH2OPerLps: 60 },
    gasExchange: { ...clearanceTestConfiguration, ...gas },
  });
}

describe('CO₂ clearance and measurements', () => {
  it('predicts less alveolar ventilation with a lower rate or volume and no equilibrium at zero ventilation', () => {
    const baseline = estimateAlveolarVentilationLpm(0.42, 12, 0.12);
    expect(baseline).toBeCloseTo(3.6, 12);
    expect(estimateAlveolarVentilationLpm(0.42, 8, 0.12)).toBeLessThan(baseline);
    expect(estimateAlveolarVentilationLpm(0.32, 12, 0.12)).toBeLessThan(baseline);
    expect(estimateAlveolarVentilationLpm(0.1, 20, 0.12)).toBe(0);
    expect(predictAlveolarCo2MmHg(0, 180)).toBeNull();
  });

  it('approaches the analytical equilibrium under constant and breath-by-breath ventilation', () => {
    const ventilation = estimateAlveolarVentilationLpm(0.42, 12, 0.12);
    const predicted = predictAlveolarCo2MmHg(ventilation, 180)!;
    let co2 = 80;
    for (let step = 0; step < 2_000; step += 1) {
      co2 = integrateAlveolarCo2(co2, 1, ventilation / 60, 180, 10);
    }
    expect(co2).toBeCloseTo(predicted, 3);

    const engine = createEngine({}, { initialAlveolarCo2MmHg: 80 }, 0.24);
    engine.start();
    engine.advance(900);
    const gas = engine.getSnapshot().gasExchange!;
    expect(gas.lastBreathAlveolarVentilationLpm).toBeCloseTo(ventilation, 6);
    expect(Math.abs(gas.alveolarCo2MmHg - predicted)).toBeLessThan(1);
    expect(gas.trend[0].timeSeconds).toBeGreaterThanOrEqual(599);
  });

  it('reduces actual alveolar clearance when effective dead space increases', () => {
    const lowerDeadSpace = createEngine({}, {}, 0.24);
    const higherDeadSpace = createEngine({}, { deadSpaceL: 0.24 }, 0.24);
    for (const engine of [lowerDeadSpace, higherDeadSpace]) {
      engine.start();
      engine.advance(20);
    }
    const lower = lowerDeadSpace.getSnapshot().gasExchange!;
    const higher = higherDeadSpace.getSnapshot().gasExchange!;
    expect(higher.lastBreathAlveolarVentilationLpm).toBeLessThan(lower.lastBreathAlveolarVentilationLpm!);
    expect(higher.alveolarCo2MmHg).toBeGreaterThan(lower.alveolarCo2MmHg);
  });

  it('accumulates CO₂ progressively at low ventilation and preserves state across settings changes', () => {
    const engine = createEngine({ respiratoryRateBpm: 6, tidalVolumeL: 0.25 });
    engine.start();
    engine.advance(10);
    const first = engine.getSnapshot().gasExchange!.alveolarCo2MmHg;
    expect(first).toBeGreaterThan(55);
    expect(first).toBeLessThan(60);
    engine.updateSettings({ respiratoryRateBpm: 12 });
    expect(engine.getSnapshot().gasExchange!.alveolarCo2MmHg).toBe(first);
    engine.advance(10);
    const changed = engine.getSnapshot();
    expect(changed.activeSettings.respiratoryRateBpm).toBe(12);
    expect(changed.gasExchange!.alveolarCo2MmHg).toBeGreaterThan(first);
    expect(changed.gasExchange!.alveolarCo2MmHg).toBeLessThan(65);
  });

  it('uses a zero baseline for inspiration and expired dead-space gas and measures EtCO₂ at end expiration', () => {
    const engine = createEngine({}, {}, 0.24);
    engine.start();
    engine.advance(0.3);
    expect(engine.getSnapshot().waveforms.capnographyMmHg.at(-1)?.value).toBe(0);
    engine.advance(1);
    const alveolarExpiration = engine.getSnapshot();
    expect(alveolarExpiration.waveforms.capnographyMmHg.at(-1)?.value).toBeGreaterThan(0);
    expect(alveolarExpiration.measurements.endTidalCo2MmHg).toBeNull();
    engine.advance(3.7);
    const measured = engine.getSnapshot();
    expect(measured.measurements.endTidalCo2MmHg?.timestampSeconds).toBe(5);
    expect(measured.measurements.endTidalCo2MmHg?.value).toBeCloseTo(measured.gasExchange!.alveolarCo2MmHg, 9);
    engine.advance(0.05);
    const next = engine.getSnapshot();
    expect(next.waveforms.capnographyMmHg.at(-1)?.value).toBe(0);
    expect(next.measurements.endTidalCo2MmHg).toEqual(measured.measurements.endTidalCo2MmHg);
  });

  it.each(['inspiratory', 'expiratory'] as const)('produces CO₂ and stops clearance during an %s hold', (hold) => {
    const engine = createEngine({}, {}, 0.24);
    engine.start();
    if (hold === 'inspiratory') engine.requestInspiratoryHold();
    else engine.requestExpiratoryHold();
    engine.advance(hold === 'inspiratory' ? 0.4 : 5);
    const before = engine.getSnapshot();
    expect(before.holdActive).toBe(hold);
    engine.advance(2);
    const held = engine.getSnapshot();
    expect(held.lungVolumeL).toBe(before.lungVolumeL);
    expect(held.waveforms.capnographyMmHg.at(-1)?.value).toBe(0);
    expect(held.gasExchange!.alveolarCo2MmHg - before.gasExchange!.alveolarCo2MmHg)
      .toBeCloseTo(0.863 * 180 * 2 / (60 * 10), 9);
    expect(held.measurements.endTidalCo2MmHg).toEqual(before.measurements.endTidalCo2MmHg);
  });

  it('clears a stale EtCO₂ after an invalid expiration while keeping modelled CO₂', () => {
    const engine = createEngine({ respiratoryRateBpm: 10 }, {}, 0.24);
    engine.start();
    engine.updateSettings({ tidalVolumeL: 0.08 });
    engine.advance(6);
    expect(engine.getSnapshot().measurements.endTidalCo2MmHg).not.toBeNull();
    engine.advance(12);
    const state = engine.getSnapshot();
    expect(state.measurements.endTidalCo2MmHg).toBeNull();
    expect(state.gasExchange!.noVentilationAlarm).toBe(true);
    expect(state.gasExchange!.alveolarCo2MmHg).toBeGreaterThan(50);
  });
});

describe('CO₂ scenario safety and completion', () => {
  it('alarms and fails independently when no effective ventilation occurs, then restores all state on retry', () => {
    const engine = createEngine({ tidalVolumeL: 0.08 });
    const ready = engine.getSnapshot();
    engine.start();
    engine.advance(8);
    const beforePause = engine.getSnapshot();
    expect(beforePause.measurements.endTidalCo2MmHg).toBeNull();
    expect(beforePause.gasExchange?.noVentilationAlarm).toBe(true);
    expect(beforePause.gasExchange!.alveolarCo2MmHg).toBeCloseTo(55 + 0.863 * 180 * 8 / 600, 9);

    engine.pause();
    const paused = engine.getSnapshot();
    engine.advance(40);
    expect(engine.getSnapshot()).toEqual(paused);

    engine.start();
    engine.advance(22);
    const failed = engine.getSnapshot();
    expect(failed.error).toMatchObject({ type: 'co2', reason: 'no-effective-ventilation' });
    expect(failed.simulationTimeSeconds).toBeCloseTo(30, 8);
    engine.advance(30);
    expect(engine.getSnapshot()).toEqual(failed);
    engine.reset();
    expect(engine.getSnapshot()).toEqual(ready);
  });

  it('fails after 60 seconds of sustained elevation, below the critical CO₂ limit', () => {
    const engine = createEngine({ tidalVolumeL: 0.25, respiratoryRateBpm: 6 }, { initialAlveolarCo2MmHg: 94 });
    engine.start();
    engine.advance(59.99);
    expect(engine.getSnapshot().status).toBe('running');
    engine.advance(0.01);
    const failed = engine.getSnapshot();
    expect(failed.error).toMatchObject({ type: 'co2', reason: 'sustained-hypercapnia', thresholdMmHg: 90 });
    expect(failed.gasExchange!.alveolarCo2MmHg).toBeLessThan(110);
  });

  it('fails for 15 seconds of critical elevation even when EtCO₂ is unavailable', () => {
    const engine = createEngine({ tidalVolumeL: 0.08 }, { initialAlveolarCo2MmHg: 115 });
    engine.start();
    engine.advance(15);
    const failed = engine.getSnapshot();
    expect(failed.measurements.endTidalCo2MmHg).toBeNull();
    expect(failed.error).toMatchObject({ type: 'co2', reason: 'critical-hypercapnia', thresholdMmHg: 110 });
    expect(failed.simulationTimeSeconds).toBeCloseTo(15, 8);
  });

  it('temporarily suspends sustained CO₂ exposure for a promising change and confirms a declining end-expiratory trajectory', () => {
    const engine = createEngine({ tidalVolumeL: 0.3, respiratoryRateBpm: 6 }, { initialAlveolarCo2MmHg: 95 });
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 12 });
    engine.advance(10);
    const baseline = engine.getSnapshot().gasExchange!;
    expect(baseline.recoveryActive).toBe(true);
    expect(baseline.sustainedExposureSeconds).toBeCloseTo(10, 8);
    engine.advance(5);
    expect(engine.getSnapshot().gasExchange!.recoveryActive).toBe(true);
    engine.advance(5);
    const improved = engine.getSnapshot().gasExchange!;
    expect(improved.recoveryActive).toBe(true);
    expect(improved.alveolarCo2MmHg).toBeLessThan(baseline.alveolarCo2MmHg);
    expect(improved.sustainedExposureSeconds).toBeCloseTo(10, 8);
  });

  it('limits recovery time across repeated changes and resumes the accumulated timer', () => {
    const engine = createEngine(
      { tidalVolumeL: 0.3, respiratoryRateBpm: 6 },
      { initialAlveolarCo2MmHg: 98, co2DistributionVolumeL: 100, safety: {
        ...defaults.safety, maximumRecoveryEvaluationSeconds: 12, minimumRecoveryDropMmHg: 0.01,
      } },
    );
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 12 });
    engine.advance(10);
    expect(engine.getSnapshot().gasExchange!.recoveryActive).toBe(true);
    engine.updateSettings({ respiratoryRateBpm: 13 });
    engine.advance(5);
    engine.updateSettings({ respiratoryRateBpm: 14 });
    engine.advance(8);
    const capped = engine.getSnapshot().gasExchange!;
    expect(capped.recoveryActive).toBe(false);
    expect(capped.sustainedExposureSeconds).toBeCloseTo(11, 8);
  });

  it('continues the critical CO₂ timer during a recovery assessment', () => {
    const engine = createEngine(
      { tidalVolumeL: 0.3, respiratoryRateBpm: 6 },
      { initialAlveolarCo2MmHg: 120, co2DistributionVolumeL: 100 },
    );
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 12 });
    engine.advance(10);
    expect(engine.getSnapshot().gasExchange!.recoveryActive).toBe(true);
    engine.advance(5);
    const state = engine.getSnapshot();
    expect(state.error).toMatchObject({ type: 'co2', reason: 'critical-hypercapnia' });
    expect(state.simulationTimeSeconds).toBeCloseTo(15, 8);
  });

  it('blocks completion before CO₂ has risen when projected clearance is inadequate', () => {
    const engine = createEngine({ respiratoryRateBpm: 6, tidalVolumeL: 0.3 }, {}, 0.24);
    engine.start();
    engine.advance(45);
    const state = engine.getSnapshot();
    expect(state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeLessThan(2);
    expect(state.gasExchange!.alveolarCo2MmHg).toBeLessThan(70);
    expect(state.autoPeepSafety.successConditionActive).toBe(false);
    expect(state.status).toBe('running');
  });

  it('blocks completion outside the configured tidal volume range while preserving the existing failure conditions', () => {
    const engine = createEngine({ tidalVolumeL: 0.52, respiratoryRateBpm: 8 });
    engine.start();
    engine.advance(60);
    const state = engine.getSnapshot();
    expect(state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeLessThan(2);
    expect(state.gasExchange!.lastBreathAlveolarVentilationLpm).toBeCloseTo(3.2, 4);
    expect(state.gasExchange!.alveolarCo2MmHg).toBeLessThan(70);
    expect(state.error).toBeNull();
    expect(state.success).toBeNull();
  });

  it('preserves CO₂ when continuing a completed Severe Asthma scenario in sandbox', () => {
    const settings: VentilatorSettings = { ...startingSettings, respiratoryRateBpm: 9, inspiratoryFlowLps: 80 / 60, flowPattern: 'square' };
    const prediction = predictSteadyStateHyperinflation(settings, severeAsthmaScenario.patientMechanics);
    const ventilation = estimateAlveolarVentilationLpm(settings.tidalVolumeL, settings.respiratoryRateBpm, defaults.deadSpaceL);
    expect(prediction.autoPeepCmH2O).toBeLessThan(5);
    expect(ventilation).toBeGreaterThan(defaults.completion.minimumAlveolarVentilationLpm);
    expect(predictAlveolarCo2MmHg(ventilation, defaults.co2ProductionMlPerMin)).toBeLessThan(defaults.completion.maximumCo2MmHg);
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.updateSettings(settings);
    engine.advance(60);
    const completed = engine.getSnapshot();
    expect(completed.status).toBe('completed');
    expect(completed.success?.settingsAtSuccess.respiratoryRateBpm).toBe(9);
    expect(completed.success?.gasExchange?.alveolarVentilationLpm).toBeGreaterThan(2.25);
    expect(completed.success?.timeSeconds).toBeGreaterThan(15 + calculateBreathTiming(settings).cycleTimeSeconds);
    expect(engine.continueInSandbox()).toBe(true);
    expect(engine.getSnapshot().gasExchange!.alveolarCo2MmHg).toBe(completed.gasExchange!.alveolarCo2MmHg);
    engine.advance(20);
    const sandbox = engine.getSnapshot();
    expect(sandbox.status).toBe('running');
    expect(sandbox.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(settings.tidalVolumeL, 10);
  });
});
