import { describe, expect, it } from 'vitest';
import { resistanceOnlySevereAsthmaFixture as scenario } from './testFixtures';
import { ParallelGas, predictRegionalGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum } from './parallelMechanics';

const regions = scenario.compartments!;
const configuration = scenario.gasExchange!;
const initialVolumes = [0.065, 0.3];
const inventoryTotal = (state: ReturnType<ParallelGas['inventory']>) => state.systemic + sum(state.regional) + state.deadSpace + state.eliminated;

describe('conservative regional CO₂ transport', () => {
  it('conserves system, alveolar and airway content across production, exchange and repeated breaths', () => {
    const lung = new ParallelMechanics(regions, initialVolumes);
    const gas = new ParallelGas(regions, configuration, 24, initialVolumes, 55, [34, 78]);
    const before = gas.inventory();
    for (let i = 0; i < 12; i++) {
      let startedExpiration = false;
      runRegionalBreath(lung, scenario.initialSettings, 0.01, (phase, dt, before, change) => {
        if (phase === 'expiration' && !startedExpiration) { gas.beginExpiration(); startedExpiration = true; }
        gas.step(phase, dt, before, change);
      });
    }
    const after = gas.inventory();
    expect(after.eliminated).toBeGreaterThan(0);
    expect(inventoryTotal(after) - inventoryTotal(before)).toBeCloseTo(after.produced, 8);
  });

  it('transports outflow to the receiving region during an occlusion with zero external loss', () => {
    const settings = { ...configuration, co2ProductionMlPerMin: 1e-9 };
    const gas = new ParallelGas(regions, settings, 1e-9, initialVolumes, 55, [32, 78]);
    const before = gas.inventory();
    const sample = gas.step('expiratory-hold', 0.01, initialVolumes, [0.01, -0.01]);
    const after = gas.inventory();
    expect(after.regional[0] - before.regional[0]).toBeCloseTo(0.78, 8);
    expect(before.regional[1] - after.regional[1]).toBeCloseTo(0.78, 8);
    expect(after.eliminated).toBe(0);
    expect(after.deadSpace).toBe(before.deadSpace);
    expect(sample.expiredAlveolarVolumeL).toBe(0);
    expect(sample.sensorCo2MmHg).toBe(0);
  });

  it('uses outflow-weighted mixing and reinspires gas left in a shared airway', () => {
    const settings = { ...configuration, co2ProductionMlPerMin: 1e-9 };
    const noDeadSpace = new ParallelGas(regions, { ...settings, deadSpaceL: 0 }, 1e-9, initialVolumes, 55, [30, 60]);
    noDeadSpace.beginExpiration();
    const expired = noDeadSpace.step('expiration', 0.01, initialVolumes, [-0.03, -0.01]);
    expect(expired.sensorCo2MmHg).toBeCloseTo(37.5, 8);
    expect(expired.expiredAlveolarVolumeL).toBeCloseTo(0.04, 10);

    const airway = new ParallelGas(regions, settings, 1e-9, initialVolumes, 55, [30, 60]);
    const before = airway.inventory();
    airway.step('inspiration', 0.01, initialVolumes, [0.06, 0.04]);
    const after = airway.inventory();
    expect(before.deadSpace - after.deadSpace).toBeCloseTo(5.5, 9);
    expect(after.regional[0] - before.regional[0]).toBeCloseTo(3.3, 8);
    expect(after.regional[1] - before.regional[1]).toBeCloseTo(2.2, 8);
  });

  it.each([0, 0.45, 1])('conserves gas in regional airways with a mixing fraction of %s', (mixingFraction) => {
    const settings = { ...configuration, airwayTransport: { regionalDeadSpaceFraction: 0.45, mixingFraction } };
    const gas = new ParallelGas(regions, settings, 24, initialVolumes, 55, [34, 78]);
    const before = gas.inventory();
    const afterInspiration = initialVolumes.map((volume, i) => volume + [0.15, 0.05][i]);
    gas.step('inspiration', 0.3, initialVolumes, [0.15, 0.05]);
    gas.beginExpiration();
    const sample = gas.step('expiration', 0.4, afterInspiration, [-0.12, -0.03]);
    const afterExpiration = afterInspiration.map((volume, i) => volume - [0.12, 0.03][i]);
    gas.step('expiratory-hold', 0.02, afterExpiration, [0.01, -0.01]);
    const after = gas.inventory();
    expect(after.eliminated).toBeGreaterThan(0);
    expect(sample.expiredAlveolarVolumeL).toBeGreaterThan(0);
    expect(sample.expiredAlveolarVolumeL).toBeLessThan(0.15);
    expect(inventoryTotal(after) - inventoryTotal(before)).toBeCloseTo(after.produced, 9);
    expect(sum(gas.deadSpaceProfile().map(({ volumeL }) => volumeL))).toBeCloseTo(settings.deadSpaceL, 14);

    const finalVolumes = [afterExpiration[0] + 0.01, afterExpiration[1] - 0.01];
    const restored = new ParallelGas(regions, settings, 24, finalVolumes, gas.systemicCo2MmHg);
    restored.restoreTransport(structuredClone(gas.transportState()));
    expect(restored.deadSpaceDistance(gas.deadSpaceProfile(), true)).toBe(0);
    expect(restored.regionalCo2MmHg(finalVolumes)).toEqual(gas.regionalCo2MmHg(finalVolumes));
    expect(gas.uniformPerturbation(finalVolumes).maximumConcentrationMmHg(finalVolumes)).toBeCloseTo(1, 14);
  });

  it('produces a changing capnogram when differently ventilated regions have different concentrations', () => {
    function sampleCurve(co2: number[]) {
      const lung = new ParallelMechanics(regions, [0.29, 0.56]);
      const gas = new ParallelGas(regions, { ...configuration, co2ProductionMlPerMin: 1e-9 }, 1e-9, lung.volumesL, 55, co2);
      gas.beginExpiration();
      const values = [];
      for (let i = 0; i < 260; i++) {
        const before = [...lung.volumesL];
        const sample = gas.step('expiration', 0.01, before, lung.step('expiration', 0.01, 3));
        if (sample.expiredAlveolarVolumeL > 1e-9) values.push(sample.sensorCo2MmHg);
      }
      return values;
    }
    const homogeneous = sampleCurve([55, 55]);
    const heterogeneous = sampleCurve([33, 80]);
    expect(heterogeneous.length).toBeGreaterThan(100);
    expect(heterogeneous.at(-1)! - heterogeneous[2]).toBeGreaterThan(5);
    expect(homogeneous.at(-1)! - homogeneous[2]).toBeCloseTo(0, 8);
  });

  it('models a separate, slower CO₂ equilibrium without modifying the input gas reservoirs', () => {
    const mechanical = predictRegionalMechanics(regions, initialVolumes, scenario.initialSettings);
    const gas = new ParallelGas(regions, configuration, 24, initialVolumes);
    const inventory = gas.inventory();
    const prediction = predictRegionalGas(gas, initialVolumes, scenario.initialSettings, mechanical);
    expect(gas.inventory()).toEqual(inventory);
    expect(prediction.converged).toBe(true);
    expect(prediction.simulatedSeconds).toBeGreaterThan(mechanical.simulatedSeconds);
    expect(Math.abs(prediction.regionalCo2MmHg[0] - prediction.regionalCo2MmHg[1])).toBeGreaterThan(1);
    expect(predictRegionalGas(gas, initialVolumes, scenario.initialSettings, mechanical, { maximumSeconds: 5 }).converged).toBe(false);
  });
});
