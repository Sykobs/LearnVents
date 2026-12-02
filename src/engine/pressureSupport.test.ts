import { describe, expect, it } from 'vitest';
import type { PatientTrigger, PressureSupportSettings, SimulationScenario, SpontaneousBreathingSettings } from '../domain';
import { cardiacAutoTriggerScenario as scenario } from '../scenarios/cardiacAutoTrigger';
import { PressureSupportController, triggerSignal } from './pressureSupport';
import { SimulationEngine } from './simulationEngine';

const defaults = scenario.initialSettings.ventilation as PressureSupportSettings;
const read = (engine: SimulationEngine) => engine.getSnapshot(false, false);
const events = (engine: SimulationEngine) => read(engine).spontaneousBreathing!.events;
const trigger = (kind: PatientTrigger['kind']): PatientTrigger =>
  kind === 'flow' ? { kind, thresholdLps: 2 / 60 } : { kind, dropCmH2O: 1 };

function create({
  ventilation, drive, alarm, interval,
}: {
  ventilation?: Partial<PressureSupportSettings>;
  drive?: Partial<SpontaneousBreathingSettings>;
  alarm?: number;
  interval?: number;
} = {}) {
  const fixture: SimulationScenario = {
    ...scenario,
    initialSettings: { ...scenario.initialSettings, ...(alarm !== undefined && { highPressureAlarmCmH2O: alarm }),
      ventilation: { ...defaults, ...ventilation } },
    spontaneousBreathing: { ...scenario.spontaneousBreathing!, ...drive },
  };
  return new SimulationEngine(fixture, true, interval);
}

const effort = { cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 8 };
const apnea = { cardiacAmplitudeCmH2O: 0, inspiratoryEffortCmH2O: 0 };

