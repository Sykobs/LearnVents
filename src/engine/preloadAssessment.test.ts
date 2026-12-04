import { describe, expect, it } from 'vitest';
import type { PreloadCaseSample, VentilatorSettings } from '../domain';
import { preloadSensitivityModel, preloadSensitivityScenario as scenario } from '../scenarios/preloadSensitivity';
import { PreloadAssessment } from './preloadAssessment';
import { RegionalLungModel } from './regionalLungModel';
import { SimulationEngine } from './simulationEngine';

const rules = scenario.preloadAssessment!;

function startRescue(step = 0.01) {
  const engine = new SimulationEngine(scenario, false, step);
  engine.start();
  engine.advance(10);
  expect(engine.checkPreloadPatient('patient')).toContain('weak peripheral pulse');
  expect(engine.checkPreloadPatient('arterial-line')).toContain('line is patent');
  engine.escalatePreload();
  return engine;
}

describe('preload-sensitive assessed case', () => {
  it('starts with normal MAP and deteriorates within ten seconds', () => {
    const baseline = new SimulationEngine(scenario, true);
    const before = baseline.getSnapshot(false).cardiovascular!;
    baseline.start();
    baseline.advance(24);
    const after = baseline.getSnapshot(false).cardiovascular!;
    expect(after.meanArterialPressureMmHg).toBeCloseTo(before.meanArterialPressureMmHg, 0);
    expect(after.cardiacOutputLpm).toBeCloseTo(before.cardiacOutputLpm, 1);
    expect(after.totalBloodVolumeL).toBeCloseTo(before.totalBloodVolumeL, 10);

    const engine = new SimulationEngine(scenario);
    expect(engine.getSnapshot(false).activeSettings.peepCmH2O).toBe(5);
    expect(engine.checkPreloadPatient('patient')).toBeNull();
    engine.start();
    expect(() => engine.updateSettings({ highPressureAlarmCmH2O: 15 })).toThrow('The planned PEEP increase conflicts');
    engine.advance(2);
    expect(engine.getSnapshot(false).activeSettings.peepCmH2O).toBe(5);
    expect(engine.getSnapshot(false).cardiovascular!.meanArterialPressureMmHg).toBeGreaterThan(rules.minimumMapMmHg);
    engine.advance(1.1);
    expect(engine.getSnapshot(false).activeSettings.peepCmH2O).toBe(rules.challengePeepCmH2O);
    engine.advance(1);
    const early = engine.getSnapshot(false);
    expect(early.cardiovascular!.venousReturnLpm).toBeLessThan(before.venousReturnLpm * 0.25);
    expect(early.cardiovascular!.cardiacOutputLpm).toBeGreaterThan(before.cardiacOutputLpm * 0.9);
    engine.advance(5.9);
    const later = engine.getSnapshot(false);
    expect(later.cardiovascular!.meanArterialPressureMmHg).toBeLessThan(rules.failureMapMmHg);
    expect(later.activeEquipmentAlarms).toContain('low-map');
    expect(later.preloadAssessment!.unsafeSeconds).toBe(0);
    expect(later.oxygenation!.spO2Percent).toBeGreaterThan(95);
  });

  it.each([false, true])('fails an unapproved PEEP change during hypotension (paused: %s)', (paused) => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.advance(10);
    if (paused) engine.pause();
    engine.updateSettings({ peepCmH2O: 5 });
    expect(engine.status).toBe('failed');
    const result = engine.getSnapshot(false);
    expect(result.error?.type).toBe('failure-to-escalate');
    expect(result.settings.peepCmH2O).toBe(rules.challengePeepCmH2O);
  });

  it('counts only post-grace collapse exposure even with the MAP alarm lowered, and resets to the same starting state', () => {
    const engine = new SimulationEngine(scenario);
    const baseline = engine.getSnapshot(false).preloadAssessment!.baseline;
    engine.start();
    engine.updateSettings({ lowMapAlarmMmHg: 35 });
    expect(rules.assessmentSeconds).toBe(30);
    engine.advance(rules.assessmentSeconds);
    const endOfGrace = engine.getSnapshot(false);
    expect(endOfGrace.status).toBe('running');
    expect(endOfGrace.preloadAssessment!.unsafeSeconds).toBe(0);
    engine.advance(4);
    const exposed = engine.getSnapshot(false);
    expect(exposed.activeEquipmentAlarms).not.toContain('low-map');
    expect(exposed.preloadAssessment!.unsafeSeconds).toBeCloseTo(4, 8);
    engine.pause();
    engine.advance(30);
    expect(engine.getSnapshot(false).preloadAssessment!.unsafeSeconds).toBe(exposed.preloadAssessment!.unsafeSeconds);
    engine.start();
    engine.advance(25);
    const failed = engine.getSnapshot(false);
    expect(failed.error?.type).toBe('circulatory-collapse');
    expect(failed.simulationTimeSeconds).toBeCloseTo(rules.assessmentSeconds + rules.unsafeSeconds, 8);
    expect(failed.cardiovascular!.totalBloodVolumeL).toBeCloseTo(exposed.cardiovascular!.totalBloodVolumeL, 10);
    engine.reset();
    expect(engine.getSnapshot(false).preloadAssessment).toMatchObject({ baseline, unsafeSeconds: 0, escalationAt: null });
  });

  const recoveries = [
    { label: 'VCV at PEEP 5', settings: { peepCmH2O: 5 } },
    { label: 'PCV at PEEP 6', settings: { peepCmH2O: 6, ventilation: { mode: 'PCV', pressureAbovePeepCmH2O: 12,
      inspiratoryTimeSeconds: 0.65, pressureRiseTimeSeconds: 0.15 } } },
  ] satisfies readonly { label: string; settings: Partial<VentilatorSettings> }[];

  it.each(recoveries)('completes after rescue with $label', ({ settings }) => {
    const engine = startRescue();
    engine.updateSettings(settings);
    engine.advance(80);
    const result = engine.getSnapshot(false);
    expect(result.status).toBe('completed');
    expect(result.success!.preload).toMatchObject({ escalationAt: 10, patientChecked: true, lineChecked: true });
    expect(result.success!.preload!.lowestMap.mapMmHg).toBeLessThan(52);
    expect(result.success!.preload!.final.mapMmHg).toBeGreaterThanOrEqual(65);
    expect(result.success!.preload!.timeline).toEqual(expect.arrayContaining([
      expect.objectContaining({ timeSeconds: rules.challengeStartSeconds, peepCmH2O: rules.challengePeepCmH2O }),
    ]));
    expect(engine.continueInSandbox()).toBe(true);
    engine.updateSettings({ peepCmH2O: rules.challengePeepCmH2O });
    engine.advance(35);
    expect(engine.status).toBe('running');
    expect(engine.getSnapshot(false).preloadAssessment).toBeUndefined();
  });

  it('keeps the rescue feasible with the refined integration step', () => {
    const engine = startRescue(0.005);
    engine.updateSettings({ peepCmH2O: 5 });
    engine.advance(60);
    expect(engine.status).toBe('completed');
  });

  it('avoids collapse in a normal-reserve control under the same airway pressure challenge', () => {
    const normal = {
      ...preloadSensitivityModel,
      cardiovascular: { ...preloadSensitivityModel.cardiovascular!, initialVenousVolumeDeficitL: 0 },
    };
    const regional = new RegionalLungModel(normal);
    const regionalInitialState = regional.precondition(40, normal.initialSettings, 0.01);
    const engine = new SimulationEngine({ ...normal, regionalInitialState, preloadAssessment: rules });
    engine.start();
    engine.advance(60);
    expect(engine.status).toBe('running');
    expect(engine.getSnapshot(false).cardiovascular!.meanArterialPressureMmHg).toBeGreaterThan(60);
  });

  it('separates a resistive increase in PIP from circulatory collapse', () => {
    const settings = scenario.initialSettings;
    const control = new SimulationEngine(scenario, true);
    const variant = new SimulationEngine({
      ...scenario, initialSettings: { ...settings, highPressureAlarmCmH2O: 50 },
      compartments: scenario.compartments!.map((region) => ({ ...region, inspiratoryResistanceCmH2OPerLps: 48 })),
    }, true);
    control.start();
    variant.start();
    control.advance(18);
    variant.advance(18);
    const a = control.getSnapshot(false);
    const b = variant.getSnapshot(false);
    expect(b.measurements.peakInspiratoryPressureCmH2O!.value).toBeGreaterThan(a.measurements.peakInspiratoryPressureCmH2O!.value + 8);
    expect(b.cardiovascular!.meanArterialPressureMmHg).toBeCloseTo(a.cardiovascular!.meanArterialPressureMmHg, 0);
  });

  it('denies stability without bedside recognition, escalation and adequate gas exchange and ventilation', () => {
    const base: PreloadCaseSample = { timeSeconds: 0, peepCmH2O: 5, pleuralCmH2O: 0, cardiacOutputLpm: 4,
      venousReturnLpm: 4, mapMmHg: 70, spO2Percent: 98, arterialPH: 7.4 };
    const assessment = new PreloadAssessment(rules, base);
    const observe = (sample: PreloadCaseSample, minuteVentilationLpm = 6) => {
      assessment.observe(sample, 30, false);
      return assessment.finishBreath(0.34, minuteVentilationLpm, false, false);
    };
    expect(observe(base)).toBe(false);
    assessment.check('patient');
    expect(observe(base)).toBe(false);
    assessment.escalate(1);
    expect(observe(base)).toBe(false);
    assessment.observe({ ...base, timeSeconds: 2, mapMmHg: 60 }, 1, false);
    expect(assessment.check('patient')).toContain('weak peripheral pulse');
    expect(assessment.debrief().checks?.at(-1)).toMatchObject({ atSeconds: 2, kind: 'patient' });
    expect(observe({ ...base, spO2Percent: 88 })).toBe(false);
    expect(observe({ ...base, arterialPH: 7.1 })).toBe(false);
    expect(observe(base, 3)).toBe(false);
    expect(observe(base)).toBe(true);
  });
});
