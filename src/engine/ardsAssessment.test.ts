import { describe, expect, it } from 'vitest';
import type { ArdsCaseMeasurements, ArterialBloodGas } from '../domain';
import { ardsScenario } from '../scenarios/ards';
import { ArdsAssessment } from './ardsAssessment';
import { createMeasurementRecord } from './measurements';
import { SimulationEngine } from './simulationEngine';

const rules = ardsScenario.ardsAssessment!;
const gas: ArterialBloodGas = { paO2MmHg: 65, paCo2MmHg: 57, saO2Percent: 92, pH: 7.29, bicarbonateMmolPerL: 25 };
const good: ArdsCaseMeasurements = { arterial: gas, deliveredVolumeL: 0.42, plateauCmH2O: 25,
  spO2Percent: 92, meanArterialPressureMmHg: 76, cardiacOutputLpm: 4.5, oxygenDeliveryMlPerMinute: 660 };

describe('ARDS assessment', () => {
  it('requires a qualifying ABG, an equilibrated hold and fresh confirmation after a ventilation change', () => {
    const assessment = new ArdsAssessment(rules, good, 70);
    assessment.recordBreathPressures(25, 10);
    assessment.observe(good, 30, 30, false);
    expect(assessment.finishBreath(0.42, false, false)).toBe(false);
    expect(assessment.snapshot(false).objectives).toEqual(['hold', 'abg']);
    assessment.recordAbg(gas);
    assessment.recordHold({ ...createMeasurementRecord(25, 1, 30), incompleteEquilibration: true });
    expect(assessment.snapshot(false).objectives).toEqual(['hold']);
    assessment.recordHold(createMeasurementRecord(25, 2, 31));
    expect(assessment.finishBreath(0.42, false, false)).toBe(true);
    assessment.settingsApplied();
    expect(assessment.snapshot(false)).toMatchObject({ stabilitySeconds: 0, objectives: ['volume', 'hold', 'abg'] });
  });

  it('pauses stability during a hold and independently rejects low MAP, absent SpO₂ and cutoff breaths', () => {
    const assessment = new ArdsAssessment(rules, good, 70);
    assessment.recordBreathPressures(25, 10);
    assessment.observe(good, 12, 12, false);
    assessment.finishBreath(0.42, false, false);
    assessment.observe(good, 22, 10, true);
    assessment.finishBreath(0.42, false, false);
    expect(assessment.snapshot(false).stabilitySeconds).toBe(12);
    assessment.observe({ ...good, spO2Percent: null, meanArterialPressureMmHg: 60 }, 23, 1, false);
    assessment.finishBreath(0.42, true, false);
    expect(assessment.snapshot(false)).toMatchObject({ stabilitySeconds: 0,
      objectives: ['oxygenation', 'perfusion', 'hold', 'abg', 'cutoff'] });
  });

  it('only fails for continuous severe exposure after the assessment period', () => {
    const assessment = new ArdsAssessment(rules, good, 70);
    assessment.recordBreathPressures(25, 10);
    const lowMap = { ...good, meanArterialPressureMmHg: 47 };
    expect(assessment.observe(lowMap, 60, 60, false)).toBeNull();
    expect(assessment.observe(lowMap, 80, 20, false)).toBeNull();
    expect(assessment.observe(good, 82, 2, false)).toBeNull();
    expect(assessment.observe(lowMap, 111, 29, false)).toBeNull();
    expect(assessment.observe(lowMap, 112, 1, false)).toMatchObject({
      type: 'ards', cause: 'hypotension', timeSeconds: 112, durationSeconds: 30,
    });
  });

  it.each([
    { plateau: 31, totalPeep: 17, cause: 'plateau-pressure', value: 31, limit: 30 },
  ] as const)('fails for $cause after 30 seconds and resets on a safe sample', ({ plateau, totalPeep, cause, value, limit }) => {
    const assessment = new ArdsAssessment(rules, good, 70);
    assessment.recordBreathPressures(plateau, totalPeep);
    expect(assessment.observe(good, 60, 60, false)).toBeNull();
    expect(assessment.snapshot(false).unsafeSeconds[cause]).toBe(0);
    expect(assessment.observe(good, 80, 20, false)).toBeNull();
    assessment.settingsApplied();
    expect(assessment.snapshot(false).unsafeSeconds[cause]).toBe(20);
    assessment.recordBreathPressures(30, 15);
    expect(assessment.observe(good, 82, 2, false)).toBeNull();
    expect(assessment.snapshot(false).unsafeSeconds[cause]).toBe(0);
    assessment.recordBreathPressures(plateau, totalPeep);
    expect(assessment.observe(good, 111, 29, false)).toBeNull();
    expect(assessment.observe(good, 112, 1, false)).toMatchObject({
      type: 'ards', cause, value, limit, timeSeconds: 112, durationSeconds: 30,
    });
  });

  it('reports elevated driving pressure without counting it against completion', () => {
    const assessment = new ArdsAssessment(rules, good, 70);
    assessment.recordBreathPressures(29, 11);
    assessment.recordHold(createMeasurementRecord(29, 1, 60));
    assessment.recordAbg(gas);
    expect(assessment.observe(good, 95, 35, false)).toBeNull();
    expect(assessment.snapshot(false)).toMatchObject({ drivingPressureCmH2O: 18, objectives: [] });
    expect(assessment.finishBreath(0.42, false, false)).toBe(true);
    assessment.recordBreathPressures(25, 12);
    expect(assessment.drivingPressureFeedback()).toEqual({ latestCmH2O: 13, peakCmH2O: 18, warningThresholdCmH2O: 15 });
  });

  it('loads the same physical state on reset and excludes alarm edits from assessment progress', () => {
    const engine = new SimulationEngine(ardsScenario);
    const initial = engine.getSnapshot(false);
    expect(initial.oxygenation?.arterial?.paO2MmHg).toBeGreaterThan(50);
    expect(initial.measurements.deliveredTidalVolumeL!.value).toBeCloseTo(0.49, 2);
    engine.start();
    engine.advance(0.1);
    engine.drawArterialBloodGas();
    engine.updateSettings({ highMapAlarmMmHg: 105 });
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).not.toContain('abg');
    engine.updateSettings({ fio2Percent: 60 });
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).toContain('pending');
    engine.pause();
    const paused = engine.getSnapshot(false);
    engine.advance(15);
    expect(engine.getSnapshot(false)).toEqual(paused);
    engine.start();
    engine.advance(3);
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).toContain('abg');
    engine.reset();
    expect(engine.getSnapshot(false)).toEqual(initial);
  });

  it('enforces the independent plateau backstop during the assessment period', () => {
    const engine = new SimulationEngine(ardsScenario);
    engine.updateSettings({ tidalVolumeL: 0.77, peepCmH2O: 12, highPressureAlarmCmH2O: 65 });
    engine.start();
    engine.advance(3);
    expect(engine.getSnapshot(false).error).toMatchObject({ type: 'terminal', thresholdCmH2O: 40 });
  });

  it('requires a fresh ABG when an immediate pressure cutoff change alters delivery', () => {
    const engine = new SimulationEngine(ardsScenario);
    engine.updateSettings({ tidalVolumeL: 0.34, peepCmH2O: 10, fio2Percent: 70, highPressureAlarmCmH2O: 15 });
    engine.start();
    engine.advance(12);
    engine.drawArterialBloodGas();
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).not.toContain('abg');

    engine.updateSettings({ highPressureAlarmCmH2O: 45 });
    engine.drawArterialBloodGas();
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).toEqual(expect.arrayContaining(['abg', 'pending']));

    engine.advance(70);
    engine.requestInspiratoryHold();
    engine.advance(48);
    expect(engine.status).toBe('running');
    expect(engine.getSnapshot(false).ardsAssessment?.objectives).toEqual(['abg']);
    engine.drawArterialBloodGas();
    engine.advance(6);
    expect(engine.status).toBe('completed');
  }, 15_000);

  it('retains circulation and gas mechanics in the sandbox with outcomes off', () => {
    const engine = new SimulationEngine(ardsScenario, true);
    engine.start();
    engine.advance(0.1);
    const state = engine.getSnapshot(false);
    expect(state.oxygenation?.arterial).toBeTruthy();
    expect(state.cardiovascular?.meanArterialPressureMmHg).toBeGreaterThan(75);
    expect(state.ardsAssessment).toBeUndefined();
  });
});