describe('pressure support trigger and cycling', () => {
  it('compares each trigger only to its selected sensor and qualifies a fresh crossing', () => {
    expect(triggerSignal(trigger('flow'), 0.05, 5, 5)).toBe(true);
    expect(triggerSignal(trigger('pressure'), 0.05, 5, 5)).toBe(false);
    expect(triggerSignal(trigger('flow'), -0.02, 3.8, 5)).toBe(false);
    expect(triggerSignal(trigger('pressure'), -0.02, 3.8, 5)).toBe(true);
    const controller = new PressureSupportController(0);
    const detect = (time: number, flow: number, available = true) => controller.detect(trigger('flow'), time, flow, 5, 5, available);
    expect(detect(0.05, 0)).toBe(false);
    expect(detect(0.10, 0.05)).toBe(false);
    expect(detect(0.15, 0.05)).toBe(false);
    expect(detect(0.16, 0)).toBe(false);
    expect(detect(0.17, 0.05)).toBe(false);
    expect(detect(0.18, 0.05, false)).toBe(false);
    expect(detect(0.20, 0.05)).toBe(false);
    expect(detect(0.21, 0)).toBe(false);
    expect(detect(0.22, 0.05)).toBe(false);
    expect(detect(0.24, 0.05)).toBe(true);
  });

  it.each(['flow', 'pressure'] as const)('waits for a %s trigger and delivers the set pressure support', (kind) => {
    const engine = create({ drive: effort, ventilation: { trigger: trigger(kind) } });
    engine.start();
    engine.advance(0.14);
    expect(read(engine).phase).toBe('expiration');
    expect(events(engine).some((event) => event.kind === 'patient-trigger')).toBe(false);
    engine.advance(1.86);
    const accepted = events(engine).find((event) => event.kind === 'patient-trigger');
    const result = read(engine);
    expect(accepted?.timeSeconds).toBeGreaterThanOrEqual(0.15);
    expect(accepted).toMatchObject({ triggerKind: kind });
    expect(result.spontaneousBreathing?.lastCycle).toBe('ets');
    expect(result.measurements.deliveredTidalVolumeL?.value).toBeGreaterThan(0);
    expect(result.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(15, 0);
    expect(result.spontaneousBreathing?.backupActive).toBe(false);
  });

  it('shows a weak effort without ventilator assistance', () => {
    const engine = create({ drive: { ...effort, inspiratoryEffortCmH2O: 0.2 }, ventilation: { trigger: trigger('flow') } });
    engine.start();
    engine.advance(2);
    const result = read(engine);
    expect(events(engine).map((event) => event.kind)).toEqual(['effort']);
    expect(result.measurements.deliveredTidalVolumeL).toBeNull();
    expect(Math.min(...result.waveforms.pressureCmH2O.map((point) => point.value))).toBeLessThan(4.99);
  });

  it('cycles earlier at higher ETS and supports the maximum inspiratory time fallback', () => {
    const at = (ventilation: Partial<PressureSupportSettings>) => {
      const engine = create({ drive: effort, ventilation });
      engine.start();
      engine.advance(2);
      const start = events(engine).find((event) => event.kind === 'patient-trigger')!;
      const end = events(engine).find((event) => event.kind === 'cycle')!;
      return { duration: end.timeSeconds - start.timeSeconds, reason: end.cycle };
    };
    const low = at({ expiratoryTriggerPercent: 25 });
    const high = at({ expiratoryTriggerPercent: 50 });
    expect(low.reason).toBe('ets');
    expect(high.reason).toBe('ets');
    expect(high.duration).toBeLessThan(low.duration);
    expect(at({ expiratoryTriggerPercent: 5, maximumInspiratorySeconds: 0.35 })).toEqual({
      duration: expect.closeTo(0.35, 6), reason: 'time-limit',
    });
  });

  it('uses the existing pressure cutoff even when the pressure support target is lower', () => {
    const engine = create({ drive: effort, alarm: 10,
      ventilation: { pressureSupportCmH2O: 14.99, pressureRiseTimeSeconds: 0 } });
    engine.start();
    engine.advance(1);
    const result = read(engine);
    expect(result.pressureLimitedBreath?.timeSeconds).toBeGreaterThan(0.17);
    expect(result.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(20, 5);
    expect(result.spontaneousBreathing?.lastCycle).toBe('pressure-cutoff');
  });
});

describe('apnoea backup and cardiogenic auto-triggering', () => {
  it.each([0.01, 0.005])('activates volume backup at the deadline and restores PSV during expiration at step %s', (interval) => {
    const engine = create({ drive: apnea, ventilation: { apneaDelaySeconds: 3 }, interval });
    engine.start();
    engine.advance(2.99);
    expect(read(engine).phase).toBe('expiration');
    expect(read(engine).spontaneousBreathing?.backupActive).toBe(false);
    engine.advance(0.01);
    expect(events(engine)).toEqual([{ kind: 'backup', timeSeconds: 3 }]);
    expect(read(engine).phase).toBe('inspiration');
    expect(read(engine).spontaneousBreathing?.backupActive).toBe(true);
    engine.updateSpontaneousBreathing({ inspiratoryEffortCmH2O: 8 });
    engine.advance(0.15);
    expect(read(engine).breathNumber).toBe(1);
    expect(read(engine).spontaneousBreathing?.backupActive).toBe(true);
    engine.advance(2.85);
    const result = read(engine);
    const accepted = events(engine).find((event) => event.kind === 'patient-trigger');
    expect(accepted?.timeSeconds).toBeGreaterThan(3.5);
    expect(accepted?.timeSeconds).toBeLessThan(8);
    expect(result.breathNumber).toBe(2);
    expect(result.spontaneousBreathing?.backupActive).toBe(false);
    expect(result.spontaneousBreathing?.lastCycle).toBe('ets');
  });

  it.each(['less sensitive', 'pressure trigger', 'oscillator off'] as const)(
    'shows cardiac auto-triggering and allows backup after changing to %s', (change) => {
      const engine = create({ ventilation: { apneaDelaySeconds: 4 } });
      engine.start();
      engine.advance(1);
      const auto = events(engine).find((event) => event.kind === 'auto-trigger')!;
      expect(auto.timeSeconds).toBeLessThan(1);
      expect(auto).toMatchObject({ triggerKind: 'flow' });
      expect(events(engine).some((event) => event.kind === 'heartbeat')).toBe(true);
      expect(events(engine).some((event) => event.kind === 'effort')).toBe(false);
      if (change === 'oscillator off') engine.updateSpontaneousBreathing({ cardiacAmplitudeCmH2O: 0 });
      else engine.updateSettings({ ventilation: { ...defaults, apneaDelaySeconds: 4,
        trigger: change === 'pressure trigger' ? trigger('pressure') : { kind: 'flow', thresholdLps: 3 / 60 } } });
      engine.advance(5);
      expect(events(engine).filter((event) => event.kind === 'auto-trigger')).toEqual([auto]);
      expect(events(engine).find((event) => event.kind === 'backup')?.timeSeconds).toBeCloseTo(auto.timeSeconds + 4, 8);
      expect(read(engine).spontaneousBreathing?.backupActive).toBe(true);
    },
  );

  it('preserves pause and reset and lets the operator switch modes while waiting', () => {
    const engine = create({ drive: apnea });
    const initial = read(engine);
    engine.start();
    engine.advance(0.5);
    engine.pause();
    const paused = read(engine);
    expect(engine.advance(10)).toBe(0);
    expect(read(engine)).toEqual(paused);
    engine.updateSettings({ ventilation: { mode: 'VCV' } });
    engine.start();
    engine.advance(0.01);
    expect(read(engine).phase).toBe('inspiration');
    expect(read(engine).activeSettings.ventilation?.mode).toBe('VCV');
    engine.updateSettings({ ventilation: defaults });
    engine.advance(5);
    expect(read(engine).phase).toBe('expiration');
    expect(read(engine).spontaneousBreathing?.awaitingTrigger).toBe(true);
    engine.reset();
    expect(read(engine)).toEqual(initial);
  });

  it('clears a hold reading affected by ongoing patient effort', () => {
    const engine = create({ drive: { ...effort, effortDurationSeconds: 1.5 } });
    engine.start();
    engine.advance(0.3);
    expect(engine.requestInspiratoryHold()).toBe(true);
    engine.advance(0.65);
    expect(read(engine).holdActive).toBe('inspiratory');
    expect(engine.requestInspiratoryHold()).toBe(true);
    expect(read(engine).measurements.plateauPressureCmH2O).toBeNull();
    expect(read(engine).maneuverEvents.at(-1)?.interruptedByEffort).toBe(true);
  });
});
