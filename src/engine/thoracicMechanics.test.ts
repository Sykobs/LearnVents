import { describe, expect, it } from 'vitest';
import type { LungCompartment } from '../domain';
import { sprint8SevereAsthmaScenario } from '../scenarios/archive/sprint8SevereAsthma';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';
import { ParallelGas } from './parallelGas';
import { forecastRelaxedHold, ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum } from './parallelMechanics';
import { RegionalLungModel } from './regionalLungModel';
import { SimulationEngine } from './simulationEngine';
import { approachRecruitment, lungCompliance, lungRecoil } from './thoracicMechanics';

const linear = thoracicFixtures.linear;
const thorax = linear.thoracicMechanics!;
const region = linear.compartments![0];
const closure = { enabled: true, initiallyClosed: true, openingPressureCmH2O: 15, closingPressureCmH2O: 8,
  openingExposureSeconds: 0.1, closingExposureSeconds: 0.1 };
const makePair = (first: LungCompartment, second: LungCompartment) => [first, { ...second, id: 'other' }];
const compliant = { thoracicMechanics: thorax, circuitComplianceLPerCmH2O: 0.002,
  initialState: { circuitPressureCmH2O: 5, tissuePressureCmH2O: [0, 0] } };

describe('thoracic pressure and aeration', () => {
  it('partitions linear recoil and preserves the original static respiratory system compliance', () => {
    const lung = new ParallelMechanics([region], [0.12], 0, { thoracicMechanics: thorax });
    expect(lung.referenceComplianceLPerCmH2O).toBeCloseTo(0.04, 12);
    const dynamic = lung.dynamics!;
    expect(dynamic.recoil(0.52, 0) - dynamic.recoil(0.12, 0)).toBeCloseTo(8, 12);
    expect(dynamic.pleural([0.52]) - dynamic.pleural([0.12])).toBeCloseTo(2, 12);
    expect(lung.equilibratedPressure([0.52]) - lung.equilibratedPressure()).toBeCloseTo(10, 12);
    expect(lung.equilibriumVolumes(-2)[0]).toBeCloseTo(-0.08, 12);
  });

  it('shares pleural pressure across regions including isolated ones', () => {
    const lung = new ParallelMechanics(makePair({ ...region, airwayClosure: closure }, region), [0.5, 0.1], 3, compliant);
    const before = lung.alveolarPressures();
    expect(lung.dynamics!.pleural([0.5, 0.3]) - lung.dynamics!.pleural([0.5, 0.1])).toBeCloseTo(1, 12);
    const after = lung.alveolarPressures([0.5, 0.3]);
    expect(after[0] - before[0]).toBeCloseTo(1, 12);
    expect(after[1] - before[1]).toBeCloseTo(5, 12);
    lung.step('expiratory-hold', 0.05, 3);
    expect(lung.volumesL[0]).toBe(0.5);
    expect(lung.output('expiratory-hold', 3).regionalFlowsLps[0]).toBe(0);
    expect(lung.equilibratedPressure()).toBeLessThan(lung.equilibratedPressure(lung.volumesL, true));
    expect(lung.circuitPatientEquilibriumCmH2O()).toBeLessThan(lung.equilibratedPressure(lung.volumesL, true));
  });

  it.each([[0.2, 1, 0.705696447], [1, 0.1, 0.431091497]])('updates fraction %s towards %s analytically', (initial, target, expected) => {
    expect(approachRecruitment(initial, target, 2, 2)).toBeCloseTo(expected, 8);
  });

  it('changes recoil and compliance without changing anatomical gas volume or tracer content', () => {
    const recruiting = thoracicFixtures.recruitable.compartments[1];
    const volume = 0.02;
    const gas = new ParallelGas([recruiting], linear.gasExchange!, 24, [volume]);
    const before = gas.inventory();
    expect(lungRecoil(volume, recruiting, 0.4)).not.toBeCloseTo(lungRecoil(volume, recruiting, 1));
    expect(lungCompliance(volume, recruiting, 0.4)).toBeCloseTo(0.008);
    expect(gas.inventory()).toEqual(before);
    expect(gas.regionalCo2MmHg([volume])[0]).toBeCloseTo(55);
    expect(lungRecoil(volume, recruiting, 1)).toBe(lungRecoil(volume, {
      ...recruiting, recruitment: { ...recruiting.recruitment!, enabled: false },
    }, 1));
    const lung = new ParallelMechanics([recruiting], [0.12], 0, { thoracicMechanics: thorax });
    lung.step('inspiratory-hold', 0.2, 3, 0, (_seconds, _before, changes) => {
      expect(changes[0]).toBeCloseTo(0, 12);
    });
    expect(lung.dynamics!.aeration[0].fraction).toBeGreaterThan(0.6);
    expect(lung.volumesL[0]).toBe(0.12);
  });

  it('holds recruitment in the hysteresis band and resolves changing fractions under timestep refinement', () => {
    const model = thoracicFixtures.recruitable;
    const middle = model.compartments[1];
    const lung = new ParallelMechanics([middle], [-0.002], 0, { thoracicMechanics: thorax });
    const gasVolume = lung.volumesL[0];
    lung.step('expiratory-hold', 1, 3);
    expect(lung.dynamics!.aeration[0].fraction).toBe(0.6);
    expect(lung.volumesL[0]).toBe(gasVolume);
    const coarse = new RegionalLungModel(model).mechanics;
    const fine = new RegionalLungModel(model).mechanics;
    runRegionalBreath(coarse, model.initialSettings, 0.02);
    runRegionalBreath(fine, model.initialSettings, 0.0025);
    for (let i = 0; i < model.compartments.length; i++) {
      expect(coarse.volumesL[i]).toBeCloseTo(fine.volumesL[i], 3);
      expect(coarse.dynamics!.aeration[i].fraction).toBeCloseTo(fine.dynamics!.aeration[i].fraction, 2);
    }
    expect(coarse.dynamics!.aeration.some((a) => a.recruited > 0)).toBe(true);
    expect(coarse.dynamics!.aeration.some((a) => a.derecruited > 0)).toBe(true);
  });

  it('detects closure and delayed reopening when every airway is isolated', () => {
    const closed = { ...region, airwayClosure: { ...closure, initiallyClosed: false } };
    const lung = new ParallelMechanics([closed], [0.2], 3, {
      thoracicMechanics: thorax, circuitComplianceLPerCmH2O: 0.002,
      initialState: { circuitPressureCmH2O: 3, tissuePressureCmH2O: [0] },
    });
    lung.step('expiration', 0.09, 3);
    expect(lung.dynamics!.aeration[0].closed).toBe(false);
    lung.step('expiration', 0.03, 3);
    expect(lung.dynamics!.aeration[0].closed).toBe(true);
    const volume = lung.volumesL[0];
    lung.step('expiratory-hold', 0.15, 3);
    expect(lung.volumesL[0]).toBe(volume);
    expect(lung.output('expiratory-hold', 3).regionalFlowsLps).toEqual([0]);
    lung.step('inspiration', 0.07, 3, 0.04);
    expect(lung.dynamics!.aeration[0].closed).toBe(true);
    lung.step('inspiratory-hold', 0.15, 3);
    expect(lung.dynamics!.aeration[0].closed).toBe(false);
  });

  it('conserves combined circuit and lung volume and CO₂ when the airway topology changes', () => {
    const scenario = thoracicFixtures.closure;
    const lung = new RegionalLungModel(scenario);
    const initial = lung.gas!.inventory();
    const mean = (g: typeof initial) => sum(g.regional) + g.systemic + g.deadSpace + g.circuit + g.eliminated - g.produced;
    const settings = { ...scenario.initialSettings, inspiratoryPressureCutoffCmH2O: 70, inspiratoryFlowLps: 1.5 };
    runRegionalBreath(lung.mechanics, settings, 0.01, (phase, dt, before, changes, circuit) => {
      if (circuit) expect(sum(changes) + circuit.storedAfterL - circuit.storedBeforeL).toBeCloseTo(
        circuit.sourceL + (circuit.makeupL ?? 0) - circuit.valveL, 9);
      lung.gas!.step(phase, dt, before, changes, circuit);
    });
    expect(mean(lung.gas!.inventory())).toBeCloseTo(mean(initial), 8);
    expect(lung.mechanics.dynamics!.patencyEvents.some((event) => !event.closed)).toBe(true);
  });

  it('clones slowly changing state and declines a forecast before a full mechanical cycle', () => {
    const scenario = thoracicFixtures.recruitable;
    const model = new RegionalLungModel(scenario);
    const state = model.mechanics.dynamics!.state();
    const inventory = model.gas!.inventory();
    const result = predictRegionalMechanics(model.mechanics.regions, model.mechanics.volumesL, scenario.initialSettings, {
      thoracicMechanics: scenario.thoracicMechanics, maximumSeconds: 1, initialState: state,
    });
    expect(result.converged).toBe(false);
    expect(result.numericalFailure).toBeUndefined();
    expect(model.mechanics.dynamics!.state()).toEqual(state);
    expect(model.gas!.inventory()).toEqual(inventory);
  });

  it('converges under hold refinement with communicating and isolated reservoirs', () => {
    const regions = makePair({ ...region, airwayClosure: { ...closure, openingPressureCmH2O: 40 } }, region);
    const make = () => new ParallelMechanics(regions, [0.5, 0.06], 3, compliant);
    const coarse = make();
    const fine = make();
    for (let i = 0; i < 100; i++) coarse.step('expiratory-hold', 0.01, 3);
    for (let i = 0; i < 200; i++) fine.step('expiratory-hold', 0.005, 3);
    expect(coarse.dynamics!.pressure).toBeCloseTo(fine.dynamics!.pressure, 4);
    expect(coarse.volumesL[0]).toBe(0.5);
    const before = coarse.dynamics!.state();
    const relaxed = forecastRelaxedHold(coarse, linear.initialSettings, 15);
    expect(relaxed.converged).toBe(true);
    expect(relaxed.pressureCmH2O).toBeCloseTo(coarse.circuitPatientEquilibriumCmH2O(), 5);
    expect(coarse.dynamics!.state()).toEqual(before);
  });

  it('completes the thoracic Severe Asthma case in pressure control', () => {
    const engine = new SimulationEngine(severeAsthmaScenario);
    engine.start();
    engine.updateSettings({ respiratoryRateBpm: 10, ventilation: {
      mode: 'PCV', pressureAbovePeepCmH2O: 24, inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.25,
    } });
    engine.advance(55);
    expect(engine.getSnapshot(false).status).toBe('completed');
  }, 20_000);

  it('retains the legacy reference and restores the configured aeration state on reset', () => {
    const legacy = new SimulationEngine(sprint8SevereAsthmaScenario, true);
    expect(legacy.getSnapshot(false).autoPeepSafety.autoPeepCmH2O).toBeCloseTo(7.7808525632, 8);
    const main = new SimulationEngine(severeAsthmaScenario, true);
    expect(main.getSnapshot(false).regions?.every((r) => r.aeration?.fraction === 1 && !r.aeration.airwayClosed)).toBe(true);
    const engine = new SimulationEngine(thoracicFixtures.recruitable, true);
    const initial = engine.getSnapshot(false);
    engine.start();
    engine.advance(5);
    expect(engine.getSnapshot(false).regions?.some((r, i) => r.aeration?.fraction !== initial.regions?.[i].aeration?.fraction)).toBe(true);
    engine.reset();
    expect(engine.getSnapshot(false)).toEqual(initial);
  });
});
