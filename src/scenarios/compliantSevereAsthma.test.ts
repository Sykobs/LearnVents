import { describe, expect, it } from 'vitest';
import { sum } from '../engine/parallelMechanics';
import { RegionalLungModel } from '../engine/regionalLungModel';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { sprint7SevereAsthmaScenario as scenario } from './severeAsthma';

const timing = calculateBreathTiming(scenario.initialSettings);

describe('Severe Asthma with storage and tissue stress', () => {
  it('derives the calibrated patient VT, pressures and gas output from the periodic state', () => {
    const engine = new SimulationEngine(scenario);
    const ready = engine.getSnapshot();
    expect(ready.circuit?.storedVolumeL).toBeCloseTo(0.00631, 5);
    expect(ready.circuit?.patientOnlyEquilibriumCmH2O).toBeCloseTo(11.11, 2);
    expect(ready.circuit?.closedSystemEquilibriumCmH2O).toBeCloseTo(10.73, 2);
    expect(ready.regions?.every((region) => region.viscoelasticPressureCmH2O < 0)).toBe(true);

    engine.start();
    engine.advance(timing.cycleTimeSeconds + 0.06);
    const state = engine.getSnapshot();
    expect(state.circuit?.sourceTidalVolumeL).toBeCloseTo(0.42, 12);
    expect(state.circuit?.patientTidalVolumeL).toBeCloseTo(0.38047, 5);
    expect(state.measurements.deliveredTidalVolumeL?.value).toBeCloseTo(state.circuit!.patientTidalVolumeL!, 12);
    expect(state.measurements.exhaledTidalVolumeL?.value).toBeCloseTo(0.38047, 5);
    expect(state.measurements.peakInspiratoryPressureCmH2O?.value).toBeCloseTo(30.24, 2);
    expect(state.measurements.endTidalCo2MmHg?.value).toBeCloseTo(51.54, 2);
    const breath = state.ventilatorLoops!.previous!;
    const left = breath.samples.filter((sample) => sample.phase === 'inspiration').at(-1)!;
    const right = breath.samples.find((sample) => sample.phase === 'expiration')!;
    expect(right.timeSeconds).toBe(left.timeSeconds);
    expect(right.volumeL).toBe(left.volumeL);
    expect(right.pressureCmH2O).toBe(left.pressureCmH2O);
    expect(right.regions.map((region) => region.flowLps)).toEqual(left.regions.map((region) => region.flowLps));
    expect(breath.samples.at(-1)!.flowLps).toBeLessThan(-0.04);
    const next = state.ventilatorLoops!.current!;
    expect(next.entry).toEqual(breath.samples.at(-1));
    expect(next.samples[0].pressureCmH2O).toBe(next.entry!.pressureCmH2O);
    expect(next.samples[0].flowLps).toBe(next.entry!.flowLps);
    expect(next.samples[0].flowLps).toBeLessThan(0);
    expect(next.samples.some((sample) => sample.flowLps > 0)).toBe(true);
    for (const sample of breath.samples) {
      expect(sample.flowLps).toBeCloseTo(sum(sample.regions.map((region) => region.flowLps)), 12);
    }
  });

  it('preserves the physical circuit state on PEEP changes and restores the complete state on retry', () => {
    const engine = new SimulationEngine(scenario);
    const ready = engine.getSnapshot();
    engine.updateSettings({ peepCmH2O: 8 });
    engine.start();
    const started = engine.getSnapshot();
    expect(started.circuit?.pressureCmH2O).toBe(ready.circuit?.pressureCmH2O);
    expect(started.circuit?.storedVolumeL).toBe(ready.circuit?.storedVolumeL);
    expect(started.regionalGasInventory).toEqual(ready.regionalGasInventory);
    expect(started.regions?.map((r) => r.viscoelasticPressureCmH2O)).toEqual(ready.regions?.map((r) => r.viscoelasticPressureCmH2O));
    engine.advance(1);
    engine.reset();
    expect(engine.getSnapshot()).toEqual(ready);
  });

  it.each(['inspiratory', 'expiratory'] as const)('conserves closed-system gas during a finite %s hold', (mode) => {
    const engine = new SimulationEngine(scenario);
    engine.start();
    if (mode === 'inspiratory') engine.requestInspiratoryHold();
    else engine.requestExpiratoryHold();
    engine.advance((mode === 'inspiratory' ? timing.inspiratoryTimeSeconds : timing.cycleTimeSeconds) + 0.02);
    const start = engine.getSnapshot();
    const closedVolume = (s: typeof start) => s.circuit!.storedVolumeL + sum(s.regions!.map((r) => r.volumeL));
    const closedTracer = (s: typeof start) => {
      const inventory = s.regionalGasInventory!;
      return inventory.systemic + sum(inventory.regional) + inventory.deadSpace + inventory.circuit - inventory.produced;
    };
    expect(start.holdActive).toBe(mode);
    expect(start.circuit!.sourceFlowLps).toBe(0);
    expect(start.circuit!.valveFlowLps).toBe(0);
    expect(Math.abs(start.circuit!.patientFlowLps)).toBeGreaterThan(0.001);
    engine.advance(0.5);
    const end = engine.getSnapshot();
    expect(closedVolume(end)).toBeCloseTo(closedVolume(start), 11);
    expect(closedTracer(end)).toBeCloseTo(closedTracer(start), 9);
    expect(end.regionalGasInventory?.eliminated).toBe(start.regionalGasInventory?.eliminated);
    expect(end.circuit?.pressureCmH2O).not.toBe(start.circuit?.pressureCmH2O);
    if (mode === 'inspiratory') engine.requestInspiratoryHold();
    else engine.requestExpiratoryHold();
    const released = engine.getSnapshot();
    const measured = released.measurements[mode === 'inspiratory' ? 'plateauPressureCmH2O' : 'totalPeepCmH2O'];
    expect(measured?.value).toBe(end.circuit?.pressureCmH2O);
    expect(measured?.incompleteEquilibration).toBe(true);

    const samples = (mode === 'inspiratory' ? released.ventilatorLoops!.current : released.ventilatorLoops!.previous)!.samples;
    const first = samples.findIndex((sample) => sample.phase === `${mode}-hold`);
    expect(samples[first].timeSeconds).toBe(samples[first - 1].timeSeconds);
    expect(samples[first].pressureCmH2O).toBe(samples[first - 1].pressureCmH2O);
    const entryStepLpm = (samples[first].flowLps - samples[first - 1].flowLps) * 60;
    if (mode === 'inspiratory') expect(entryStepLpm).toBe(0);
    else expect(entryStepLpm).toBeCloseTo(-0.88, 2);
    const after = mode === 'inspiratory' ? samples.at(-1)! : released.ventilatorLoops!.current!.samples[0];
    expect(after.pressureCmH2O).toBe(end.circuit?.pressureCmH2O);
    expect(after.flowLps).toBe(end.circuit?.patientFlowLps);
  });

  it('forecasts the combined mechanics and circuit tracer without changing the live state', () => {
    const lung = new RegionalLungModel(scenario);
    const before = lung.mechanics.dynamics!.state();
    const inventory = lung.gas!.inventory();
    const changed = { ...scenario.initialSettings, respiratoryRateBpm: 10 };
    expect(lung.forecastMechanics(changed).converged).toBe(true);
    expect(lung.forecastVentilation(changed)?.converged).toBe(true);
    expect(lung.mechanics.dynamics!.state()).toEqual(before);
    expect(lung.gas!.inventory()).toEqual(inventory);
  });

  it.each([{ pattern: 'full-ramp', flow: 60 }, { pattern: 'sine', flow: 40 }] as const)(
    'completes the active case with $pattern after reducing the rate', ({ pattern, flow }) => {
      const engine = new SimulationEngine(scenario);
      engine.start();
      engine.updateSettings({ respiratoryRateBpm: 10, flowPattern: pattern, inspiratoryFlowLps: flow / 60 });
      engine.advance(100);
      expect(engine.getSnapshot(false).status).toBe('completed');
    },
  );

  it('retains the independent terminal plateau limit with compliant hardware', () => {
    const engine = new SimulationEngine(scenario);
    engine.updateSettings({ tidalVolumeL: 0.72 });
    engine.start();
    engine.advance(3);
    expect(engine.getSnapshot(false).error).toMatchObject({ type: 'terminal', thresholdCmH2O: 30 });
  });
});
