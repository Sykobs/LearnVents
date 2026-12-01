import { describe, expect, it } from 'vitest';
import type { SimulationState, VentilatorSettings } from '../domain';
import { calculateBreathTiming } from '../engine/volumeControl';
import { RegionalLungModel } from '../engine/regionalLungModel';
import { SimulationEngine } from '../engine/simulationEngine';
import { sprint8SevereAsthmaScenario as scenario, sprint7SevereAsthmaScenario } from './severeAsthma';

const elapsed = calculateBreathTiming(scenario.initialSettings);
const totalTracer = ({ regionalGasInventory: inv }: SimulationState) =>
  inv!.systemic + inv!.regional.reduce((a, b) => a + b) + inv!.deadSpace + inv!.circuit + inv!.eliminated - inv!.produced;
const pressureControl: VentilatorSettings = { ...scenario.initialSettings, respiratoryRateBpm: 11,
  ventilation: { mode: 'PCV', pressureAbovePeepCmH2O: 22, inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 } };

describe('active ventilator in Severe Asthma', () => {
  it('allows a full minute of assessment before counting 30 seconds of unsafe AutoPEEP exposure', () => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.advance(59.99);
    const assessment = engine.getSnapshot(false);
    expect(assessment.autoPeepSafety.criticalErrorActive).toBe(false);
    expect(assessment.autoPeepSafety.criticalErrorElapsedSeconds).toBe(0);

    engine.advance(0.02);
    const counting = engine.getSnapshot(false);
    expect(counting.autoPeepSafety.criticalErrorActive).toBe(true);
    expect(counting.autoPeepSafety.criticalErrorElapsedSeconds).toBeCloseTo(0.01, 6);

    engine.advance(29.98);
    expect(engine.getSnapshot(false).status).toBe('running');
    engine.advance(0.01);
    expect(engine.getSnapshot(false).error).toMatchObject({
      type: 'critical', timeSeconds: 90, durationSeconds: expect.closeTo(30, 6),
    });
  });

  it('applies a startup cutoff below the unchanged high-pressure alarm on successive breaths', () => {
    const engine = new SimulationEngine(scenario);
    engine.updateSettings({ inspiratoryPressureCutoffCmH2O: 25 });
    engine.start();
    engine.advance(elapsed.cycleTimeSeconds * 2);

    const result = engine.getSnapshot();
    expect(result.activeSettings.inspiratoryPressureCutoffCmH2O).toBe(25);
    expect(result.activeSettings.highPressureAlarmCmH2O).toBe(35);
    expect(result.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(25, 5);
    expect(result.equipmentAlarms?.filter(({ kind }) => kind === 'pressure-limit').map(({ breathNumber }) => breathNumber))
      .toEqual([1, 2]);
  });

  it('locates cutoff inside a step, stops the source and keeps the next mandatory breath scheduled', () => {
    const engine = new SimulationEngine(scenario);
    const ready = engine.getSnapshot();
    engine.updateSettings({ highPressureAlarmCmH2O: 20, inspiratoryPressureCutoffCmH2O: 24 });
    engine.start();
    engine.advance(0.84);
    const interrupted = engine.getSnapshot();
    expect(interrupted.phase).toBe('expiration');
    expect(interrupted.error).toBeNull();
    const cut = interrupted.pressureLimitedBreath!;
    expect(cut.timeSeconds).toBeGreaterThan(0);
    expect(cut.timeSeconds).toBeLessThan(elapsed.inspiratoryTimeSeconds);
    expect(cut.timeSeconds * 100).not.toBeCloseTo(Math.round(cut.timeSeconds * 100), 5);
    expect(cut.patientVolumeL).toBeLessThan(0.42);
    expect(interrupted.circuit?.sourceFlowLps).toBe(0);
    expect(interrupted.circuit?.postInspiratorySourceL).toBe(0);
    expect(interrupted.equipmentAlarms).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'pressure-limit', actual: expect.closeTo(24, 5) }),
      expect.objectContaining({ kind: 'high-pressure' }),
    ]));
    expect(totalTracer(interrupted)).toBeCloseTo(totalTracer(ready), 8);
    engine.advance(elapsed.cycleTimeSeconds - 0.84 + 0.01);
    const ongoing = engine.getSnapshot();
    expect(ongoing.ventilatorLoops?.current?.samples[0].timeSeconds).toBeCloseTo(elapsed.cycleTimeSeconds, 9);
    expect(ongoing.minuteVentilationLpm).toBeGreaterThan(0);
    expect(ongoing.equipmentAlarms).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'low-inspired-volume' })]));
  });

  it('clones actuator and gas state for both modes and the cutoff forecast', () => {
    const model = new RegionalLungModel(scenario);
    const state = model.mechanics.dynamics!.state();
    const inventory = model.gas!.inventory();
    const defaults = model.forecastMechanics(scenario.initialSettings);
    expect(defaults.patientTidalVolumeL).toBeCloseTo(0.3691, 4);
    const p = model.forecastMechanics(pressureControl);
    expect(p.converged).toBe(true);
    expect(p.patientTidalVolumeL).toBeGreaterThan(0.24);
    expect(model.forecastVentilation(pressureControl)?.unavailableReason).not.toBe('numerical-failure');
    const limit = { ...scenario.initialSettings, highPressureAlarmCmH2O: 20, inspiratoryPressureCutoffCmH2O: 24 };
    const clipped = model.forecastMechanics(limit);
    expect(clipped.converged).toBe(true);
    expect(clipped.pressureLimited).toBe(true);
    expect(clipped.pipCmH2O).toBeCloseTo(24, 5);
    expect(model.mechanics.dynamics!.state()).toEqual(state);
    expect(model.gas!.inventory()).toEqual(inventory);
  });

  it('holds isolate all three actuators and retry restores periodic patient and actuator state', () => {
    const engine = new SimulationEngine(scenario);
    const ready = engine.getSnapshot();
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(0.85);
    const start = engine.getSnapshot();
    expect(start.holdActive).toBe('inspiratory');
    expect([start.circuit?.sourceFlowLps, start.circuit?.valveFlowLps, start.circuit?.makeupFlowLps]).toEqual([0, 0, 0]);
    engine.advance(0.5);
    const hold = engine.getSnapshot();
    expect(hold.regionalGasInventory?.eliminated).toBe(start.regionalGasInventory?.eliminated);
    expect(totalTracer(hold)).toBeCloseTo(totalTracer(ready), 8);
    engine.reset();
    expect(engine.getSnapshot()).toEqual(ready);
  });

  it('matches the retained zero-feature run with ideal VCV and zero added ETT', () => {
    const model = new RegionalLungModel({ ...sprint7SevereAsthmaScenario,
      endotrachealTube: { linearCmH2OPerLps: 0, quadraticCmH2OPerLpsSquared: 0 } });
    const result = model.forecastMechanics(sprint7SevereAsthmaScenario.initialSettings);
    const gas = model.forecastVentilation(sprint7SevereAsthmaScenario.initialSettings)!;
    expect(result.patientTidalVolumeL).toBeCloseTo(0.38047, 5);
    expect(result.pipCmH2O).toBeCloseTo(30.24, 2);
    expect(result.autoPeepCmH2O).toBeCloseTo(8.11, 2);
    expect(result.totalTrappedVolumeL).toBeCloseTo(0.324467, 5);
    expect(gas.maxSystemicCo2MmHg).toBeCloseTo(64.66, 2);
    expect(gas.effectiveVentilationLpm).toBeCloseTo(3.087, 3);
  });

  it('completes a live pressure-control strategy in agreement with its periodic forecast', () => {
    const settings: VentilatorSettings = { ...scenario.initialSettings, respiratoryRateBpm: 9,
      ventilation: { mode: 'PCV', pressureAbovePeepCmH2O: 24, inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 } };
    const forecast = new RegionalLungModel(scenario).forecastMechanics(settings);
    const engine = new SimulationEngine(scenario);
    engine.start();
    engine.updateSettings(settings);
    engine.advance(50);
    const result = engine.getSnapshot(false);
    expect(result.status).toBe('completed');
    expect(result.success?.autoPeepCmH2O).toBeCloseTo(forecast.autoPeepCmH2O, 1);
    expect(result.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(forecast.patientTidalVolumeL, 3);
    expect(result.pressureLimitedBreath).toBeNull();
  });
});
