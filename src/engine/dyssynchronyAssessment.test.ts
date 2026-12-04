import { describe, expect, it } from 'vitest';
import type { PressureSupportSettings, VentilatorSettings } from '../domain';
import { dyssynchronyEncounters } from '../scenarios/dyssynchronyAssessment';
import { SimulationEngine } from './simulationEngine';

const [starvation, doubleTrigger, missedEffort, mixed] = dyssynchronyEncounters;
const psv = (encounter: typeof mixed) => encounter.scenario.initialSettings.ventilation as PressureSupportSettings;
const snapshot = (engine: SimulationEngine) => engine.getSnapshot(false, false);
const outcome = (engine: SimulationEngine) => snapshot(engine).dyssynchronyAssessment!;

describe.each([0.01, 0.005])('assessed encounters at a %s s engine step', (step) => {
  it.each([
    [starvation, { inspiratoryFlowLps: 1 }, 'flowStarvedEfforts'],
    [doubleTrigger, { ventilation: { ...psv(doubleTrigger), expiratoryTriggerPercent: 55, pressureSupportCmH2O: 7 } }, 'stackedEfforts'],
    [missedEffort, { ventilation: { ...psv(missedEffort), trigger: { kind: 'pressure', dropCmH2O: 1 } } }, 'unassistedEfforts'],
    [mixed, { ventilation: { ...psv(mixed), trigger: { kind: 'flow', thresholdLps: 3 / 60 } } }, 'autoTriggers'],
  ] as const)('requires genuine bedside correction for $label', (encounter, settings: Partial<VentilatorSettings>, startingProblem) => {
    const engine = new SimulationEngine(encounter.scenario, false, step);
    engine.start();
    engine.advance(16);
    const initial = outcome(engine);
    expect(initial[startingProblem]).toBeGreaterThan(0);
    if (encounter === mixed) expect(initial.unassistedEfforts).toBeGreaterThan(0);
    expect(initial.passed).toBe(false);
    expect(snapshot(engine).sandboxMode).toBe(false);
    expect(snapshot(engine).error).toBeNull();

    // Prior efforts cannot verify a change. Apply it in the live simulation and wait for a full new window.
    engine.beginDyssynchronyVerification();
    engine.updateSettings(settings);
    expect(outcome(engine).observedEfforts).toBe(0);
    engine.advance(22);
    expect(outcome(engine)).toMatchObject({ passed: true, observedEfforts: 3, timedBreaths: 0, autoTriggers: 0 });
    expect(snapshot(engine).status).toBe('running');

    engine.updateSettings({ peepCmH2O: engine.getSnapshot(false, false).settings.peepCmH2O + 1 });
    expect(outcome(engine).passed).toBe(false);
    expect(outcome(engine).observedEfforts).toBe(0);
  });

  it('records pulse-linked auto-triggering and a separate missed effort in the first ten seconds of Bed 4', () => {
    const engine = new SimulationEngine(mixed.scenario, false, step);
    engine.start();
    engine.advance(10);
    const state = snapshot(engine);
    const { events, dyssynchrony } = state.spontaneousBreathing!;
    const { breaths, efforts, events: findings } = dyssynchrony!;
    const heartbeats = events.filter(({ kind }) => kind === 'heartbeat');
    expect(breaths.some((breath) => breath.origin === 'trigger' && breath.effortId === null && heartbeats.some((beat) => {
      const delay = breath.timeSeconds - beat.timeSeconds;
      return delay >= 0 && delay < 0.25;
    }))).toBe(true);

    const intervals = breaths.slice(1).map((breath, index) => breath.timeSeconds - breaths[index].timeSeconds);
    expect(intervals.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...intervals) - Math.min(...intervals)).toBeGreaterThan(0.5);

    const missedEffort = efforts.find((effort) => findings.some((event) =>
      event.kind === 'ineffective-trigger' && event.effortId === effort.id))!;
    expect(missedEffort.endSeconds).not.toBeNull();
    expect(breaths.some(({ timeSeconds }) => timeSeconds >= missedEffort.startSeconds && timeSeconds <= missedEffort.endSeconds!)).toBe(false);
    const effortPressure = engine.captureWaveforms(missedEffort.startSeconds, missedEffort.endSeconds!).pressureCmH2O;
    expect(Math.min(...effortPressure.map(({ value }) => value))).toBeLessThan(state.activeSettings.peepCmH2O - 0.1);
  });

  it('distinguishes resolution of double triggering from volume-safe correction', () => {
    const engine = new SimulationEngine(doubleTrigger.scenario, false, step);
    engine.start();
    engine.advance(10);
    engine.updateSettings({ ventilation: { ...psv(doubleTrigger), expiratoryTriggerPercent: 25 } });
    engine.advance(22);
    expect(outcome(engine)).toMatchObject({ stackedEfforts: 0, extraAssists: 0, volumeViolations: 3, passed: false });
  });

  it('separates backup from assistance and clears the record on an encounter reset', () => {
    const engine = new SimulationEngine(missedEffort.scenario, false, step);
    engine.start();
    engine.advance(30);
    expect(outcome(engine).timedBreaths).toBeGreaterThan(0);
    expect(outcome(engine).unassistedEfforts).toBeGreaterThan(0);
    expect(outcome(engine).passed).toBe(false);
    engine.reset();
    expect(outcome(engine).observedEfforts).toBe(0);
    expect(snapshot(engine).status).toBe('ready');
    expect(snapshot(engine).spontaneousBreathing?.events).toEqual([]);
  });
});

it('accepts a pressure trigger as an alternative in the mixed encounter', () => {
  const engine = new SimulationEngine(mixed.scenario);
  engine.start();
  engine.advance(10);
  engine.updateSettings({ ventilation: { ...psv(mixed), trigger: { kind: 'pressure', dropCmH2O: 1 } } });
  engine.advance(22);
  expect(outcome(engine).passed).toBe(true);
});

it('preserves the selected ventilation mode and patient effort for each assessed encounter', () => {
  const engine = new SimulationEngine(starvation.scenario);
  expect(() => engine.updateSettings({ assistControlTrigger: undefined })).toThrow('fixed');
  expect(() => engine.updateSpontaneousBreathing({ inspiratoryEffortCmH2O: 0 })).toThrow('fixed');
});

it('retains the whole scoring window even after its beginning scrolls off the live monitor', () => {
  const engine = new SimulationEngine(starvation.scenario);
  engine.start();
  engine.advance(14);
  engine.beginDyssynchronyVerification();
  engine.updateSettings({ inspiratoryFlowLps: 1 });
  engine.advance(22);
  const state = snapshot(engine);
  const window = state.dyssynchronyAssessment!.window!;
  const trace = engine.captureWaveforms(window.start, window.end).pressureCmH2O;
  expect(state.dyssynchronyAssessment?.passed).toBe(true);
  expect(state.waveforms.pressureCmH2O[0].timeSeconds).toBeGreaterThan(window.start);
  expect(trace[0].timeSeconds).toBeCloseTo(window.start, 2);
  expect(trace.at(-1)?.timeSeconds).toBeCloseTo(window.end, 2);
});
