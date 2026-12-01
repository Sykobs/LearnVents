import { describe, expect, it } from 'vitest';
import { resistanceOnlySevereAsthmaFixture as severeAsthmaScenario } from './testFixtures';
import {
  elasticPressure, elasticPressureDifference, instantaneousCompliance, stiffnessRatio,
  validateElasticMechanics, volumeAtPressure,
} from './elasticMechanics';
import { ParallelGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, sum } from './parallelMechanics';

const severeAsthmaCompartments = severeAsthmaScenario.compartments!;
const [fast, slow] = severeAsthmaCompartments;

describe('nonlinear pressure–volume relation', () => {
  it.each([
    [0.4, 16, 25], [0.5, 20.3333333333, 20], [0.6, 26.6666666667, 12.5],
    [0.7, 37, 7.6923076923], [0.8, 53.3333333333, 5],
  ])('matches the analytical fixture and inverse at %s L', (volume, pressure, compliance) => {
    expect(elasticPressure(volume, slow)).toBeCloseTo(pressure, 9);
    expect(1000 * instantaneousCompliance(volume, slow)).toBeCloseTo(compliance, 9);
    expect(volumeAtPressure(elasticPressure(volume, slow), slow)).toBeCloseTo(volume, 13);
  });

  it('is continuous at the threshold and has the specified numerical derivative', () => {
    const h = 1e-7;
    for (const volume of [0.15, 0.4, 0.5, 0.6, 0.9, 1.2]) {
      const lower = elasticPressure(volume - h, slow);
      const upper = elasticPressure(volume + h, slow);
      expect(upper).toBeGreaterThan(lower);
      expect(1 / ((upper - lower) / (2 * h))).toBeCloseTo(instantaneousCompliance(volume, slow), 9);
      expect(elasticPressureDifference(volume + h, volume - h, slow)).toBeCloseTo(upper - lower, 11);
    }
    expect(elasticPressure(0.4 - h, slow)).toBeCloseTo(elasticPressure(0.4 + h, slow), 4);
    expect(instantaneousCompliance(0.4 - h, slow)).toBeCloseTo(instantaneousCompliance(0.4 + h, slow), 12);
    expect([0.41, 0.5, 0.6, 0.9].every((volume, i, volumes) =>
      i === 0 || instantaneousCompliance(volume, slow) < instantaneousCompliance(volumes[i - 1], slow))).toBe(true);
    expect(stiffnessRatio(0.6, slow)).toBeCloseTo(2, 13);
    expect(elasticPressureDifference(0.7, 0.6, slow)).toBeGreaterThan(elasticPressureDifference(0.4, 0.3, slow));
  });

  it('validates the pressure and volume domain and keeps disabled compliance linear', () => {
    for (const compliance of [0, NaN, Infinity, -0.01]) {
      expect(() => validateElasticMechanics({ ...slow, complianceLPerCmH2O: compliance })).toThrow(RangeError);
    }
    for (const scale of [0, NaN, Infinity, -1]) {
      expect(() => validateElasticMechanics({ ...slow, nonlinearCompliance: { ...slow.nonlinearCompliance!, stiffeningScaleL: scale } })).toThrow(RangeError);
    }
    expect(() => elasticPressure(-0.01, slow)).toThrow(RangeError);
    expect(() => volumeAtPressure(-1, slow)).toThrow(RangeError);
    const disabled = { ...slow, nonlinearCompliance: { ...slow.nonlinearCompliance!, enabled: false } };
    expect(elasticPressure(0.8, disabled)).toBe(32);
    expect(instantaneousCompliance(0.8, disabled)).toBe(0.025);
    expect(volumeAtPressure(32, disabled)).toBe(0.8);
  });
});

