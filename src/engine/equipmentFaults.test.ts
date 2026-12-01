import { describe, expect, it } from 'vitest';
import type { SimulationState, VentilatorSettings } from '../domain';
import { sprint8SevereAsthmaScenario as severeAsthmaScenario } from '../scenarios/archive/sprint8SevereAsthma';
import { atmosphereLeak, EquipmentFaultTimeline, equipmentFaultPresets, normalEquipment, obstructionMultiplier,
  syntheticTube, type EquipmentFaultState } from './equipmentFaults';
import { ParallelMechanics, runRegionalBreath } from './parallelMechanics';
import { ParallelGas, predictRegionalGas } from './parallelGas';
import { predictRegionalMechanics } from './parallelMechanics';
import { SimulationEngine } from './simulationEngine';
import { normalLoopCompartment } from './testFixtures';
import { defaultVentilatorEquipment, EquipmentAlarmMonitor } from './ventilatorController';

const settings = severeAsthmaScenario.initialSettings;
const pcv: VentilatorSettings = { ...settings, ventilation: { mode: 'PCV', pressureAbovePeepCmH2O: 20,
  inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0.15 } };
const model = (fault: Partial<EquipmentFaultState>) => new ParallelMechanics([normalLoopCompartment], [0.15], 3, {
  equipment: defaultVentilatorEquipment, circuitComplianceLPerCmH2O: 0.002, tube: syntheticTube,
  fault: { ...normalEquipment, ...fault },
  initialState: { circuitPressureCmH2O: 3, tissuePressureCmH2O: [0] },
});
const tracer = (inventory: NonNullable<SimulationState['regionalGasInventory']>) =>
  inventory.systemic + inventory.regional.reduce((a, b) => a + b, 0) +
  inventory.deadSpace + inventory.circuit + inventory.eliminated - inventory.produced;

