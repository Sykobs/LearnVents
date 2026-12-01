import { describe, expect, it } from 'vitest';
import type { FlowPattern, LungCompartment } from '../domain';
import { resistanceOnlySevereAsthmaFixture as severeAsthmaScenario } from './testFixtures';
import { FLOW_PATTERNS } from './inspiratoryFlow';
import { sum } from './parallelMechanics';
import { SimulationEngine } from './simulationEngine';
import { loopComparisonPatients, normalLoopCompartment } from './testFixtures';
import { displayLoopVolume } from './ventilatorLoopRecorder';
import { calculateBreathTiming } from './volumeControl';

function comparisonEngine(pattern: FlowPattern, compartments: readonly LungCompartment[] = [normalLoopCompartment], riseSeconds = 0) {
  const initialSettings = {
    ...severeAsthmaScenario.initialSettings, respiratoryRateBpm: 12, tidalVolumeL: 0.36,
    flowPattern: pattern, inspiratoryRiseTimeSeconds: riseSeconds,
  };
  const engine = new SimulationEngine({ ...severeAsthmaScenario, compartments, initialSettings, gasExchange: undefined });
  return { engine, initialSettings, timing: calculateBreathTiming(initialSettings) };
}

describe('breath-segmented ventilator loops', () => {
  it.each(FLOW_PATTERNS)('compares %s across all five passive reference patients', (pattern) => {
    const morphology = loopComparisonPatients.map(({ compartments }) => {
      const { engine, initialSettings, timing } = comparisonEngine(pattern, compartments);
      engine.start();
      engine.advance(timing.cycleTimeSeconds + 0.01);
      const breath = engine.getSnapshot().ventilatorLoops!.previous!;
      const first = breath.samples[0];
      const inspiratory = breath.samples.filter((sample) => sample.phase === 'inspiration');
      const last = breath.samples.at(-1)!;
      expect(first.volumeL).toBeCloseTo(breath.startVolumeL, 13);
      expect(inspiratory.at(-1)!.volumeL - first.volumeL).toBeCloseTo(initialSettings.tidalVolumeL, 11);
      expect(last.phase).toBe('expiration');
      expect(last.flowLps).toBeLessThan(0);
      expect(last.pressureCmH2O).toBeCloseTo(initialSettings.peepCmH2O - 2 * last.flowLps, 12);
      for (const sample of breath.samples) {
        expect(sum(sample.regions.map((region) => region.volumeL))).toBeCloseTo(sample.volumeL, 13);
        expect(sum(sample.regions.map((region) => region.flowLps))).toBeCloseTo(sample.flowLps, 12);
      }
      return { peak: Math.max(...inspiratory.map((sample) => sample.pressureCmH2O)), tail: last.flowLps };
    });
    const [normal, highResistance, lowCompliance, heterogeneous, severeAsthma] = morphology;
    expect(highResistance.peak).toBeGreaterThan(normal.peak);
    expect(lowCompliance.peak).toBeGreaterThan(normal.peak);
    expect(highResistance.tail).toBeLessThan(normal.tail);
    expect(heterogeneous.tail).toBeLessThan(normal.tail);
    expect(severeAsthma.tail).toBeLessThan(heterogeneous.tail);
  });

  it('follows the analytical full-ramp flow–volume curve and preserves same-time transitions', () => {
    const { engine, initialSettings, timing } = comparisonEngine('full-ramp');
    engine.start();
    engine.advance(timing.cycleTimeSeconds + 0.012);
    const { current, previous } = engine.getSnapshot().ventilatorLoops!;
    expect(previous!.breathNumber + 1).toBe(current!.breathNumber);
    const points = previous!.samples;
    const inspiratory = points.filter((sample) => sample.phase === 'inspiration');
    for (const point of inspiratory) {
      const delivered = displayLoopVolume(point, previous!.startVolumeL, false);
      const expected = initialSettings.inspiratoryFlowLps * Math.sqrt(Math.max(0, 1 - delivered / initialSettings.tidalVolumeL));
      expect(point.flowLps).toBeCloseTo(expected, 6);
    }
    const before = inspiratory.at(-1)!;
    const after = points.find((sample) => sample.phase === 'expiration')!;
    expect(after.sequence).toBe(before.sequence + 1);
    expect(after.timeSeconds).toBe(before.timeSeconds);
    expect(after.volumeL).toBe(before.volumeL);
    expect(after.flowLps).toBeLessThan(before.flowLps);
    const end = points.at(-1)!;
    expect(end.timeSeconds).toBe(current!.samples[0].timeSeconds);
    expect(current!.samples[0].sequence).toBe(end.sequence + 1);
    expect(current!.entry).toEqual(end);
    expect(end.flowLps).toBeLessThan(0);
    expect(end.flowLps).not.toEqual(points[0].flowLps);
  });

  it('keeps the actual switch into inspiration and samples an off-tick rise to peak', () => {
    const rise = 0.035;
    const { engine, initialSettings, timing } = comparisonEngine('full-ramp', [normalLoopCompartment], rise);
    engine.start();
    expect(engine.getSnapshot().ventilatorLoops!.current!.entry).toBeUndefined();
    engine.advance(timing.cycleTimeSeconds + 0.08);
    const { current, previous } = engine.getSnapshot().ventilatorLoops!;
    const start = current!.samples[0];
    const atPeak = current!.samples.find((sample) => Math.abs(sample.timeSeconds - start.timeSeconds - rise) < 1e-9)!;
    expect(current!.entry).toEqual(previous!.samples.at(-1));
    expect(current!.entry!.flowLps).toBeLessThan(0);
    expect(current!.entry!.volumeL).toBe(start.volumeL);
    expect(start.flowLps).toBe(0);
    expect(atPeak.flowLps).toBe(initialSettings.inspiratoryFlowLps);
    expect(atPeak.volumeL - start.volumeL).toBeCloseTo(initialSettings.inspiratoryFlowLps * rise / 2, 12);
    expect(atPeak.pressureCmH2O).toBeGreaterThan(start.pressureCmH2O);
  });

  it('keeps a frozen previous breath, supports signed display volumes, and resets the history', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 8 });
    engine.advance(12);
    const original = engine.getSnapshot();
    const breath = original.ventilatorLoops!.previous!;
    const last = breath.samples.at(-1)!;
    expect(displayLoopVolume(last, breath.startVolumeL, false)).toBeLessThan(0);
    expect(displayLoopVolume(last, breath.startVolumeL, true)).toBe(last.volumeL);
    expect(engine.getSnapshot()).toEqual(original);
    engine.freezeLoopReference();
    engine.advance(8);
    const after = engine.getSnapshot().ventilatorLoops!;
    expect(after.reference).toEqual(breath);
    expect(after.previous!.breathNumber).toBeGreaterThan(breath.breathNumber);
    engine.clearLoopReference();
    expect(engine.getSnapshot().ventilatorLoops!.reference).toBeNull();
    engine.reset();
    expect(engine.getSnapshot().ventilatorLoops).toEqual({ current: null, previous: null, reference: null });
  });

  it('records both hold boundaries without treating the occlusion as open expiration', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(1.15);
    const held = engine.getSnapshot();
    const points = held.ventilatorLoops!.current!.samples;
    const holdStart = points.findIndex((point) => point.phase === 'inspiratory-hold');
    expect(points[holdStart].timeSeconds).toBe(points[holdStart - 1].timeSeconds);
    expect(points[holdStart].flowLps).toBe(0);
    expect(points[holdStart].volumeL).toBe(points[holdStart - 1].volumeL);
    engine.requestInspiratoryHold();
    const released = engine.getSnapshot();
    const end = released.ventilatorLoops!.current!.samples.at(-1)!;
    const before = released.ventilatorLoops!.current!.samples.at(-2)!;
    expect(before.phase).toBe('inspiratory-hold');
    expect(before.pressureCmH2O).toBe(released.measurements.plateauPressureCmH2O?.value);
    expect(end.phase).toBe('expiration');
    expect(end.timeSeconds).toBe(before.timeSeconds);
    expect(end.volumeL).toBe(before.volumeL);
    expect(end.pressureCmH2O).toBeCloseTo(3 - 2 * end.flowLps, 12);
    expect(released.regionalGasInventory?.eliminated).toBe(held.regionalGasInventory?.eliminated);
  });
});
