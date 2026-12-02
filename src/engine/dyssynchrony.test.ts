import { describe, expect, it } from 'vitest';
import type { PressureSupportSettings, SimulationScenario, VentilatorSettings } from '../domain';
import { dyssynchronyPresets, findDyssynchronyPreset, type DyssynchronyPresetPattern } from '../scenarios/dyssynchrony';
import { DyssynchronyMonitor } from './dyssynchrony';
import { SimulationEngine } from './simulationEngine';

const [flow, double, missed] = dyssynchronyPresets.map((preset) => preset.scenario);
const psv = (scenario: SimulationScenario) => scenario.initialSettings.ventilation as PressureSupportSettings;

function create(scenario: SimulationScenario, settings: Partial<VentilatorSettings> = {}, step = 0.01) {
  const engine = new SimulationEngine({
    ...scenario, equipmentFaults: { initial: {} }, initialSettings: { ...scenario.initialSettings, ...settings },
  }, true, step);
  engine.start();
  return engine;
}

const snapshot = (engine: SimulationEngine) => engine.getSnapshot(false, false);
const feedback = (engine: SimulationEngine) => snapshot(engine).spontaneousBreathing!.dyssynchrony!;

describe.each([0.01, 0.005])('dyssynchrony at a %s s time step', (step) => {
  it.each(dyssynchronyPresets)('reproduces every selected pattern for $label', ({ patterns, scenario }) => {
    const engine = create(scenario, {}, step);
    const expected = [...patterns].sort();
    const windows: DyssynchronyPresetPattern[][] = [];
    for (let window = 0; window < 3; window++) {
      engine.advance(10);
      const breathing = engine.getMonitorSnapshot().spontaneousBreathing!;
      const kinds = new Set<DyssynchronyPresetPattern>(breathing.dyssynchrony!.events.map(({ kind }) => kind));
      if (breathing.events.some(({ kind }) => kind === 'auto-trigger')) kinds.add('auto-trigger');
      windows.push([...kinds].sort());
    }
    expect(windows).toContainEqual(expected);
    expect([...new Set(windows.flat())].sort()).toEqual(expected);
  });

  it('generates flow starvation in VC-A/C and relieves it with greater flow at the same programmed Vt', () => {
    const low = create(flow, {}, step);
    const high = create(flow, { inspiratoryFlowLps: 1 }, step);
    low.advance(3);
    high.advance(3);
    expect(feedback(low).breaths[0]).toMatchObject({ origin: 'trigger', effortId: 1 });
    expect(feedback(low).events).toContainEqual(expect.objectContaining({ kind: 'flow-starvation', peakShortfallLps: expect.any(Number) }));
    expect(feedback(low).flowDemandLps.some((point) => point.value !== null && point.value > 0.4)).toBe(true);
    expect(feedback(high).events.some(({ kind }) => kind === 'flow-starvation')).toBe(false);
    expect(snapshot(low).activeSettings.tidalVolumeL).toBe(snapshot(high).activeSettings.tidalVolumeL);
  });

  it('pairs two PSV inflations from one effort, and lowering ETS removes the pair', () => {
    const early = create(double, {}, step);
    const later = create(double, { ventilation: { ...psv(double), expiratoryTriggerPercent: 25 } }, step);
    early.advance(3);
    later.advance(3);
    const record = feedback(early).events.find((event) => event.kind === 'double-trigger');
    expect(record).toMatchObject({ firstBreath: 1, secondBreath: 2, effortId: 1, expiratoryGapSeconds: expect.closeTo(0.17, 1) });
    expect(feedback(early).breaths.slice(0, 2).map(({ effortId, origin }) => [effortId, origin])).toEqual([[1, 'trigger'], [1, 'trigger']]);
    expect(feedback(later).events.some(({ kind }) => kind === 'double-trigger')).toBe(false);
  });

  it('measures retained and stacked volume after two VC-A/C triggers', () => {
    const fixture = { ...flow, spontaneousBreathing: { ...flow.spontaneousBreathing!, inspiratoryEffortCmH2O: 10,
      effortDurationSeconds: 2 } };
    const engine = create(fixture, { inspiratoryFlowLps: 0.9, tidalVolumeL: 0.3,
      assistControlTrigger: { kind: 'flow', thresholdLps: 0.75 / 60 } }, step);
    engine.advance(1.09);
    const pair = feedback(engine).events.find((event) => event.kind === 'double-trigger')!;
    expect(pair.retainedVolumeL).toBeGreaterThan(0.2);
    expect(pair.maximumExcursionL).toBeGreaterThan(0.45);
    const { lungVolumeL: points, flowLps } = snapshot(engine).waveforms;
    const first = feedback(engine).breaths[0].timeSeconds;
    const baseline = points.find((point) => point.timeSeconds === first)!.value;
    const retained = points.find((point) => point.timeSeconds === pair.timeSeconds)!.value;
    expect(pair.retainedVolumeL).toBeCloseTo(retained - baseline, 5);
    const endInspiration = snapshot(engine).measurements.deliveredTidalVolumeL!.timestampSeconds;
    const pairVolumes = points.filter((point) => point.timeSeconds >= first && point.timeSeconds <= endInspiration);
    expect(pair.maximumExcursionL).toBeCloseTo(Math.max(...pairVolumes.map((point) => point.value)) - baseline, 4);
    const gapFlow = flowLps.filter((point) => point.timeSeconds >= first && point.timeSeconds <= pair.timeSeconds);
    const netDelivered = gapFlow.slice(1).reduce((sum, point, i) => sum +
      (point.value + gapFlow[i].value) / 2 * (point.timeSeconds - gapFlow[i].timeSeconds), 0);
    expect(Math.abs(netDelivered - pair.retainedVolumeL)).toBeLessThan(0.006);
  });

  it('shows an ineffective pressure trigger and recovers with a more sensitive threshold', () => {
    const engine = create(missed, {}, step);
    engine.advance(3);
    expect(feedback(engine).events).toEqual([expect.objectContaining({ kind: 'ineffective-trigger', reason: 'below-threshold' })]);
    expect(feedback(engine).breaths).toHaveLength(0);
    engine.updateSettings({ ventilation: { ...psv(missed), trigger: { kind: 'pressure', dropCmH2O: 1 } } });
    engine.advance(4);
    expect(feedback(engine).breaths).toContainEqual(expect.objectContaining({ effortId: 2, origin: 'trigger' }));
  });

  it('recovers missed efforts as an obstructed patient gets more time to exhale', () => {
    const obstructed = { ...missed, compartments: missed.compartments!.map((region) => ({
      ...region, expiratoryResistanceCmH2OPerLps: 70,
    })), spontaneousBreathing: { ...missed.spontaneousBreathing!, respiratoryRateBpm: 26 } };
    const engine = create(obstructed, { ventilation: { ...psv(missed), apneaDelaySeconds: 60,
      trigger: { kind: 'flow', thresholdLps: 3 / 60 } } }, step);
    engine.advance(11);
    const before = snapshot(engine).autoPeepSafety.autoPeepCmH2O;
    expect(before).toBeGreaterThan(2);
    expect(feedback(engine).events.some(({ kind }) => kind === 'ineffective-trigger')).toBe(true);
    expect(feedback(engine).breaths.some(({ origin }) => origin === 'trigger')).toBe(true);
    engine.updateSpontaneousBreathing({ respiratoryRateBpm: 8 });
    engine.advance(24);
    expect(snapshot(engine).autoPeepSafety.autoPeepCmH2O).toBeLessThan(before);
    expect(feedback(engine).events.some(({ kind }) => kind === 'ineffective-trigger')).toBe(false);
    expect(feedback(engine).breaths.some(({ origin }) => origin === 'trigger')).toBe(true);
  });
});