describe('equipment fault mechanics and tracer', () => {
  it.each([[25, 0.1], [4, 0.04], [0, 0], [-25, -0.1]])('computes the signed atmosphere flow at %s cmH₂O', (pressure, flow) => {
    expect(atmosphereLeak(pressure, 0.02)).toBeCloseTo(flow, 12);
  });

  it('applies scheduled ramps and suctions without correcting an independent kink', () => {
    const timeline = new EquipmentFaultTimeline({ initial: { kink: 0.5 },
      events: [{ atSeconds: 2, rampSeconds: 2, changes: { secretions: 0.6 } }] });
    timeline.advance(3);
    expect(timeline.current().secretions).toBeCloseTo(0.3);
    timeline.intervene('suction');
    timeline.advance(5);
    expect(timeline.current().secretions).toBeCloseTo(0.15);
    expect(timeline.current().kink).toBe(0.5);
    timeline.advance(7);
    expect(obstructionMultiplier(timeline.current())).toBe(4);
  });

  const presets = Object.entries({ normal: {}, ...equipmentFaultPresets,
    combined: { secretions: 0.35, kink: 0.3, circuitLeakCoefficient: 0.02, cuffLeakCoefficient: 0.025 },
    closed: { kink: 1 }, closedAndLeaking: { kink: 1, cuffLeakCoefficient: 0.025 },
  });
  it.each(presets)('conserves mechanics and CO₂ under %s in VCV and PCV', (_label, fault) => {
    for (const ventilation of [settings, pcv]) {
      const lung = model(fault);
      const gas = new ParallelGas(lung.regions, severeAsthmaScenario.gasExchange!, 24, lung.volumesL,
        undefined, undefined, lung.dynamics!.storage);
      const initial = tracer(gas.inventory());
      const holdTransfers = (dt: number, before: number[], change: number[], circuit?: Parameters<ParallelGas['step']>[4]) => {
        gas.step('inspiratory-hold', dt, before, change, circuit);
        expect(circuit?.sourceL).toBe(0);
        expect(circuit?.valveL).toBe(0);
      };
      let expiration = false;
      runRegionalBreath(lung, ventilation, 0.01, (phase, dt, before, change, circuit) => {
        if (phase === 'expiration' && !expiration) { gas.beginExpiration(); expiration = true; }
        const path = circuit?.faultPaths;
        const regional = change.reduce((a, b) => a + b, 0);
        if (path) expect(path.ettL).toBeCloseTo(regional + path.cuffL, 9);
        expect(circuit!.storedAfterL - circuit!.storedBeforeL).toBeCloseTo(circuit!.sourceL +
          (circuit!.makeupL ?? 0) - circuit!.valveL - (path?.connected === false ? 0 : path?.ettL ?? regional) -
          (path?.circuitLeakL ?? 0) - (path?.outletL ?? 0), 9);
        gas.step(phase, dt, before, change, circuit);
      });
      lung.stepControlled('inspiratory-hold', 0.15, ventilation, 0, () => 0, holdTransfers);
      const final = gas.inventory();
      expect(tracer(final)).toBeCloseTo(initial, 8);
      expect(Object.values(final.emittedByPath).reduce((a, b) => a + b)).toBeCloseTo(final.eliminated, 10);
    }
  });

  it('lets a disconnected lung empty through the patient outlet and preserves state at reconnection', () => {
    const healthy = model({});
    const detached = model({ connected: false });
    const breath = runRegionalBreath(detached, settings, 0.01);
    expect(breath.sourceTidalVolumeL).toBeGreaterThan(0.35);
    expect(breath.patientTidalVolumeL).toBeLessThan(0);
    expect(detached.volumesL[0]).toBeLessThan(healthy.volumesL[0]);
    const prior = detached.dynamics!.state();
    const volume = detached.volumesL[0];
    detached.dynamics!.fault = { ...normalEquipment };
    expect(detached.dynamics!.state()).toEqual(prior);
    expect(detached.volumesL[0]).toBe(volume);
  });

  it('raises VCV pressure and reduces PCV delivery with secretion obstruction', () => {
    const reference = runRegionalBreath(model({}), settings, 0.01);
    const obstructed = runRegionalBreath(model({ secretions: 0.68 }), settings, 0.01);
    expect(obstructed.pipCmH2O).toBeGreaterThan(reference.pipCmH2O);
    const basePcv = runRegionalBreath(model({}), pcv, 0.01);
    const limited = runRegionalBreath(model({ kink: 0.75 }), pcv, 0.01);
    expect(limited.patientTidalVolumeL).toBeLessThan(basePcv.patientTidalVolumeL);
  });

  it.each([settings, pcv])('terminates a breath starting above cutoff and preserves its whole cycle', (ventilation) => {
    const lung = model({ kink: 0.3 });
    lung.dynamics!.pressure = 27;
    let inspiration = 0;
    let expiration = 0;
    const breath = runRegionalBreath(lung, { ...ventilation, inspiratoryPressureCutoffCmH2O: 25 }, 0.01,
      (phase, seconds) => {
        if (phase === 'inspiration') inspiration += seconds;
        if (phase === 'expiration') expiration += seconds;
      });
    expect(breath.pressureLimited).toBe(true);
    expect(breath.sourceTidalVolumeL).toBe(0);
    expect(inspiration).toBe(0);
    expect(expiration).toBeCloseTo(60 / settings.respiratoryRateBpm, 9);
  });

  it.each([
    { ...settings, inspiratoryPressureCutoffCmH2O: 60 },
    { ...pcv, ventilation: { mode: 'PCV' as const, pressureAbovePeepCmH2O: 20,
      inspiratoryTimeSeconds: 0.85, pressureRiseTimeSeconds: 0 }, inspiratoryPressureCutoffCmH2O: 23.1 },
  ])('cuts an obstructed inspiration at the crossing in either mode', (ventilation) => {
    const lung = model({ kink: 1 });
    const breath = runRegionalBreath(lung, ventilation, 0.01);
    expect(breath.pressureLimited).toBe(true);
    expect(breath.pipCmH2O).toBeCloseTo(ventilation.inspiratoryPressureCutoffCmH2O, 5);
    expect(breath.inspiratorySeconds).toBeGreaterThan(0);
    expect(breath.inspiratorySeconds).toBeLessThan(0.5);
    expect(breath.patientTidalVolumeL).toBeCloseTo(0, 10);
  });

  it('applies a disconnect on the scheduled time without resetting the lung', () => {
    const faultTime = 1.235;
    const engine = new SimulationEngine({ ...severeAsthmaScenario,
      equipmentFaults: { events: [{ atSeconds: faultTime, changes: { connected: false } }] } }, true);
    engine.start();
    engine.advance(1.23);
    const before = engine.getSnapshot(false);
    expect(before.circuit?.patientConnected).toBe(true);
    engine.advance(0.01);
    const after = engine.getSnapshot(false);
    expect(after.circuit?.patientConnected).toBe(false);
    expect(Math.abs(after.lungVolumeL - before.lungVolumeL)).toBeLessThan(0.005);
    expect(tracer(after.regionalGasInventory!)).toBeCloseTo(tracer(before.regionalGasInventory!), 8);
  });

  it('distinguishes distal alveolar gas from the proximal capnography sample across a cuff leak', () => {
    const lung = model({ cuffLeakCoefficient: 0.025 });
    const gas = new ParallelGas(lung.regions, severeAsthmaScenario.gasExchange!, 24, lung.volumesL,
      undefined, undefined, lung.dynamics!.storage);
    let alveolar = 0;
    let observed = 0;
    let expiration = false;
    runRegionalBreath(lung, settings, 0.01, (phase, dt, before, change, circuit) => {
      if (phase === 'expiration' && !expiration) { gas.beginExpiration(); expiration = true; }
      const sample = gas.step(phase, dt, before, change, circuit);
      alveolar += sample.expiredAlveolarVolumeL;
      observed += sample.sensorExpiredAlveolarVolumeL ?? 0;
    });
    expect(alveolar).toBeGreaterThan(0);
    expect(observed).toBeGreaterThan(0);
    expect(observed).toBeLessThan(alveolar);
    expect(gas.inventory().emittedByPath.cuff).toBeGreaterThan(0);
  });

  it('lets atmosphere replenish a subatmospheric circuit without altering tracer mass', () => {
    const lung = new ParallelMechanics([normalLoopCompartment], [0.15], 3, {
      equipment: defaultVentilatorEquipment, circuitComplianceLPerCmH2O: 0.002, tube: syntheticTube,
      fault: { ...normalEquipment, circuitLeakCoefficient: 0.02, kink: 1 },
      initialState: { circuitPressureCmH2O: -4, tissuePressureCmH2O: [0] },
    });
    const gas = new ParallelGas(lung.regions, severeAsthmaScenario.gasExchange!, 24, lung.volumesL,
      undefined, undefined, lung.dynamics!.storage);
    const initial = tracer(gas.inventory());
    lung.stepControlled('inspiratory-hold', 0.03, settings, 0, () => 0, (dt, before, change, transfer) => {
      expect(transfer!.faultPaths!.circuitLeakL).toBeLessThan(0);
      gas.step('inspiratory-hold', dt, before, change, transfer);
    });
    expect(lung.dynamics!.pressure).toBeGreaterThan(-4);
    expect(tracer(gas.inventory())).toBeCloseTo(initial, 8);
  });

  it('forecasts a frozen leak through the same mechanics and tracer without mutating the live model', () => {
    const lung = model({ cuffLeakCoefficient: 0.01 });
    const state = lung.dynamics!.state();
    const gas = new ParallelGas(lung.regions, severeAsthmaScenario.gasExchange!, 24, lung.volumesL,
      undefined, undefined, lung.dynamics!.storage);
    const mass = gas.inventory();
    const forecast = predictRegionalMechanics(lung.regions, lung.volumesL, pcv, {
      equipment: defaultVentilatorEquipment, tube: syntheticTube, fault: lung.dynamics!.fault,
      circuitComplianceLPerCmH2O: 0.002, circuitResistanceCmH2OPerLps: 3, initialState: state,
    });
    expect(forecast.converged).toBe(true);
    const result = predictRegionalGas(gas, lung.volumesL, pcv, forecast, { maximumSeconds: 60 });
    expect(result.unavailableReason).not.toBe('numerical-failure');
    expect(lung.dynamics!.state()).toEqual(state);
    expect(gas.inventory()).toEqual(mass);
  });

  it('keeps EtCO₂ unavailable during disconnection, records possible disconnection, and can reconnect without resetting physiology', () => {
    const engine = new SimulationEngine({ ...severeAsthmaScenario, equipmentFaults: { initial: { connected: false } } }, true);
    engine.start();
    engine.advance(5);
    const detached = engine.getSnapshot(false);
    expect(detached.circuit?.patientConnected).toBe(false);
    expect(detached.measurements.endTidalCo2MmHg).toBeNull();
    expect(detached.waveforms.capnographyMmHg.at(-1)?.value).toBeNull();
    expect(detached.activeEquipmentAlarms).toContain('possible-disconnection');
    expect(engine.assessEquipment('circuit')).toEqual({
      finding: 'The circuit is separated at the patient connector.',
      interventions: ['reconnect'],
    });
    engine.interveneOnEquipment('reconnect');
    const reconnected = engine.getSnapshot(false);
    expect(reconnected.circuit?.patientConnected).toBe(true);
    expect(reconnected.lungVolumeL).toBe(detached.lungVolumeL);
    expect(reconnected.regionalGasInventory).toEqual(detached.regionalGasInventory);
    engine.advance(8);
    const ventilated = engine.getSnapshot(false);
    expect(ventilated.circuit?.patientTidalVolumeL).toBeGreaterThan(0.2);
    expect(ventilated.measurements.endTidalCo2MmHg?.value).toBeGreaterThan(0);
    expect(tracer(ventilated.regionalGasInventory!)).toBeCloseTo(tracer(detached.regionalGasInventory!), 8);
    engine.reset();
    expect(engine.getSnapshot(false).circuit?.patientConnected).toBe(false);
  });

  it('reports an attempted hold as incomplete with an open cuff leak', () => {
    const engine = new SimulationEngine({ ...severeAsthmaScenario, equipmentFaults: { initial: { cuffLeakCoefficient: 0.02 } } }, true);
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(3);
    expect(engine.getSnapshot(false).holdActive).toBe('inspiratory');
    engine.requestInspiratoryHold();
    const result = engine.getSnapshot(false);
    expect(result.measurements.plateauPressureCmH2O?.incompleteEquilibration).toBe(true);
    expect(result.maneuverEvents).toHaveLength(1);
  });

  it('reports severe obstruction as urgent when pressure builds with little gas exchange at the connector', () => {
    const engine = new SimulationEngine({
      ...severeAsthmaScenario,
      endotrachealTube: syntheticTube,
      equipmentFaults: { initial: { ...equipmentFaultPresets.kink, ...equipmentFaultPresets.secretions } },
    }, true);
    engine.start();
    engine.advance(12);
    expect(engine.getSnapshot(false).equipmentAlarmDetails).toContainEqual(expect.objectContaining({
      kind: 'possible-ett-obstruction', priority: 'urgent',
    }));
  });

  it('applies hysteresis, delay and acknowledgement to measured alarms', () => {
    const alarms = new EquipmentAlarmMonitor({ 'high-peep': { activationThreshold: 8, clearingThreshold: 6, delaySeconds: 2, priority: 'urgent' } });
    const observe = (actual: number, time: number) => alarms.measure('high-peep', 'above', actual, 5, 1, 0, time, 1);
    observe(9, 1);
    expect(alarms.active.size).toBe(0);
    observe(9, 2);
    alarms.acknowledge('high-peep');
    observe(7, 3);
    expect(alarms.details(3)).toEqual([{ kind: 'high-peep', priority: 'urgent', activeSeconds: 1, acknowledged: true }]);
    observe(5, 4);
    expect(alarms.active.size).toBe(0);
  });

  it('records even an alarm that clears before the next display snapshot', () => {
    const alarms = new EquipmentAlarmMonitor();
    alarms.observe('high-pressure', true, 40, 35, 0.01, 0, 1, 1);
    alarms.observe('high-pressure', false, 34, 35, 0.01, 0, 1.01, 1);
    expect(alarms.details(1.02)).toEqual([]);
    expect(alarms.clearedDetails()).toEqual([{ kind: 'high-pressure', priority: 'warning', timeSeconds: 1.01 }]);
    alarms.observe('high-pressure', true, 40, 35, 0.01, 0, 2, 1);
    alarms.resetHighPressureAlarm(2.5);
    expect(alarms.clearedDetails()).toEqual([{ kind: 'high-pressure', priority: 'warning', timeSeconds: 2.5 }]);
  });
});
