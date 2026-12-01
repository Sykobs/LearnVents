import { describe, expect, it } from 'vitest';
import { resistanceOnlySevereAsthmaFixture as scenario } from './testFixtures';
import { effectiveExpiratoryResistance, gasVolumeRatio, maximumExpiratoryFlow, rohrerFlow } from './expiratoryMechanics';
import { ParallelGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum } from './parallelMechanics';

const regions = scenario.compartments!.map((region) => ({ ...region, nonlinearCompliance: undefined }));
const [fast, slow] = regions;

describe('nonlinear expiration', () => {
  it.each([-30, -0.001, 0, 0.001, 30])('inverts signed Rohrer pressure at %s cmH₂O', (pressure) => {
    const flow = rohrerFlow(pressure, 65, 50);
    expect(65 * flow + 50 * flow * Math.abs(flow)).toBeCloseTo(pressure, 12);
    expect(rohrerFlow(pressure, 65, 0)).toBe(pressure / 65);
  });

  it('retains exact exponential mechanics for an explicitly linear configuration', () => {
    const linear = { ...fast, nonlinearExpiration: { ...fast.nonlinearExpiration!,
      quadraticResistanceCmH2OPerLpsSquared: 0, resistanceVolumeExponent: 0, flowLimitationEnabled: false } };
    const reference = new ParallelMechanics([{ ...linear, nonlinearExpiration: undefined }], [0.5]);
    const lung = new ParallelMechanics([linear], [0.5]);
    expect(lung.output('expiration', 5)).toEqual(reference.output('expiration', 5));
    expect(lung.step('expiration', 0.75, 5)).toEqual(reference.step('expiration', 0.75, 5));
    expect(lung.volumesL[0]).toBeCloseTo(0.075 + 0.425 * Math.exp(-0.75 / (65 * 0.015)), 14);
  });

  it('uses anatomical volumes for effective resistance and the separate flow envelope', () => {
    const reference = gasVolumeRatio(slow, 0.075);
    const low = gasVolumeRatio(slow, 0);
    const high = gasVolumeRatio(slow, 0.475);
    expect(reference).toBeCloseTo(1, 14);
    expect(effectiveExpiratoryResistance(slow, reference)).toBe(280);
    expect(effectiveExpiratoryResistance(slow, low)).toBeGreaterThan(280);
    expect(effectiveExpiratoryResistance(slow, high)).toBeLessThan(280);
    expect(effectiveExpiratoryResistance(slow, 0.001)).toBe(280 * 4);
    expect(effectiveExpiratoryResistance(slow, 100)).toBe(280 * 0.4);
    expect(maximumExpiratoryFlow(slow, reference)).toBeCloseTo(0.03, 14);
    expect(maximumExpiratoryFlow(slow, low)).toBeLessThan(0.03);
    expect(maximumExpiratoryFlow(slow, high)).toBeGreaterThan(0.03);
    expect(() => gasVolumeRatio(slow, -slow.baselineGasVolumeL)).toThrow(/gas volume/);
  });

  it.each([
    { referenceGasVolumeL: 0 }, { referenceMaxFlowLps: Infinity }, { resistanceVolumeExponent: -1 },
    { flowLimitVolumeExponent: NaN }, { quadraticResistanceCmH2OPerLpsSquared: -1 }, { flowLimitationEnabled: null },
  ])('rejects invalid nonlinear parameters %j', (invalid) => {
    const region = { ...slow, nonlinearExpiration: { ...slow.nonlinearExpiration!, ...invalid } };
    expect(() => new ParallelMechanics([region as typeof slow], [0])).toThrow(/Nonlinear expiration/);
  });

  it('limits outward flow at fixed volume continuously and permits inward flow at higher PEEP', () => {
    const volume = 0.45;
    const lung = new ParallelMechanics([slow], [volume]);
    const palv = lung.alveolarPressures()[0];
    const ratio = gasVolumeRatio(slow, volume);
    const ceiling = maximumExpiratoryFlow(slow, ratio)!;
    const thresholdPeep = palv - effectiveExpiratoryResistance(slow, ratio) * ceiling -
      slow.nonlinearExpiration!.quadraticResistanceCmH2OPerLpsSquared * ceiling ** 2;
    const output = (peep: number) => lung.output('expiration', peep);
    const limited = output(thresholdPeep - 1e-6);
    const unrestricted = output(thresholdPeep + 1e-6);
    expect(limited.expiration?.[0].flowLimited).toBe(true);
    expect(unrestricted.expiration?.[0].flowLimited).toBe(false);
    expect(limited.flowLps).toBe(-ceiling);
    expect(output(thresholdPeep - 4).flowLps).toBe(-ceiling);
    expect(unrestricted.flowLps).toBeCloseTo(limited.flowLps, 7);
    const inward = output(42);
    expect(inward.flowLps).toBeGreaterThan(ceiling);
    expect(inward.expiration?.[0].flowLimited).toBe(false);
    expect(inward.pressureCmH2O).toBe(42);
    expect(lung.volumesL).toEqual([volume]);
  });

  it('does not reverse either flow direction by overshooting passive equilibrium in a stiff step', () => {
    const stiff = { ...fast, expiratoryResistanceCmH2OPerLps: 0.0001,
      nonlinearExpiration: { ...fast.nonlinearExpiration!, quadraticResistanceCmH2OPerLpsSquared: 0.0001,
        flowLimitationEnabled: false } };
    const lung = new ParallelMechanics([stiff, slow], [0.009, 0.48]);
    const peep = 9;
    const initial = [...lung.volumesL];
    let integrated = 0;
    lung.step('expiration', 0.8, peep, 0, (dt, before, change) => {
      expect(dt).toBeLessThanOrEqual(0.01);
      expect(change[0]).toBeGreaterThanOrEqual(0);
      expect(change[1]).toBeLessThanOrEqual(0);
      expect(before[0] + change[0]).toBeLessThanOrEqual(9 * 0.015);
      expect(before[1] + change[1]).toBeGreaterThanOrEqual(9 * 0.025);
      integrated += sum(change);
    });
    expect(sum(lung.volumesL) - sum(initial)).toBeCloseTo(integrated, 14);
    expect(lung.output('expiration', peep).regionalFlowsLps[0]).toBeGreaterThanOrEqual(-1e-12);
  });

  it('removes the ceiling during an expiratory hold and conserves gas and CO₂', () => {
    const initial = [0.06, 0.9];
    const lung = new ParallelMechanics(regions, initial);
    const gas = new ParallelGas(regions, scenario.gasExchange!, 24, initial, 55, [35, 65]);
    const inventory = gas.inventory();
    const tracer = (value: ReturnType<typeof gas.inventory>) => value.systemic + sum(value.regional) + value.deadSpace + value.eliminated;
    const output = lung.output('expiratory-hold', 3);
    expect(output.flowLps).toBe(0);
    expect(sum(output.regionalFlowsLps)).toBeCloseTo(0, 13);
    expect(output.regionalFlowsLps[1]).toBeLessThan(-maximumExpiratoryFlow(slow, gasVolumeRatio(slow, initial[1]))!);
    const beforeDifference = lung.alveolarPressures()[1] - lung.alveolarPressures()[0];
    lung.step('expiratory-hold', 2, 3, 0, (dt, before, changes) => gas.step('expiratory-hold', dt, before, changes));
    expect(sum(lung.volumesL)).toBeCloseTo(sum(initial), 12);
    expect(lung.volumesL[0]).toBeGreaterThan(initial[0]);
    expect(lung.alveolarPressures()[1] - lung.alveolarPressures()[0]).toBeLessThan(beforeDifference);
    expect(gas.inventory().eliminated).toBe(inventory.eliminated);
    expect(gas.inventory().deadSpace).toBe(inventory.deadSpace);
    gas.beginExpiration();
    lung.step('expiration', 4, 3, 0, (dt, before, changes) => gas.step('expiration', dt, before, changes));
    const after = gas.inventory();
    expect(after.eliminated).toBeGreaterThan(0);
    expect(tracer(after)).toBeCloseTo(tracer(inventory) + after.produced, 10);
  });

  it('converges under timestep refinement and matches the scenario regression fixture', () => {
    const settings = { ...scenario.initialSettings, inspiratoryRiseTimeSeconds: 0 };
    const start = regions.map((region) => region.complianceLPerCmH2O * settings.peepCmH2O);
    const regular = predictRegionalMechanics(regions, start, settings);
    const fine = predictRegionalMechanics(regions, start, settings, { stepSeconds: 0.0025 });
    expect(regular.converged && fine.converged).toBe(true);
    expect(regular.totalTrappedVolumeL).toBeCloseTo(fine.totalTrappedVolumeL, 5);
    expect(regular.autoPeepCmH2O).toBeCloseTo(9.18, 2);
    expect(regular.regionalAutoPeepCmH2O[0]).toBeCloseTo(0.48, 2);
    expect(regular.regionalAutoPeepCmH2O[1]).toBeCloseTo(14.39, 2);
    expect(regular.totalTrappedVolumeL * 1000).toBeCloseTo(367, 0);
    expect(regular.plateauCmH2O).toBeCloseTo(22.68, 2);
    expect(regular.pipCmH2O).toBeCloseTo(32.28, 2);
    const lung = new ParallelMechanics(regions, regular.endExpiratoryVolumesL);
    const breath = runRegionalBreath(lung, settings, 0.01);
    const inspiredMl = breath.endInspiratoryVolumesL.map((volume, i) => 1000 * (volume - regular.endExpiratoryVolumesL[i]));
    expect(sum(inspiredMl)).toBeCloseTo(420, 9);
    expect(inspiredMl[0]).toBeGreaterThan(249);
    expect(inspiredMl[0]).toBeLessThan(251);
    expect(inspiredMl[1]).toBeGreaterThan(169);
    expect(inspiredMl[1]).toBeLessThan(171);
  });
});