it('matches selected patterns regardless of selection order and rejects an uncalibrated selection', () => {
  const first = findDyssynchronyPreset(dyssynchronyPresets, ['ineffective-trigger', 'auto-trigger']);
  expect(first).toBeDefined();
  expect(findDyssynchronyPreset(dyssynchronyPresets, ['auto-trigger', 'ineffective-trigger'])).toBe(first);
  expect(findDyssynchronyPreset(dyssynchronyPresets, ['double-trigger', 'ineffective-trigger'])).toBeUndefined();
  expect(findDyssynchronyPreset(dyssynchronyPresets, [])).toBeUndefined();
});

const pressureControl = { mode: 'PCV', pressureAbovePeepCmH2O: 10, inspiratoryTimeSeconds: 0.85,
  pressureRiseTimeSeconds: 0.15 } as const;

it.each(['flow', 'pressure'] as const)('uses a %s trigger for PC-A/C while preserving pressure and time control', (kind) => {
  const engine = create(flow, { ventilation: pressureControl, assistControlTrigger: kind === 'flow'
    ? { kind, thresholdLps: 3 / 60 } : { kind, dropCmH2O: 1 } });
  engine.advance(0.5);
  const breath = feedback(engine).breaths[0];
  expect(breath.origin).toBe('trigger');
  expect(snapshot(engine).circuit?.targetPressureCmH2O).toBe(15);
  engine.advance(1.5);
  expect(snapshot(engine).measurements.deliveredTidalVolumeL?.timestampSeconds).toBeCloseTo(breath.timeSeconds + 0.85, 8);
  expect(snapshot(engine).pressureLimitedBreath).toBeNull();
});