describe('nonlinear elastic mechanics in the parallel solver', () => {
  it('keeps volume across a PEEP change and approaches nonlinear equilibrium without crossing it', () => {
    const region = { ...slow, nonlinearExpiration: undefined };
    const lung = new ParallelMechanics([region], [0.7]);
    expect(lung.excessVolumes(16)[0]).toBeCloseTo(0.3, 12);
    expect(lung.excessVolumes(26.666666666666668)[0]).toBeCloseTo(0.1, 12);
    expect(lung.volumesL).toEqual([0.7]);
    lung.step('expiration', 30, 26.666666666666668);
    expect(lung.volumesL[0]).toBeGreaterThan(0.6);
    expect(lung.volumesL[0]).toBeLessThan(0.6001);
    lung.step('expiration', 60, 26.666666666666668);
    expect(lung.volumesL[0]).toBeCloseTo(0.6, 10);
    expect(lung.volumesL[0]).toBeGreaterThanOrEqual(lung.equilibriumVolumes(26.666666666666668)[0]);
    expect(lung.output('expiration', 26.666666666666668).pressureCmH2O).toBe(26.666666666666668);
  });

  it('redistributes prescribed inspiration as a branch stiffens without changing total delivery', () => {
    const elastic = new ParallelMechanics([fast, slow], [0.22, 0.59]);
    const linear = new ParallelMechanics([fast, slow].map((region) => ({ ...region, nonlinearCompliance: undefined })), [0.22, 0.59]);
    const nonlinearChange = elastic.step('inspiration', 0.5, 3, 0.42);
    const linearChange = linear.step('inspiration', 0.5, 3, 0.42);
    expect(sum(nonlinearChange)).toBeCloseTo(0.42, 12);
    expect(nonlinearChange[1]).toBeLessThan(linearChange[1]);
    expect(nonlinearChange[0]).toBeGreaterThan(linearChange[0]);
  });

  it.each(['inspiratory-hold', 'expiratory-hold'] as const)('conserves volume and tracer during %s and tends to the theoretical pressure', (phase) => {
    const regions = [fast, slow];
    const before = [0.1, 0.7];
    const lung = new ParallelMechanics(regions, before);
    const gas = new ParallelGas(regions, severeAsthmaScenario.gasExchange!, 24, before, 55, [42, 66]);
    const content = () => {
      const state = gas.inventory();
      return state.systemic + sum(state.regional) + state.deadSpace + state.eliminated - state.produced;
    };
    const initialContent = content();
    const equilibrium = lung.equilibratedPressure();
    expect(sum(regions.map((region) => volumeAtPressure(equilibrium, region)))).toBeCloseTo(sum(before), 12);
    expect(equilibrium).toBeGreaterThan(sum(before) / 0.04);
    const initial = lung.output(phase, 3);
    expect(initial.flowLps).toBe(0);
    expect(initial.regionalFlowsLps[1]).toBeLessThan(0);
    expect(initial.pressureCmH2O).not.toBeCloseTo(equilibrium, 1);
    lung.step(phase, 45, 3, 0, (dt, start, change) => gas.step(phase, dt, start, change));
    expect(sum(lung.volumesL)).toBeCloseTo(sum(before), 11);
    expect(content()).toBeCloseTo(initialContent, 9);
    expect(gas.inventory().eliminated).toBe(0);
    expect(lung.alveolarPressures()[0]).toBeCloseTo(lung.alveolarPressures()[1], 3);
    expect(lung.output(phase, 3).pressureCmH2O).toBeCloseTo(equilibrium, 3);
  });

  it('keeps a very stiff nonlinear hold stable without a volume cap', () => {
    const stiff = { ...fast, nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.25, stiffeningScaleL: 0.015 } };
    const lung = new ParallelMechanics([stiff, slow], [0.58, 0.4]);
    const [high, low] = lung.alveolarPressures();
    lung.step('expiratory-hold', 0.05, 3);
    const pressures = lung.alveolarPressures();
    expect(pressures.every((pressure) => pressure > low && pressure < high)).toBe(true);
    expect(sum(lung.volumesL)).toBeCloseTo(0.98, 11);
  });

  it('converges with timestep refinement and does not mutate the forecast input', () => {
    const settings = severeAsthmaScenario.initialSettings;
    const start = severeAsthmaCompartments.map((region) => volumeAtPressure(settings.peepCmH2O, region));
    const original = [...start];
    const standard = predictRegionalMechanics(severeAsthmaCompartments, start, settings);
    const fine = predictRegionalMechanics(severeAsthmaCompartments, start, settings, { stepSeconds: 0.0025 });
    expect(start).toEqual(original);
    expect(standard.converged && fine.converged).toBe(true);
    expect(standard.plateauCmH2O).toBeCloseTo(fine.plateauCmH2O, 3);
    expect(standard.totalTrappedVolumeL).toBeCloseTo(fine.totalTrappedVolumeL, 5);
  });
});
