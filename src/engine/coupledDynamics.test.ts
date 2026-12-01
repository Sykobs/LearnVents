import { describe, expect, it } from 'vitest';
import { relaxTissue } from './coupledDynamics';
import { ParallelGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum } from './parallelMechanics';
import { normalLoopCompartment as normal } from './testFixtures';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';

const compliance = 0.002;
const closed = (pressure: number) => ({
  circuitComplianceLPerCmH2O: compliance,
  initialState: { circuitPressureCmH2O: pressure, tissuePressureCmH2O: [0] },
});
const gasConfig = severeAsthmaScenario.gasExchange!;
const content = (gas: ParallelGas) => {
  const inv = gas.inventory();
  return inv.systemic + sum(inv.regional) + inv.deadSpace + inv.circuit + inv.eliminated - inv.produced;
};

describe('directional airway resistance', () => {
  const limited = {
    ...normal, expiratoryResistanceCmH2OPerLps: 40,
    nonlinearExpiration: {
      quadraticResistanceCmH2OPerLpsSquared: 20, referenceGasVolumeL: 2.5,
      resistanceVolumeExponent: 1, flowLimitationEnabled: true,
      referenceMaxFlowLps: 0.04, flowLimitVolumeExponent: 1,
    },
  };

  it('selects flow separately in each region and retains the outward ceiling in either breath phase', () => {
    const lung = new ParallelMechanics([limited, { ...limited, id: 'second' }], [0.5, 0.1], 3, {
      ...closed(5), initialState: { circuitPressureCmH2O: 5, tissuePressureCmH2O: [0, 0] },
    });
    const breath = lung.output('inspiration', 3);
    expect(breath.regionalFlowsLps[0]).toBeCloseTo(-0.04, 12);
    expect(breath.regionalFlowsLps[1]).toBeCloseTo(0.3, 12);
    expect(lung.output('expiration', 3).regionalFlowsLps).toEqual(breath.regionalFlowsLps);

    const hold = lung.output('inspiratory-hold', 3);
    expect(hold.regionalFlowsLps).toEqual(lung.output('expiratory-hold', 3).regionalFlowsLps);
    expect(hold.regionalFlowsLps[0]).toBeLessThan(breath.regionalFlowsLps[0]);
    expect(hold.regionalFlowsLps[1]).toBe(breath.regionalFlowsLps[1]);
    expect(hold.valveFlowLps).toBe(0);
    expect(hold.sourceFlowLps).toBe(0);
  });

  it('uses the inward law for pressure-regulator makeup flow and the outward cap in the implicit stage', () => {
    const lung = new ParallelMechanics([limited], [0.5], 3, closed(10));
    expect(lung.output('expiration', 12).flowLps).toBe(0);
    expect(lung.output('expiration', 12).valveFlowLps).toBeLessThan(0);
    const [makeup] = lung.step('expiration', 0.001, 12);
    expect(makeup).toBeGreaterThan(0);
    const pressure = lung.dynamics!.pressure;
    expect(lung.output('expiration', 12).flowLps).toBeCloseTo((pressure - lung.alveolarPressures()[0]) / 10, 12);

    const outgoing = new ParallelMechanics([limited], [0.5], 3, closed(5));
    const dt = 0.001;
    const [change] = outgoing.step('inspiration', dt, 3);
    const stageVolume = 0.5 + change / 2;
    expect(change / dt).toBeCloseTo(-0.04 * (2 + stageVolume) / 2.5, 12);
    expect(outgoing.dynamics!.storage + outgoing.volumesL[0]).toBeCloseTo(0.51, 12);
  });
});

