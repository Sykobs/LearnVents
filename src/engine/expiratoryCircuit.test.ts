import { describe, expect, it } from 'vitest';
import { resistanceOnlySevereAsthmaFixture as severeAsthmaScenario } from './testFixtures';
import { volumeAtPressure } from './elasticMechanics';
import { ParallelGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum } from './parallelMechanics';
import { normalLoopCompartment as normal } from './testFixtures';

describe('patient-side expiratory circuit', () => {
  it.each([0, 2, 5])('matches the one-branch analytical solution with circuit resistance %s', (r) => {
    const lung = new ParallelMechanics([normal], [0.45], r);
    expect(lung.alveolarPressures()[0]).toBe(9);
    const output = lung.output('expiration', 3);
    expect(output.flowLps).toBeCloseTo(-6 / (10 + r), 12);
    expect(output.pressureCmH2O).toBeCloseTo(3 - r * output.flowLps, 12);
    lung.step('expiration', 0.75, 3);
    expect(lung.volumesL[0] - 0.15).toBeCloseTo(0.30 * Math.exp(-0.75 / (0.05 * (10 + r))), 9);
    expect(lung.output('expiration', 3).pressureCmH2O).toBeLessThanOrEqual(output.pressureCmH2O);
    lung.step('expiration', 12, 3);
    expect(lung.output('expiration', 3).pressureCmH2O).toBeCloseTo(3, 6);
  });

  it('preserves the prior zero-resistance path and allows finite inward makeup flow', () => {
    expect(() => new ParallelMechanics([normal], [0.15], -2)).toThrow(RangeError);
    const zero = new ParallelMechanics([normal], [0.45], 0);
    const previous = new ParallelMechanics([normal], [0.45]);
    expect(zero.output('expiration', 3)).toEqual(previous.output('expiration', 3));
    expect(zero.step('expiration', 0.31, 3)).toEqual(previous.step('expiration', 0.31, 3));
    const circuit = new ParallelMechanics([normal], [0.15], 5);
    const inward = circuit.output('expiration', 9);
    expect(inward.flowLps).toBeCloseTo(0.4, 12);
    expect(inward.pressureCmH2O).toBeCloseTo(7, 12);
    expect(circuit.volumesL).toEqual([0.15]);
  });

  it('conserves junction flow and preserves the local envelope as driving pressure changes', () => {
    const regions = severeAsthmaScenario.compartments!;
    const lung = new ParallelMechanics(regions, [0.295, 0.6], 5);
    const first = lung.output('expiration', 3);
    const second = lung.output('expiration', 0);
    expect(sum(first.regionalFlowsLps)).toBeCloseTo(first.flowLps, 13);
    expect(first.pressureCmH2O).toBeCloseTo(3 - 5 * first.flowLps, 12);
    expect(second.pressureCmH2O).toBeLessThan(first.pressureCmH2O);
    expect(first.expiration![1].flowLimited && second.expiration![1].flowLimited).toBe(true);
    expect(first.regionalFlowsLps[1]).toBe(second.regionalFlowsLps[1]);
    const mixed = new ParallelMechanics(regions, [0.01, 0.6], 5).output('expiration', 3);
    expect(mixed.regionalFlowsLps[0]).toBeGreaterThan(0);
    expect(mixed.regionalFlowsLps[1]).toBeLessThan(0);
    expect(mixed.pressureCmH2O).toBeCloseTo(3 - 5 * sum(mixed.regionalFlowsLps), 12);
  });

  it('keeps the circuit boundary in a stiff implicit expiration step', () => {
    const fast = { ...normal, id: 'fast', complianceLPerCmH2O: 0.00001 };
    const start = [0.00009, 0.35];
    const lung = new ParallelMechanics([fast, normal], start, 5);
    const dt = 0.01;
    const change = lung.step('expiration', dt, 3);
    const boundary = lung.output('expiration', 3);
    for (let i = 0; i < change.length; i++) expect(change[i] / dt).toBeCloseTo(boundary.regionalFlowsLps[i], 10);
    expect(boundary.pressureCmH2O).toBeCloseTo(3 - 5 * boundary.flowLps, 12);
    expect(lung.volumesL[0]).toBeGreaterThan(volumeAtPressure(3, fast));
  });

  it('transports accepted gas during open expiration and isolates the boundary during both holds', () => {
    const regions = severeAsthmaScenario.compartments!;
    const initial = [0.28, 0.61];
    const lung = new ParallelMechanics(regions, initial, 5);
    const gas = new ParallelGas(regions, severeAsthmaScenario.gasExchange!, 24, initial);
    const tracer = () => {
      const state = gas.inventory();
      return state.systemic + sum(state.regional) + state.deadSpace + state.eliminated - state.produced;
    };
    const initialTracer = tracer();
    const transport = (phase: 'expiration' | 'inspiratory-hold' | 'expiratory-hold', duration: number) =>
      lung.step(phase, duration, 3, 0, (dt, volumes, changes) => gas.step(phase, dt, volumes, changes));
    for (const phase of ['inspiratory-hold', 'expiratory-hold'] as const) {
      const before = gas.inventory();
      expect(lung.output(phase, 3)).toEqual(lung.output(phase, 20));
      expect(lung.output(phase, 3).flowLps).toBe(0);
      transport(phase, 1);
      expect(sum(lung.volumesL)).toBeCloseTo(sum(initial), 11);
      expect(gas.inventory().eliminated).toBe(before.eliminated);
      expect(gas.inventory().deadSpace).toBe(before.deadSpace);
    }
    gas.beginExpiration();
    const change = transport('expiration', 4);
    expect(sum(lung.volumesL) - sum(initial)).toBeCloseTo(sum(change), 12);
    expect(gas.inventory().eliminated).toBeGreaterThan(0);
    expect(tracer()).toBeCloseTo(initialTracer, 9);
  });

  it('propagates the circuit into periodic prediction and leaves the live lung untouched', () => {
    const { initialSettings: settings, compartments } = severeAsthmaScenario;
    const lung = new ParallelMechanics(compartments!, [0.045, 0.075], 2);
    const forecast = predictRegionalMechanics(compartments!, lung.volumesL, settings, { circuitResistanceCmH2OPerLps: 2 });
    expect(forecast.converged).toBe(true);
    expect(lung.volumesL).toEqual([0.045, 0.075]);
    const check = new ParallelMechanics(compartments!, forecast.endExpiratoryVolumesL, forecast.circuitResistanceCmH2OPerLps);
    runRegionalBreath(check, settings, 0.01);
    expect(check.volumesL[0]).toBeCloseTo(forecast.endExpiratoryVolumesL[0], 8);
    expect(check.volumesL[1]).toBeCloseTo(forecast.endExpiratoryVolumesL[1], 8);
  });
});
