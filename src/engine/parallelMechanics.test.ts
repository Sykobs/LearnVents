import { describe, expect, it } from 'vitest';
import type { FlowPattern } from '../domain';
import { resistanceOnlySevereAsthmaFixture as severeAsthmaScenario } from './testFixtures';
import { ParallelMechanics, predictRegionalMechanics, regionalTauSeconds, runRegionalBreath, sum } from './parallelMechanics';
import { calculatePeriodicSteadyStateResidualVolume } from './respiratoryMechanics';

const initial = severeAsthmaScenario.initialSettings;
const modes: FlowPattern[] = ['square', 'full-ramp', 'half-ramp', 'sine'];
const regions = severeAsthmaScenario.compartments!.map((region, i) => ({
  ...region, nonlinearCompliance: undefined, nonlinearExpiration: undefined, expiratoryResistanceCmH2OPerLps: i === 0 ? 80 : 280,
}));

describe('parallel respiratory mechanics', () => {
  it('matches the synthetic steady-state regression without hardcoded lung volumes', () => {
    const start = [0.045, 0.075];
    const result = predictRegionalMechanics(regions, start, { ...initial, inspiratoryRiseTimeSeconds: 0 });
    expect(start).toEqual([0.045, 0.075]);
    expect(result.converged).toBe(true);
    expect(result.excessVolumesL[0] * 1000).toBeCloseTo(13.92, 2);
    expect(result.excessVolumesL[1] * 1000).toBeCloseTo(295.66, 2);
    expect(result.regionalAutoPeepCmH2O[0]).toBeCloseTo(0.928, 3);
    expect(result.regionalAutoPeepCmH2O[1]).toBeCloseTo(11.826, 3);
    expect(result.autoPeepCmH2O).toBeCloseTo(7.74, 2);
    expect(result.plateauCmH2O).toBeCloseTo(21.24, 2);
    expect(result.pipCmH2O).toBeCloseTo(30.95, 2);
    expect((result.regionalAutoPeepCmH2O[0] + result.regionalAutoPeepCmH2O[1]) / 2).not.toBeCloseTo(result.autoPeepCmH2O, 1);
  });

  it('computes signed junction flow and absolute alveolar pressures', () => {
    const lung = new ParallelMechanics(regions, [0.5, 0.1]);
    expect(lung.alveolarPressures()).toEqual([0.5 / 0.015, 0.1 / 0.025]);
    const output = lung.output('inspiration', 3, 0.1);
    expect(output.regionalFlowsLps[0]).toBeLessThan(0);
    expect(sum(output.regionalFlowsLps)).toBeCloseTo(0.1, 12);
    expect(output.pressureCmH2O).toBeCloseTo((0.1 + (0.5 / 0.015) / 50 + (0.1 / 0.025) / 35) / (1 / 50 + 1 / 35), 10);
  });

  it('sums distinct expiratory exponentials and retains regional volume', () => {
    const start = [0.22, 0.45];
    const lung = new ParallelMechanics(regions, start);
    const peep = 3;
    const dt = 1.6;
    const tau = regions.map(regionalTauSeconds);
    expect(tau[0]).toBeCloseTo(1.2, 10);
    expect(tau[1]).toBeCloseTo(7, 10);
    const equilibrium = regions.map((r) => r.complianceLPerCmH2O * peep);
    const changes = lung.step('expiration', dt, peep);
    for (let i = 0; i < tau.length; i++) {
      expect(lung.volumesL[i]).toBeCloseTo(equilibrium[i] + (start[i] - equilibrium[i]) * Math.exp(-dt / tau[i]), 12);
      expect(lung.volumesL[i]).toBeGreaterThan(equilibrium[i]);
    }
    const flow = lung.output('expiration', peep);
    expect(flow.pressureCmH2O).toBe(3);
    expect(flow.flowLps).toBeCloseTo(-sum(lung.excessVolumes(peep).map((excess, i) => excess / tau[i])), 12);
    expect(sum(changes)).toBeCloseTo(sum(lung.volumesL) - sum(start), 12);
  });

  it.each(['inspiratory-hold', 'expiratory-hold'] as const)('redistributes at zero external flow during %s', (mode) => {
    const lung = new ParallelMechanics(regions, [0.09, 0.48]);
    const before = sum(lung.volumesL);
    const output = lung.output(mode, 3);
    expect(output.flowLps).toBe(0);
    expect(sum(output.regionalFlowsLps)).toBeCloseTo(0, 12);
    expect(output.regionalFlowsLps[1]).toBeLessThan(0);
    const first = lung.step(mode, 0.01, 3);
    expect(first[0]).toBeGreaterThan(0);
    expect(first[1]).toBeLessThan(0);
    for (let i = 0; i < 3_000; i++) lung.step(mode, 0.01, 3);
    expect(sum(lung.volumesL)).toBeCloseTo(before, 11);
    const pressure = lung.alveolarPressures();
    expect(Math.abs(pressure[0] - pressure[1])).toBeLessThan(0.01);
    expect(lung.output(mode, 3).pressureCmH2O).toBeCloseTo(before / 0.04, 2);
  });

  it.each(modes)('conserves total delivery and expiration with %s at high rate', (flowPattern) => {
    const lung = new ParallelMechanics(regions, [0.045, 0.075]);
    let delivered = 0;
    let expired = 0;
    const settings = { ...initial, flowPattern, respiratoryRateBpm: 35, tidalVolumeL: 0.8, inspiratoryFlowLps: 2 };
    runRegionalBreath(lung, settings, 0.01, (phase, _dt, _before, change) => {
      if (phase === 'inspiration') delivered += sum(change);
      if (phase === 'expiration') expired -= sum(change);
    });
    expect(delivered).toBeCloseTo(0.8, 11);
    expect(expired).toBeGreaterThan(0);
    expect(sum(lung.volumesL)).toBeCloseTo(0.12 + delivered - expired, 11);
  });

  it('changes regional delivery with flow shape even when total volume and Ti are matched', () => {
    const squareLung = new ParallelMechanics(regions, [0.065, 0.3]);
    const rampLung = new ParallelMechanics(regions, [0.065, 0.3]);
    const square = runRegionalBreath(squareLung, { ...initial, flowPattern: 'square', inspiratoryFlowLps: 0.5 }, 0.01);
    const ramp = runRegionalBreath(rampLung, initial, 0.01);
    expect(sum(square.endInspiratoryVolumesL)).toBeCloseTo(sum(ramp.endInspiratoryVolumesL), 12);
    expect(Math.abs(square.endInspiratoryVolumesL[0] - ramp.endInspiratoryVolumesL[0])).toBeGreaterThan(0.001);
  });

  it('reproduces the single-compartment model with three identical scaled branches', () => {
    const branch = {
      ...regions[0], complianceLPerCmH2O: 0.04 / 3, inspiratoryResistanceCmH2OPerLps: 90,
      expiratoryResistanceCmH2OPerLps: 300,
    };
    const split = ['a', 'b', 'c'].map((id) => ({ ...branch, id }));
    const result = predictRegionalMechanics(split, [0.04, 0.04, 0.04], initial);
    const reference = calculatePeriodicSteadyStateResidualVolume(initial, {
      complianceLPerCmH2O: 0.04, airwayResistanceCmH2OPerLps: 30, expiratoryResistanceCmH2OPerLps: 100, notes: '',
    });
    expect(result.totalTrappedVolumeL).toBeCloseTo(reference, 8);
    for (const volume of result.excessVolumesL) expect(volume).toBeCloseTo(result.totalTrappedVolumeL / 3, 10);
  });

  it('keeps stiff regional steps finite, rejects invalid configurations, and respects prediction budgets', () => {
    const stiff = [{ ...regions[0], inspiratoryResistanceCmH2OPerLps: 0.0001 }, regions[1]];
    const lung = new ParallelMechanics(stiff, [0.2, 0.1]);
    lung.step('inspiratory-hold', 0.05, 3);
    expect(lung.volumesL.every((volume) => Number.isFinite(volume) && volume > 0)).toBe(true);
    expect(sum(lung.volumesL)).toBeCloseTo(0.3, 10);
    expect(() => new ParallelMechanics([], [])).toThrow();
    expect(() => new ParallelMechanics([regions[0], regions[0]], [0, 0])).toThrow();
    const bounded = predictRegionalMechanics(regions, [0.045, 0.075], initial, { maximumSeconds: 1 });
    expect(bounded.converged).toBe(false);
    expect(bounded.simulatedSeconds).toBe(0);
  });
});
