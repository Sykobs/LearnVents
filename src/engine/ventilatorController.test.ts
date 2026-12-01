import { describe, expect, it } from 'vitest';
import type { VentilatorSettings } from '../domain';
import { ParallelMechanics, runRegionalBreath } from './parallelMechanics';
import { loopComparisonPatients, normalLoopCompartment as normal } from './testFixtures';
import { actuatorResponse, defaultVentilatorEquipment, ettPressureDrop, peepValveFlow, targetPressure } from './ventilatorController';
import { calculateBreathTiming, validateVentilatorSettings } from './volumeControl';

const vcv: VentilatorSettings = {
  tidalVolumeL: 0.42, respiratoryRateBpm: 12, peepCmH2O: 5, fio2Percent: 40, inspiratoryFlowLps: 0.8,
  inspiratoryPauseSeconds: 0, highPressureAlarmCmH2O: 35, inspiratoryPressureCutoffCmH2O: 45,
};
const pcv: VentilatorSettings = { ...vcv, ventilation: {
  mode: 'PCV', pressureAbovePeepCmH2O: 10, inspiratoryTimeSeconds: 1, pressureRiseTimeSeconds: 0,
} };
const tube = { linearCmH2OPerLps: 2, quadraticCmH2OPerLpsSquared: 4 };
const initial = (pressure: number) => ({ circuitPressureCmH2O: pressure, tissuePressureCmH2O: [0] });

