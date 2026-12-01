import { describe, expect, it } from 'vitest';
import type { FlowPattern, SimulationScenario, VentilatorSettings } from '../domain';
import { elasticPressure, instantaneousCompliance } from '../engine/elasticMechanics';
import { FLOW_PATTERNS } from '../engine/inspiratoryFlow';
import { predictRegionalMechanics, sum } from '../engine/parallelMechanics';
import { RegionalLungModel } from '../engine/regionalLungModel';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { resistanceOnlySevereAsthmaFixture as scenario } from '../engine/testFixtures';

const initial = scenario.initialSettings;
const safeSettings: { flowPattern: FlowPattern; respiratoryRateBpm: number; tidalVolumeL: number; peakLpm: number }[] = [
  { flowPattern: 'square', respiratoryRateBpm: 9, tidalVolumeL: 0.42, peakLpm: 80 },
  { flowPattern: 'full-ramp', respiratoryRateBpm: 10, tidalVolumeL: 0.42, peakLpm: 60 },
  { flowPattern: 'half-ramp', respiratoryRateBpm: 10, tidalVolumeL: 0.42, peakLpm: 40 },
  { flowPattern: 'sine', respiratoryRateBpm: 10, tidalVolumeL: 0.42, peakLpm: 40 },
];

describe('Severe Asthma with parallel compartments', () => {
  it('uses periodic regional starting volumes and preserves both compartments through a PEEP change', () => {
    const engine = new SimulationEngine(scenario);
    const ready = engine.getSnapshot();
    expect(ready.totalTrappedVolumeL).toBeCloseTo(0.352343, 5);
    expect(ready.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeCloseTo(8.80858, 4);
    expect(ready.regions?.map((region) => region.alveolarCo2MmHg)).toEqual([55, 55]);
    expect(ready.gasExchange?.systemicCo2MmHg).toBe(55);
    expect(ready.measurements.expiratoryTimeConstantSeconds).toBeNull();
    expect(ready.measurements.totalPeepCmH2O).toBeNull();
    engine.updateSettings({ peepCmH2O: 9 });
    engine.start();
    const next = engine.getSnapshot();
    expect(next.regions?.map((region) => region.volumeL)).toEqual(ready.regions?.map((region) => region.volumeL));
    expect(next.regionalGasInventory).toEqual(ready.regionalGasInventory);
    expect(next.lungVolumeL).toBeCloseTo(ready.lungVolumeL - 0.04 * 6, 11);
    expect(next.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeLessThan(5);
    expect(next.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeCloseTo(8.80858, 4);
    expect(next.autoPeepSafety.hyperinflationStatus).toBe('persistently-elevated');
    expect(next.autoPeepSafety.successConditionActive).toBe(false);
  });

  it('samples the nonlinear starting breath and still requires an intervention', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.advance(0.86);
    const early = engine.getSnapshot(false);
    expect(early.regions!.map((region) => region.expiration.flowLimited)).toEqual([false, true]);
    expect(early.regions![0].endInspiratoryVolumeL).toBeCloseTo(0.30794, 4);
    expect(early.regions![1].endInspiratoryVolumeL).toBeCloseTo(0.58440, 4);
    expect(early.regions![0].inspiredVolumeL).toBeCloseTo(0.25342, 4);
    expect(early.regions![1].inspiredVolumeL).toBeCloseTo(0.16658, 4);
    early.regions!.forEach((region, i) => {
      const mechanics = scenario.compartments![i];
      const deltaP = elasticPressure(region.endInspiratoryVolumeL!, mechanics) - elasticPressure(region.elastic.tidalStartVolumeL, mechanics);
      expect(region.elastic.endInspiratoryComplianceLPerCmH2O).toBeCloseTo(instantaneousCompliance(region.endInspiratoryVolumeL!, mechanics), 10);
      expect(region.elastic.tidalComplianceLPerCmH2O).toBeCloseTo(region.inspiredVolumeL! / deltaP, 12);
    });
    engine.advance(3.45);
    expect(engine.getSnapshot(false).measurements.endTidalCo2MmHg?.value).toBeCloseTo(50.80, 2);
    engine.advance(60);
    expect(engine.getSnapshot(false).error).toMatchObject({ type: 'critical', thresholdCmH2O: 5 });
  });

  it('samples the actual inspiratory hold pressure and flags an early release', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(0.96);
    const holding = engine.getSnapshot();
    const sampledPressure = holding.waveforms.pressureCmH2O.at(-1)?.value;
    expect(holding.holdActive).toBe('inspiratory');
    expect(holding.waveforms.flowLps.at(-1)?.value).toBe(0);
    expect(Math.abs(sum(holding.regions!.map((region) => region.flowLps)))).toBeLessThan(1e-9);
    expect(holding.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(32.58, 2);
    expect(holding.measurements.peakInspiratoryPressureCmH2O?.timestampSeconds).toBeCloseTo(0.05, 10);
    expect(holding.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(0.42, 10);
    engine.requestInspiratoryHold();
    const released = engine.getSnapshot();
    expect(released.measurements.plateauPressureCmH2O?.value).toBe(sampledPressure);
    expect(released.measurements.plateauPressureCmH2O?.incompleteEquilibration).toBe(true);
    expect(released.measurements.airwayResistanceCmH2OPerLps).toBeNull();
  });

  it('records an equilibrated inspiratory hold and samples a separate expiratory hold measurement', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(10.85);
    expect(engine.getSnapshot().measurements.plateauPressureCmH2O?.value).toBeCloseTo(23.32, 2);
    expect(engine.getSnapshot().measurements.plateauPressureCmH2O?.incompleteEquilibration).toBeUndefined();
    engine.requestExpiratoryHold();
    engine.advance(3.6);
    const before = engine.getSnapshot();
    expect(before.holdActive).toBe('expiratory');
    engine.advance(0.5);
    const later = engine.getSnapshot();
    expect(later.totalTrappedVolumeL).toBe(before.totalTrappedVolumeL);
    expect(later.lungVolumeL).toBeCloseTo(before.lungVolumeL, 10);
    expect(later.regions![0].volumeL).toBeGreaterThan(before.regions![0].volumeL);
    expect(later.regionalGasInventory?.eliminated).toBe(before.regionalGasInventory?.eliminated);
    expect(later.waveforms.flowLps.at(-1)?.value).toBe(0);
    engine.requestExpiratoryHold();
    const released = engine.getSnapshot();
    expect(released.measurements.totalPeepCmH2O?.value).toBe(later.waveforms.pressureCmH2O.at(-1)?.value);
    expect(released.measurements.totalPeepCmH2O?.incompleteEquilibration).toBe(true);
    expect(released.measurements.drivingPressureCmH2O?.incompleteEquilibration).toBe(true);
    expect(released.measurements.autoPeepCmH2O?.value).not.toBeCloseTo(later.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O, 2);
  });

  it('prevents global readings and PEEP changes from masking worsening regional trapping', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 8, peepCmH2O: 4, tidalVolumeL: 0.4, flowPattern: 'square', inspiratoryFlowLps: 80 / 60 });
    engine.advance(61);
    const state = engine.getSnapshot();
    expect(state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeLessThan(5);
    expect(state.error).toMatchObject({ type: 'critical', regionalTrapping: true });
    expect(state.success).toBeNull();
  });

  it('rejects increasing regional stiffness despite adequate global tidal volume and low AutoPEEP', () => {
    const engine = new SimulationEngine({
      ...scenario, initialSettings: { ...initial, tidalVolumeL: 0.32 },
    });
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 8, tidalVolumeL: 0.44, inspiratoryFlowLps: 80 / 60, flowPattern: 'square' });
    engine.advance(38);
    const state = engine.getSnapshot(false);
    expect(state.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(0.44, 10);
    expect(state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeLessThan(5);
    expect(state.completionBlockers).toEqual(['regional-overdistension']);
    engine.advance(33);
    expect(engine.getSnapshot(false).error).toMatchObject({ type: 'critical', regionalTrapping: false, regionalOverdistension: true });
  });

  it.each([55, 115])('enforces CO₂ safety even without EtCO₂ at %s mmHg starting systemic CO₂ and restores all reservoirs', (co2) => {
    const lowVentilation: SimulationScenario = {
      ...scenario,
      initialSettings: { ...initial, tidalVolumeL: 0.08 },
      gasExchange: { ...scenario.gasExchange!, initialAlveolarCo2MmHg: co2 },
    };
    const engine = new SimulationEngine(lowVentilation);
    const ready = engine.getSnapshot();
    engine.start();
    engine.advance(8);
    expect(engine.getSnapshot().measurements.endTidalCo2MmHg).toBeNull();
    engine.pause();
    const paused = engine.getSnapshot();
    engine.advance(9);
    expect(engine.getSnapshot()).toEqual(paused);
    engine.start();
    engine.advance(30);
    const failed = engine.getSnapshot();
    expect(failed.error).toMatchObject({ type: 'co2', reason: co2 === 115 ? 'critical-hypercapnia' : 'no-effective-ventilation' });
    expect(failed.measurements.endTidalCo2MmHg).toBeNull();
    engine.advance(10);
    expect(engine.getSnapshot()).toEqual(failed);
    engine.reset();
    expect(engine.getSnapshot()).toEqual(ready);
  });

  it('separates systemic CO₂ from the valid mixed sensor sample', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    const { cycleTimeSeconds } = calculateBreathTiming(initial);
    engine.advance(cycleTimeSeconds * 4 + 0.02);
    const state = engine.getSnapshot();
    expect(state.measurements.endTidalCo2MmHg?.value).toBeGreaterThan(0);
    expect(state.measurements.endTidalCo2MmHg?.value).not.toBeCloseTo(state.gasExchange!.systemicCo2MmHg!, 1);
    expect(state.regionalGasInventory?.eliminated).toBeGreaterThan(0);
    expect(state.regions![0].traces.flowLps.some((point) => point.value < 0)).toBe(true);
  });

  it.each(safeSettings)('passes full outcomes with $flowPattern and reports regional changes', ({ peakLpm, ...settings }) => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.updateSettings({ ...settings, inspiratoryFlowLps: peakLpm / 60 });
    engine.advance(95);
    const state = engine.getSnapshot(false);
    expect(state.error).toBeNull();
    expect(state.status).toBe('completed');
    expect(state.success?.regionalChanges).toHaveLength(2);
    expect(state.success!.regionalChanges![1].finalAutoPeepCmH2O).toBeLessThan(state.success!.regionalChanges![1].initialAutoPeepCmH2O);
    expect(state.success?.gasExchange?.systemic).toBe(true);
    const unassessedPeak = state.success?.unassessedPeakPressureAbovePeepCmH2O;
    if (settings.flowPattern === 'square') {
      const peaks = state.measurementHistory.filter(({ metric }) => metric === 'peakInspiratoryPressureCmH2O');
      expect(unassessedPeak).toBeCloseTo(Math.max(...peaks.map(({ record }) => record.value)) - initial.peepCmH2O, 9);
      expect(unassessedPeak).toBeGreaterThan(30);
    } else {
      expect(unassessedPeak).toBeUndefined();
    }
  });

  it('explains why AutoPEEP of 1.6 does not start the countdown, then starts it once ventilation qualifies', () => {
    const engine = new SimulationEngine(scenario);
    expect(engine.getSnapshot(false).completionBlockers).toBeNull();
    engine.start();
    expect(engine.getSnapshot(false).completionBlockers).toBeNull();
    engine.updateSettings({ respiratoryRateBpm: 6, flowPattern: 'square', inspiratoryFlowLps: 80 / 60 });
    engine.advance(58);
    const lowRate = engine.getSnapshot(false);
    expect(lowRate.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeCloseTo(1.6, 1);
    expect(lowRate.gasExchange?.lastBreathAlveolarVentilationLpm).toBeCloseTo(1.56, 2);
    expect(lowRate.completionBlockers).toEqual(['alveolar-ventilation']);
    expect(lowRate.autoPeepSafety.successConditionActive).toBe(false);
    expect(lowRate.status).toBe('running');

    engine.updateSettings({ respiratoryRateBpm: 9 });
    engine.advance(7);
    expect(engine.getSnapshot(false).completionBlockers).toBeNull();
    engine.advance(14);
    const recovering = engine.getSnapshot(false);
    expect(recovering.completionBlockers).toEqual([]);
    expect(recovering.autoPeepSafety.successConditionActive).toBe(true);
    expect(recovering.autoPeepSafety.successConditionElapsedSeconds).toBeGreaterThan(0);
    engine.advance(20);
    expect(engine.getSnapshot(false)).toMatchObject({ status: 'completed', completionBlockers: [] });
  });

  it('reports the distension check when higher set PEEP makes intrinsic PEEP appear low', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 9, peepCmH2O: 7, flowPattern: 'square', inspiratoryFlowLps: 80 / 60 });
    engine.advance(50);
    const state = engine.getSnapshot(false);
    expect(state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O).toBeLessThan(5);
    expect(state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O).toBeGreaterThan(5);
    expect(state.completionBlockers).toContain('absolute-distension');
    expect(state.autoPeepSafety.successConditionActive).toBe(false);
  });

  it('reports multiple unmet objectives for the same breath', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 6, tidalVolumeL: 0.25, peepCmH2O: 8, flowPattern: 'square', inspiratoryFlowLps: 80 / 60 });
    engine.advance(45);
    const state = engine.getSnapshot(false);
    expect(state.completionBlockers).toEqual(expect.arrayContaining(['absolute-distension', 'alveolar-ventilation']));
    expect(state.autoPeepSafety.successConditionActive).toBe(false);
  });

  it.each([
    { hold: 'equilibrated', feedback: false },
    { hold: 'released early', feedback: false },
    { hold: 'before settings change', feedback: true },
    { hold: 'after returning to lower pressure', feedback: true },
  ])('gives the expected debrief after an inspiratory hold $hold', ({ hold, feedback }) => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    if (hold === 'before settings change') {
      engine.requestInspiratoryHold();
      engine.advance(10.85);
    }
    engine.updateSettings({ respiratoryRateBpm: 9, flowPattern: 'square', inspiratoryFlowLps: 80 / 60 });
    if (hold !== 'before settings change') {
      engine.advance(4.30);
      if (hold === 'after returning to lower pressure') {
        engine.updateSettings({ respiratoryRateBpm: 10, flowPattern: 'full-ramp', inspiratoryFlowLps: 1 });
        engine.advance(6.7);
      }
      expect(engine.requestInspiratoryHold()).toBe(true);
      if (hold === 'released early') {
        engine.advance(0.36);
        expect(engine.requestInspiratoryHold()).toBe(true);
      } else {
        engine.advance(11);
      }
    }
    const plateau = engine.getSnapshot(false).measurements.plateauPressureCmH2O;
    expect(plateau).not.toBeNull();
    expect(Boolean(plateau?.incompleteEquilibration)).toBe(hold === 'released early');
    engine.advance(120);
    const state = engine.getSnapshot(false);
    expect(state.status).toBe('completed');
    expect((state.success?.unassessedPeakPressureAbovePeepCmH2O ?? 0) > 30).toBe(feedback);
    expect((state.success?.incompletePressureAssessmentCmH2O ?? 0) > 30).toBe(hold === 'released early');
  });

  it('finds multiple mechanically eligible settings across all patterns, with forecasts leaving state untouched', () => {
    const lung = new RegionalLungModel(scenario);
    const before = lung.snapshot(true);
    const counts = new Map<FlowPattern, number>();
    for (const respiratoryRateBpm of [8, 9, 10, 11, 12, 13]) {
      for (const tidalVolumeL of [0.32, 0.36, 0.4, 0.42, 0.44, 0.48]) {
        for (const peakLpm of [40, 60, 80, 100, 120]) {
          for (const flowPattern of FLOW_PATTERNS) {
            const settings: VentilatorSettings = { ...initial, respiratoryRateBpm, tidalVolumeL, flowPattern, inspiratoryFlowLps: peakLpm / 60 };
            const prediction = predictRegionalMechanics(scenario.compartments!, lung.initialVolumes, settings, {
              stepSeconds: 0.02, circuitResistanceCmH2OPerLps: scenario.expiratoryCircuitResistanceCmH2OPerLps,
            });
            if (prediction.converged && prediction.autoPeepCmH2O <= 5 && prediction.plateauCmH2O < 30 &&
                lung.regionalWorsening(prediction.endExpiratoryVolumesL) <= 0.1) {
              counts.set(flowPattern, (counts.get(flowPattern) ?? 0) + 1);
            }
          }
        }
      }
    }
    for (const pattern of FLOW_PATTERNS) expect(counts.get(pattern)).toBeGreaterThan(1);
    expect(lung.forecastCo2(initial)).toBeGreaterThan(45);
    expect(lung.snapshot(true)).toEqual(before);
  }, 90_000);

  it('records synchronized airway pressure, external flow and fixed-reference volume for the ventilator loops', () => {
    const engine = new SimulationEngine(scenario);
    expect(engine.getSnapshot(false).ventilatorLoops).toBeUndefined();
    engine.start();
    engine.advance(2);
    const snapshot = engine.getSnapshot();
    const loop = snapshot.ventilatorLoops!.current!.samples;
    expect(loop.at(-1)?.volumeL).toBeCloseTo(sum(snapshot.regions!.map((region) => region.volumeL)), 12);
    expect(loop.at(-1)?.flowLps).toBe(snapshot.waveforms.flowLps.at(-1)?.value);
    expect(loop.at(-1)?.pressureCmH2O).toBe(snapshot.waveforms.pressureCmH2O.at(-1)?.value);
    expect(loop.some((sample) => sample.flowLps > 0 && sample.pressureCmH2O > initial.peepCmH2O)).toBe(true);
    expect(loop.some((sample) => sample.flowLps < 0 && sample.pressureCmH2O > initial.peepCmH2O)).toBe(true);
    expect(snapshot.regions![1].traces.unrestrictedExpirationLps.some((point) => point.value === null)).toBe(true);
    expect(snapshot.regions![1].expiration.flowLimited).toBe(true);
  });

  it('reports bounded nonconvergence and retains the terminal plateau boundary', () => {
    const engine = new SimulationEngine(scenario);
    engine.updateSettings({ tidalVolumeL: 0.48, respiratoryRateBpm: 30, peepCmH2O: 0, inspiratoryFlowLps: 20 / 60, flowPattern: 'half-ramp' });
    engine.start();
    expect(engine.getSnapshot(false).regionalPredictionLimits).toEqual({ mechanicsSeconds: 300, reason: 'not-yet-converged' });
    expect(engine.getSnapshot(false).autoPeepSafety.recoveryEvaluationActive).toBe(false);
    engine.advance(12);
    expect(engine.getSnapshot(false).error).toMatchObject({ type: 'terminal', thresholdCmH2O: 30 });
    const bounded = predictRegionalMechanics(scenario.compartments!, [0.045, 0.075], initial, { maximumSeconds: 12 });
    expect(bounded).toMatchObject({ converged: false });
    expect(bounded.simulatedSeconds).toBeGreaterThan(0);
    expect(bounded.simulatedSeconds).toBeLessThanOrEqual(12);
  });
});