describe('Stage 7B, compliant circuit without tissue stress', () => {
  it('accounts for 54 mL compressing the circuit and 366 mL entering the patient for a 27 cmH₂O rise', () => {
    // Choose the branch resistance so the stiff one-step pressure drop yields the specified case.
    const dt = 0.01;
    const region = { ...normal, inspiratoryResistanceCmH2OPerLps: (30 - 0.516 / 0.05) / (0.366 / dt) };
    const lung = new ParallelMechanics([region], [0.15], 3, closed(3));
    const gas = new ParallelGas([region], gasConfig, 24, lung.volumesL, 55, [55], lung.dynamics!.storage);
    const initial = content(gas);
    const [patient] = lung.step('inspiration', dt, 3, 0.42,
      (duration, before, change, circuit) => gas.step('inspiration', duration, before, change, circuit));
    expect(lung.dynamics!.pressure).toBeCloseTo(30, 12);
    expect(lung.dynamics!.storage - 0.006).toBeCloseTo(0.054, 12);
    expect(patient).toBeCloseTo(0.366, 12);
    expect(content(gas)).toBeCloseTo(initial, 10);
  });

  it('equilibrates an occluded circuit at 10.3846 cmH₂O with internal flow and no external loss', () => {
    const lung = new ParallelMechanics([normal], [0.5], 3, closed(20));
    const gas = new ParallelGas([normal], gasConfig, 24, lung.volumesL, 55, [55], lung.dynamics!.storage);
    const initial = content(gas);
    const relaxedPressure = 0.54 / 0.052;
    expect(lung.equilibratedPressure()).toBe(10);
    expect(lung.circuitPatientEquilibriumCmH2O()).toBeCloseTo(relaxedPressure, 13);
    expect(lung.output('inspiratory-hold', 3).flowLps).toBeGreaterThan(0);
    expect(lung.output('expiration', 3).pressureCmH2O).toBe(20);
    expect(lung.output('inspiratory-hold', 12).pressureCmH2O).toBe(20);
    lung.step('inspiratory-hold', 2, 12, 0, (dt, before, change, circuit) => {
      expect(circuit?.sourceL).toBe(0);
      expect(circuit?.valveL).toBe(0);
      gas.step('inspiratory-hold', dt, before, change, circuit);
    });
    expect(lung.dynamics!.pressure).toBeCloseTo(relaxedPressure, 10);
    expect(sum(lung.volumesL) + lung.dynamics!.storage).toBeCloseTo(0.54, 12);
    expect(gas.inventory().eliminated).toBe(0);
    expect(content(gas)).toBeCloseTo(initial, 10);
  });

  it('delivers bounded extra source gas under compensation and accounts for actual patient volume', () => {
    const settings = { ...severeAsthmaScenario.initialSettings, flowPattern: 'square' as const, respiratoryRateBpm: 10 };
    const models = [0, 2].map((compensationMaxFlowLps) => {
      const lung = new ParallelMechanics([normal], [0.15], 3, { ...closed(3), compensationMaxFlowLps });
      const gas = new ParallelGas([normal], gasConfig, 24, lung.volumesL, 55, [55], lung.dynamics!.storage);
      const initial = content(gas);
      let inspirationStorage = 0;
      let expirationStarted = false;
      const result = runRegionalBreath(lung, settings, 0.01, (phase, dt, before, change, circuit) => {
        expect(circuit!.sourceL - circuit!.valveL - sum(change)).toBeCloseTo(circuit!.storedAfterL - circuit!.storedBeforeL, 11);
        if (phase === 'expiration' && !expirationStarted) {
          gas.beginExpiration();
          expirationStarted = true;
        }
        gas.step(phase, dt, before, change, circuit);
        if (phase === 'inspiration') {
          expect(circuit!.sourceL).toBeLessThanOrEqual(dt * (1 + compensationMaxFlowLps) + 1e-12);
          inspirationStorage = circuit!.storedAfterL;
        }
      });
      expect(content(gas)).toBeCloseTo(initial, 9);
      expect(result.sourceTidalVolumeL).toBeCloseTo(result.patientTidalVolumeL + inspirationStorage - 0.006, 11);
      return result;
    });
    expect(models[0].sourceTidalVolumeL).toBeCloseTo(0.42, 12);
    expect(models[0].patientTidalVolumeL).toBeLessThan(0.42);
    expect(models[1].sourceTidalVolumeL).toBeGreaterThan(0.42);
    expect(models[1].patientTidalVolumeL).toBeCloseTo(0.42, 3);
  });

  it('requires a positive outlet resistance with storage', () => {
    expect(() => new ParallelMechanics([normal], [0.15], 0, closed(3))).toThrow(/positive expiratory resistance/);
  });
});

describe('Stage 7C, tissue stress without compliant circuit', () => {
  const region = { ...normal, viscoelasticity: { enabled: true, stiffnessCmH2OPerL: 10, relaxationTimeSeconds: 1 } };
  it('relaxes exponentially at fixed volume and retains signed stress', () => {
    const lung = new ParallelMechanics([region], [0.5], 0, {
      initialState: { circuitPressureCmH2O: 0, tissuePressureCmH2O: [5] },
    });
    for (const expected of [1.839397, 0.676676, 0.248935]) {
      lung.step('inspiratory-hold', 1, 3);
      expect(lung.volumesL[0]).toBeCloseTo(0.5, 12);
      expect(lung.elasticPressures()[0]).toBeCloseTo(10, 12);
      expect(lung.dynamics!.tissue[0]).toBeCloseTo(expected, 5);
    }
    lung.step('expiration', 1, 3);
    expect(lung.dynamics!.tissue[0]).toBeLessThan(0);
  });
  it('matches the analytical constant-flow stress and differs at identical volume on deflation', () => {
    const lung = new ParallelMechanics([region], [0.3]);
    lung.step('inspiration', 1, 3, 0.5);
    expect(relaxTissue(0, 10, 1, 0.5, 1)).toBeCloseTo(3.160603, 6);
    expect(lung.dynamics!.tissue[0]).toBeCloseTo(3.160603, 6);
    const inflated = new ParallelMechanics([region], [0.5], 0, {
      initialState: { circuitPressureCmH2O: 0, tissuePressureCmH2O: [1] },
    });
    const deflated = new ParallelMechanics([region], [0.5], 0, {
      initialState: { circuitPressureCmH2O: 0, tissuePressureCmH2O: [-1] },
    });
    expect(inflated.alveolarPressures()[0] - deflated.alveolarPressures()[0]).toBeCloseTo(2, 12);
    expect(inflated.equilibratedPressure()).toBe(deflated.equilibratedPressure());
  });
  it('converges the persistent state and the coupled solver under timestep refinement', () => {
    const settings = { ...severeAsthmaScenario.initialSettings, flowPattern: 'square' as const };
    const [p, medium, fine] = [0.01, 0.005, 0.0025].map((stepSeconds) =>
      predictRegionalMechanics([region], [0.15], settings, { ...closed(3), circuitResistanceCmH2OPerLps: 3, stepSeconds }));
    expect(p.converged && medium.converged && fine.converged).toBe(true);
    expect(p.pipCmH2O).toBeCloseTo(fine.pipCmH2O, 1);
    expect(p.autoPeepCmH2O).toBeCloseTo(fine.autoPeepCmH2O, 2);
    const stressError = (prediction: typeof p) =>
      Math.abs(prediction.dynamicState!.tissuePressureCmH2O[0] - fine.dynamicState!.tissuePressureCmH2O[0]);
    expect(stressError(p)).toBeLessThan(0.002);
    expect(stressError(medium)).toBeLessThan(stressError(p));
    expect(p.dynamicState?.circuitPressureCmH2O).toBeCloseTo(fine.dynamicState!.circuitPressureCmH2O, 2);
  });
});