describe('ventilator controller analytics', () => {
  it('matches ideal pressure-controlled flow and delivery in a linear patient', () => {
    const lung = new ParallelMechanics([normal], [0.25], 0, {
      equipment: { ...defaultVentilatorEquipment, idealPressureRegulation: true,
        sourceResponseSeconds: 0, valveResponseSeconds: 0, makeupResponseSeconds: 0 },
      initialState: initial(5),
    });
    for (let i = 0; i < 200; i++) lung.stepControlled('inspiration', 0.005, pcv, i * 0.005, () => 0);
    expect(lung.volumesL[0] - 0.25).toBeCloseTo(0.432332, 5);
    expect(lung.output('inspiration', 5, 0, targetPressure(pcv, 1)).flowLps * 60).toBeCloseTo(8.120, 3);
  });

  it('validates pressure targets and distinguishes pressure rise from delivery timing', () => {
    const ramp: VentilatorSettings = { ...pcv, ventilation: { mode: 'PCV', pressureAbovePeepCmH2O: 10,
      inspiratoryTimeSeconds: 1, pressureRiseTimeSeconds: 0.3 } };
    expect(targetPressure(ramp, 0.15)).toBe(10);
    expect(targetPressure(pcv, 0)).toBe(15);
    expect(calculateBreathTiming(ramp).expiratoryTimeSeconds).toBe(4);
    expect(validateVentilatorSettings({ ...ramp, highPressureAlarmCmH2O: 12, inspiratoryPressureCutoffCmH2O: 15 })).toMatch(/target/);
  });

  it('reverses the signed ETT gradient and uses tracheal pressure in the branch', () => {
    expect([0.5, -0.5, 0].map((flow) => ettPressureDrop(flow, tube))).toEqual([2, -2, 0]);
    for (const [paw, volume, expected] of [[12, 0.25, 0.5], [3, 0.5, -0.5], [5, 0.25, 0]]) {
      const lung = new ParallelMechanics([normal], [volume], 3, { circuitComplianceLPerCmH2O: 0.002,
        initialState: initial(paw), tube });
      const out = lung.output('inspiration', 5);
      expect(out.flowLps).toBeCloseTo(expected, 12);
      expect(out.pressureCmH2O - out.trachealPressureCmH2O!).toBeCloseTo(ettPressureDrop(expected, tube), 12);
      const [change] = lung.step('inspiratory-hold', 0.002, 5);
      expect(Math.sign(change)).toBe(Math.sign(expected));
    }
  });

  it('matches the valve step response and uses only an outward pressure gradient', () => {
    expect(actuatorResponse(0, 1, 0.02, 0.02).end).toBeCloseTo(0.632121, 6);
    expect(actuatorResponse(0, 1, 0.02, 0.06).end).toBeCloseTo(0.950213, 6);
    expect(actuatorResponse(0, 1, 0, 0.02)).toEqual({ end: 1, mean: 1 });
    expect(peepValveFlow(0.5, 9, 3, 3)).toBe(1);
    expect(peepValveFlow(0.5, 1, 3, 3)).toBe(0);
  });

  it('actually supplies bounded fresh makeup during low expiratory pressure', () => {
    const lung = new ParallelMechanics([normal], [0.10], 3, { equipment: defaultVentilatorEquipment,
      circuitComplianceLPerCmH2O: 0.002, initialState: initial(2) });
    let supplied = 0;
    lung.stepControlled('expiration', 0.04, vcv, 0, () => 0, (_, _before, _change, transfer) => {
      supplied += transfer?.makeupL ?? 0;
      expect(transfer?.valveL).toBeGreaterThanOrEqual(0);
      expect(transfer?.sourceL).toBe(0);
    });
    expect(supplied).toBeGreaterThan(0);
    expect(supplied).toBeLessThanOrEqual(0.04 * defaultVentilatorEquipment.maximumMakeupFlowLps);
  });

  it('limits compensation and PCV commands to the same finite source capacity', () => {
    const equipment = { ...defaultVentilatorEquipment, maximumSourceFlowLps: 0.25 };
    for (const settings of [vcv, pcv]) {
      const lung = new ParallelMechanics([normal], [0.25], 3, { equipment, compensationMaxFlowLps: 2,
        circuitComplianceLPerCmH2O: 0.002, initialState: initial(5) });
      let source = 0;
      lung.stepControlled('inspiration', 0.12, settings, 0, (offset) => vcv.inspiratoryFlowLps * offset,
        (dt, _before, _change, transfer) => {
          source += transfer?.sourceL ?? 0;
          expect(transfer?.sourceL).toBeLessThanOrEqual(dt * equipment.maximumSourceFlowLps + 1e-14);
        });
      expect(source).toBeGreaterThan(0.02);
      expect(lung.dynamics?.actuators.source).toBeLessThanOrEqual(0.25);
    }
  });

  it('tracks pressure while allowing resistance and compliance to change PCV delivery', () => {
    const ventilate = (region: typeof normal) => {
      const lung = new ParallelMechanics([region], [5 * region.complianceLPerCmH2O], 3, {
        equipment: defaultVentilatorEquipment, circuitComplianceLPerCmH2O: 0.002, initialState: initial(5),
      });
      lung.stepControlled('inspiration', 1, pcv, 0, () => 0);
      return { delivered: lung.volumesL[0] - 5 * region.complianceLPerCmH2O,
        pressure: lung.output('inspiration', 5, 0, targetPressure(pcv, 1)).pressureCmH2O };
    };
    const reference = ventilate(normal);
    const obstructed = ventilate({ ...normal, inspiratoryResistanceCmH2OPerLps: 20 });
    const stiff = ventilate({ ...normal, complianceLPerCmH2O: 0.025 });
    expect(reference.pressure).toBeCloseTo(15, 0);
    expect(obstructed.delivered).toBeLessThan(reference.delivered);
    expect(stiff.delivered).toBeLessThan(reference.delivered);
  });
});

describe('controlled ventilation reference lungs', () => {
  it.each(loopComparisonPatients)('ventilates the $name patient in VCV and PCV with finite pressure and transport', ({ compartments }) => {
    for (const settings of [vcv, pcv]) {
      const lung = new ParallelMechanics(compartments, compartments.map((region) => 5 * region.complianceLPerCmH2O), 3,
        { equipment: defaultVentilatorEquipment, circuitComplianceLPerCmH2O: 0.002 });
      const breath = runRegionalBreath(lung, settings, 0.02, (_phase, _dt, _before, changes, circuit) => {
        const transfer = circuit!;
        expect(transfer.storedAfterL - transfer.storedBeforeL).toBeCloseTo(
          transfer.sourceL + (transfer.makeupL ?? 0) - transfer.valveL - changes.reduce((a, b) => a + b, 0), 10);
      });
      expect(breath.patientTidalVolumeL).toBeGreaterThan(0);
      expect(breath.pipCmH2O).toBeGreaterThan(5);
    }
  });
});