it.each([{ mode: 'VCV' } as const, pressureControl])('delivers timed %s breaths when there is no effort', (ventilation) => {
  const engine = create({ ...flow, spontaneousBreathing: { ...flow.spontaneousBreathing!, inspiratoryEffortCmH2O: 0 } }, { ventilation });
  engine.advance(10);
  expect(feedback(engine).breaths).toEqual([
    { origin: 'timed', number: 1, timeSeconds: 5, effortId: null },
    { origin: 'timed', number: 2, timeSeconds: 10, effortId: null },
  ]);
  expect(feedback(engine).events).toHaveLength(0);
});

it('delivers a single patient-triggered breath when a sensor trigger coincides with the A/C deadline', () => {
  const fixture = { ...flow, spontaneousBreathing: { ...flow.spontaneousBreathing!, respiratoryRateBpm: 4, inspiratoryEffortCmH2O: 0 } };
  const armEffort = (engine: SimulationEngine) => {
    engine.advance(1.6);
    engine.updateSpontaneousBreathing({ inspiratoryEffortCmH2O: 18 });
    engine.advance(0.8);
  };
  // Change the effort rate before the first effort so its next onset falls before the timed deadline.
  const trial = create(fixture);
  trial.updateSpontaneousBreathing({ respiratoryRateBpm: 30 });
  armEffort(trial);
  const hit = feedback(trial).breaths[0];
  expect(hit.origin).toBe('trigger');
  const tied = create(fixture, { respiratoryRateBpm: 60 / hit.timeSeconds });
  tied.updateSpontaneousBreathing({ respiratoryRateBpm: 30 });
  armEffort(tied);
  expect(feedback(tied).breaths).toEqual([hit]);
});

it('does not label nearby separate efforts, cardiac triggers, timed breaths or holds as double or missed triggers', () => {
  const monitor = new DyssynchronyMonitor();
  monitor.observeEffort(0.1, true, 'expiration');
  monitor.beginBreath(1, 0.2, 'trigger', 0);
  monitor.beginExpiration(0.5);
  monitor.observeEffort(0.55, false, 'expiration');
  monitor.observeEffort(0.6, true, 'expiration');
  monitor.beginBreath(2, 0.7, 'trigger', 0.15);
  monitor.observeEffort(0.8, false, 'inspiration');
  monitor.beginExpiration(0.9);
  monitor.beginBreath(3, 1.1, 'trigger', 0.2);
  monitor.observeEffort(1.5, true, 'expiration');
  monitor.observeTrigger('below-threshold');
  monitor.markHold();
  monitor.observeEffort(1.7, false, 'expiratory-hold');
  monitor.observeEffort(2, true, 'expiration');
  monitor.observeTrigger('below-threshold');
  monitor.beginBreath(4, 2.1, 'timed', 0.2);
  monitor.observeEffort(2.3, false, 'inspiration');
  expect(monitor.snapshot().events).toEqual([]);
  expect(monitor.snapshot().breaths.map(({ effortId }) => effortId)).toEqual([1, 2, null, 4]);
});

it.each([['below-threshold', 'below-threshold'], ['confirming', 'too-brief'], ['rearming', 'rearming']] as const)(
  'explains a missed effort from the detector state %s',
  (observation, reason) => {
    const monitor = new DyssynchronyMonitor();
    monitor.observeEffort(0.1, true, 'expiration');
    monitor.observeTrigger(observation);
    monitor.observeEffort(0.3, false, 'expiration');
    expect(monitor.snapshot().events).toEqual([{ kind: 'ineffective-trigger', timeSeconds: 0.3, effortId: 1, reason }]);
  },
);
