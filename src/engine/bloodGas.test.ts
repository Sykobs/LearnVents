import { describe, expect, it } from 'vitest';
import { oxygenationFixtures } from '../scenarios/oxygenationFixtures';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { BloodGasModel, oxygenSaturation } from './bloodGas';
import { ParallelGas } from './parallelGas';
import type { RegionalPhase } from './parallelMechanics';
import { RegionalLungModel } from './regionalLungModel';
import { SimulationEngine } from './simulationEngine';
import { initialAeration } from './thoracicMechanics';
import { nominalSourceVolume } from './ventilatorController';
import { calculateBreathTiming } from './volumeControl';

const preset = oxygenationFixtures.lowVq;

describe('coupled arterial blood gases', () => {
  it('passes through mixed venous content for a fully shunted region and ignores unperfused units', () => {
    const regions = preset.compartments;
    const volumes = preset.initialRegionalDistendingVolumesL!;
    const gas = new ParallelGas(regions, preset.gasExchange!, 1, volumes);
    const exchange = new BloodGasModel({ ...preset.bloodGas, shuntByRegion: {
      [regions[0].id]: { fixedFraction: 1, recruitmentSensitiveFraction: 0 },
    } }, preset.gasExchange!, regions, gas, volumes, [0, 0, 0, 1, 0], 0, 30);
    const aeration = regions.map(initialAeration);
    exchange.exchange(1, { volumesBeforeL: [0, 0, 0, 1, 0], outgoingL: [0, 0, 0, 1, 0], pulmonaryByRegionL: [1, 0] }, aeration);
    expect(exchange.snapshot(0).spO2Percent).toBeNull();
    exchange.exchange(1, { volumesBeforeL: [0, 0, 0, 0, 1], outgoingL: [0, 0, 0, 0, 1], pulmonaryByRegionL: [0, 0] }, aeration);
    const result = exchange.snapshot(5).arterial!;
    expect(result.paO2MmHg).toBeCloseTo(40, 8);
    expect(result.paCo2MmHg).toBeCloseTo(46, 8);
    expect(result.pH).toBeLessThan(7.4);
    expect(gas.regionalCo2MmHg(volumes)).toEqual([55, 55]);
  });

  it('preserves the oxygen saturation plateau at high arterial oxygen pressure', () => {
    expect(oxygenSaturation(400) - oxygenSaturation(200)).toBeLessThan(0.005);
  });

  it('conserves both species across breaths, holds and a FiO₂ change with 10 and 5 ms steps', () => {
    const drive = (step: number) => {
      const lung = new RegionalLungModel(preset);
      const initial = lung.bloodGas!.conservation();
      for (let breath = 0; breath < 12; breath++) {
        const settings = { ...preset.initialSettings, fio2Percent: breath < 5 ? 30 : 60 };
        const timing = calculateBreathTiming(settings);
        const run = (phase: RegionalPhase, duration: number) => {
          for (let elapsed = 0; elapsed < duration - 1e-10;) {
            const dt = Math.min(duration - elapsed, step);
            lung.advanceControlled(phase, dt, settings, elapsed,
              (offset) => phase === 'inspiration' ? nominalSourceVolume(settings, timing, elapsed + offset) : 0);
            elapsed += dt;
          }
        };
        lung.beginBreath();
        run('inspiration', timing.inspiratoryTimeSeconds);
        if (breath === 5) run('inspiratory-hold', 1);
        lung.beginExpiration();
        run('expiration', timing.expiratoryTimeSeconds);
        if (breath === 7) run('expiratory-hold', 1);
        lung.finishAerationCycle();
      }
      const final = lung.bloodGas!.conservation();
      expect(final.oxygen).toBeCloseTo(initial.oxygen, 6);
      expect(final.carbon).toBeCloseTo(initial.carbon, 6);
      return lung.bloodGas!.snapshot(lung.cardiovascular!.cardiacOutputLpm).arterial!;
    };
    const coarse = drive(0.01);
    const fine = drive(0.005);
    for (const field of ['paO2MmHg', 'paCo2MmHg'] as const) {
      expect(Math.abs(coarse[field] - fine[field]) / fine[field]).toBeLessThan(0.02);
    }
  }, 20_000);

  it('compares FiO₂ and PEEP changes in the live teaching cases', () => {
    const run = (scenario: typeof preset | typeof oxygenationFixtures.recruitableShunt,
      settings: Parameters<SimulationEngine['updateSettings']>[0]) => {
      const engine = new SimulationEngine(scenario, true);
      engine.start();
      engine.advance(120);
      const before = engine.getSnapshot(false);
      engine.updateSettings(settings);
      engine.advance(120);
      const after = engine.getSnapshot(false);
      expect(after.status).toBe('running');
      expect(after.oxygenation!.spO2Percent).toBeGreaterThan(0);
      expect(after.oxygenation!.spO2Percent).toBeLessThanOrEqual(100);
      return { before, after, gain: after.oxygenation!.arterial!.paO2MmHg - before.oxygenation!.arterial!.paO2MmHg };
    };
    const low = run(preset, { fio2Percent: 60 });
    const shunt = run(oxygenationFixtures.recruitableShunt, { fio2Percent: 60 });
    expect(low.gain).toBeGreaterThan(shunt.gain + 20);
    const peep = run(oxygenationFixtures.recruitableShunt, { peepCmH2O: 10 });
    expect(peep.gain).toBeGreaterThan(0);
    expect(peep.after.cardiovascular!.cardiacOutputLpm).toBeLessThan(peep.before.cardiovascular!.cardiacOutputLpm);
    expect(peep.after.oxygenation!.oxygenDeliveryMlPerMinute).toBeGreaterThan(0);
  }, 30_000);

  it('freezes oxygenation on pause and restores the same initial state after reset', () => {
    const engine = new SimulationEngine(preset, true);
    const initial = engine.getSnapshot(false).oxygenation!;
    const run = () => {
      engine.start();
      engine.advance(4);
      engine.pause();
      const sample = engine.getSnapshot(false).oxygenation!;
      engine.advance(2);
      expect(engine.getSnapshot(false).oxygenation).toEqual(sample);
      return sample;
    };
    const sample = run();
    expect(sample.trend.length).toBeGreaterThan(initial.trend.length);
    engine.reset();
    expect(engine.getSnapshot(false).oxygenation).toEqual(initial);
    expect(run()).toEqual(sample);
    expect(new SimulationEngine(severeAsthmaScenario).getSnapshot(false).oxygenation).toBeUndefined();
  });
});
