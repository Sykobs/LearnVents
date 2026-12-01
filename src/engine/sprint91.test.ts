import { describe, expect, it, vi } from 'vitest';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';
import { CoupledDynamics, type RootAudit } from './coupledDynamics';
import { atmosphereLeak, leakSlope, normalEquipment, syntheticTube } from './equipmentFaults';
import { GasExchangeModel } from './gasExchange';
import { ParallelGas, periodicTracerErrorBound, predictRegionalGas } from './parallelGas';
import { forecastRelaxedHold, ParallelMechanics, predictRegionalMechanics, sum } from './parallelMechanics';
import { RegionalLungModel } from './regionalLungModel';
import { SimulationEngine } from './simulationEngine';
import { defaultVentilatorEquipment } from './ventilatorController';
import { calculateBreathTiming } from './volumeControl';

const fixture = thoracicFixtures.linear;
const region = fixture.compartments![0];
const thorax = fixture.thoracicMechanics!;
const closedRegion = { ...region, airwayClosure: { enabled: true, initiallyClosed: true,
  openingPressureCmH2O: 15, closingPressureCmH2O: 2, openingExposureSeconds: 0.01, closingExposureSeconds: 0.01 } };
const circuit = { thoracicMechanics: thorax, circuitComplianceLPerCmH2O: 0.002, equipment: defaultVentilatorEquipment };

describe('Sprint 9.1 solver audit', () => {
  it.each([[0.002, 0.5], [0.025, 1]])('matches residual slopes at a smooth stage (step %s s, weight %s)', (dt, theta) => {
    const checked = new Set<Parameters<RootAudit>[0]>();
    let checking = false;
    let storageSlope = 0;
    const auditRoot: RootAudit = (kind, x, residual) => {
      if (checking) return;
      checking = true;
      try {
        const dx = 1e-6;
        const [f, jacobian] = residual(x);
        const forward = (residual(x + dx)[0] - f) / dx;
        const backward = (f - residual(x - dx)[0]) / dx;
        const scale = Math.max(1, Math.abs(jacobian));
        expect(Math.abs(forward - backward) / scale).toBeLessThan(1e-4);
        expect(Math.abs((forward + backward) / 2 - jacobian) / scale).toBeLessThan(1e-6);
        if (kind === 'circuit') storageSlope = jacobian;
        if (Number.isFinite(jacobian)) checked.add(kind);
      } finally { checking = false; }
    };
    const assumedTube = { ...syntheticTube, linearCmH2OPerLps: 3 };
    const nonlinear = { ...region, id: 'slow', expiratoryResistanceCmH2OPerLps: 24,
      nonlinearCompliance: { enabled: true, stiffeningThresholdL: 0.10, stiffeningScaleL: 0.2 },
      nonlinearExpiration: { quadraticResistanceCmH2OPerLpsSquared: 3, referenceGasVolumeL: 2.4,
        resistanceVolumeExponent: 1.4, flowLimitationEnabled: false, referenceMaxFlowLps: 0.5, flowLimitVolumeExponent: 1 },
      viscoelasticity: { enabled: true, stiffnessCmH2OPerL: 6, relaxationTimeSeconds: 1.8 },
    };
    const lung = new CoupledDynamics([region, nonlinear], 3, {
      ...circuit, tube: assumedTube, auditRoot, fault: { ...normalEquipment, cuffLeakCoefficient: 0.003 },
      initialState: { circuitPressureCmH2O: 5, tissuePressureCmH2O: [0, 0] },
    });
    lung.solve('expiration', dt, 3, 0, [0.24, 0.13]);
    expect(checked).toEqual(new Set(['branch', 'pleural', 'coupled', 'ett', 'circuit']));
    const noFlow = new CoupledDynamics([closedRegion], 3, {
      thoracicMechanics: thorax, circuitComplianceLPerCmH2O: 0.002, auditRoot,
      initialState: { circuitPressureCmH2O: 5, tissuePressureCmH2O: [0] },
    });
    // At cuff-sealed, zero-flow hold the only Jacobian term is circuit storage.
    expect(noFlow.solve('expiratory-hold', dt, 3, 0, [0.2])).not.toBeNull();
    expect(storageSlope).toBeCloseTo(0.002 / 0.5, 12);
    if (theta === 1) {
      // Passive expiration has Qvalve=(Paw−PEEP)/R and selects backward Euler here.
      expect(noFlow.solve('expiration', dt, 3, 0, [0.2])).not.toBeNull();
      expect(storageSlope).toBeCloseTo(0.002 / theta + dt / 3, 12);
    }
  });

  it.each([-1, -0.005, 0, 0.005, 1])('matches the signed leak derivative at %s cmH₂O', (p) => {
    const dx = 1e-7, k = 0.17;
    expect((atmosphereLeak(p + dx, k) - atmosphereLeak(p - dx, k)) / (2 * dx)).toBeCloseTo(leakSlope(p, k), 7);
  });

  it('excludes frozen gas from the equilibrium Jacobian and flags a clipped inverse', () => {
    const lung = new ParallelMechanics([closedRegion, { ...region, id: 'open' }], [0.35, 0.1], 3, circuit);
    const at = (p: number) => lung.communicatingEquilibriumAtPressure(p);
    const center = at(12);
    const dx = 1e-5;
    expect(center.status).toBe('valid');
    expect(center.volumes[0]).toBe(0.35);
    expect(center.compliance).toBeCloseTo(0.04, 12);
    expect((sum(at(12 + dx).volumes) - sum(at(12 - dx).volumes)) / (2 * dx)).toBeCloseTo(center.compliance, 8);
    expect((sum(at(12 + dx).volumes) + 0.002 * (12 + dx) - sum(at(12 - dx).volumes) - 0.002 * (12 - dx)) / (2 * dx))
      .toBeCloseTo(center.compliance + 0.002, 8);
    expect(at(-1000).status).toBe('domain-constrained');

    const belowRange = new ParallelMechanics([region, { ...region, id: 'higher-recoil', referenceLungRecoilCmH2O: 25 }],
      [-2.3999, -2.3999], 0, { thoracicMechanics: thorax });
    expect(belowRange.pressureEquilibrium()).toEqual({ status: 'domain-constrained', pressureCmH2O: null });
  });

  it.each([
    ['completely sealed', { kink: 1 }, null, 'circuit-only'],
    ['obstruction with cuff leak', { kink: 1, cuffLeakCoefficient: 0.03 }, 0, 'circuit-only'],
    ['disconnected', { connected: false }, 0, 'unavailable'],
  ] as const)('handles an all-closed %s without using retained tracheal pressure', (_name, fault, expected, status) => {
    const lung = new ParallelMechanics([closedRegion], [0.2], 3, {
      ...circuit, tube: syntheticTube, fault: { ...normalEquipment, ...fault },
      initialState: { circuitPressureCmH2O: 5, tissuePressureCmH2O: [0], trachealPressureCmH2O: 40 },
    });
    lung.stepControlled('expiratory-hold', 0.1, fixture.initialSettings, 0, () => 0);
    const end = lung.output('expiratory-hold', fixture.initialSettings.peepCmH2O);
    if (expected === null) expect(end.trachealPressureCmH2O).toBeNull();
    else expect(end.trachealPressureCmH2O).toBeCloseTo(expected, 8);
    expect(lung.pressureEquilibrium(true).status).toBe(status);
    expect(lung.dynamics!.aeration[0].closed).toBe(true);
    expect(lung.volumesL[0]).toBe(0.2);
  });

  it('does not forecast a patient hold pressure from an isolated circuit at rest', () => {
    const lung = new ParallelMechanics([closedRegion], [0.2], 3, {
      ...circuit, initialState: { circuitPressureCmH2O: 3, tissuePressureCmH2O: [0] },
    });
    expect(forecastRelaxedHold(lung, fixture.initialSettings, 1)).toMatchObject({ converged: false, pressureCmH2O: null });
  });

  it('still counts elevated isolated alveolar pressure in regional trapping safety', () => {
    const model = new RegionalLungModel({ ...fixture, compartments: [closedRegion], initialRegionalDistendingVolumesL: [0.55] });
    expect(model.mechanics.pressureEquilibrium().status).toBe('unavailable');
    const excess = model.mechanics.alveolarPressures()[0] - fixture.initialSettings.peepCmH2O;
    expect(excess).toBeGreaterThan(0);
    expect(model.regionalWorsening()).toBeCloseTo(excess, 12);
  });

  it.each([
    ['opening', 0.1, 10.001, 10],
    ['closing', 0.6, 2.999, 3],
  ] as const)('refines a %s update that crosses back into the recruitment band', (direction, startingFraction, initialPressure, threshold) => {
    const recruitable = { ...region, recruitment: {
      enabled: true, initialFraction: startingFraction, minimumFraction: 0.1,
      openingPressureCmH2O: 10, closingPressureCmH2O: 3, openingTimeSeconds: 1, closingTimeSeconds: 1,
      closedReferenceGasVolumeL: 2.28, openReferenceGasVolumeL: 2.4,
    } };
    const volume = startingFraction * 0.05 * (initialPressure - 5) - (1 - startingFraction) * 0.12;
    const make = () => new ParallelMechanics([recruitable], [volume], 0, { thoracicMechanics: thorax });
    const coarse = make(), fine = make();
    coarse.step('inspiratory-hold', 0.2, 3);
    for (let i = 0; i < 100; i++) fine.step('inspiratory-hold', 0.002, 3);
    if (direction === 'opening') expect(coarse.dynamics!.aeration[0].fraction).toBeGreaterThan(startingFraction);
    else expect(coarse.dynamics!.aeration[0].fraction).toBeLessThan(startingFraction);
    expect(coarse.dynamics!.aeration[0].fraction).toBeCloseTo(fine.dynamics!.aeration[0].fraction, 8);
    expect(coarse.volumesL[0]).toBe(volume);
    expect(coarse.dynamics!.recoil(volume, 0)).toBeCloseTo(threshold, 4);
    expect(Number.isFinite(coarse.dynamics!.recoil(-region.baselineGasVolumeL + 1e-8, 0))).toBe(true);
    expect(Number.isFinite(coarse.dynamics!.recoil(20, 0))).toBe(true);
  });

  it('does not certify a slowly drifting recruiting lung from small end-of-cycle changes', () => {
    const slowlyRecruiting = { ...region, recruitment: {
      enabled: true, initialFraction: 0.4, minimumFraction: 0.1,
      openingPressureCmH2O: 6, closingPressureCmH2O: 1, openingTimeSeconds: 1e10, closingTimeSeconds: 1e10,
      closedReferenceGasVolumeL: 2.28, openReferenceGasVolumeL: 2.4,
    } };
    const prediction = predictRegionalMechanics([slowlyRecruiting], [0.12], fixture.initialSettings, {
      thoracicMechanics: thorax, maximumSeconds: 30,
    });
    expect(prediction.dynamicState!.aeration![0].fraction - 0.4).toBeGreaterThan(0);
    expect(prediction.dynamicState!.aeration![0].fraction - 0.4).toBeLessThan(1e-8);
    expect(prediction.converged).toBe(false);
    expect(prediction.numericalFailure).toBeUndefined();
  });
});

describe('Sprint 9.1 physiological measurements and protection', () => {
  it('separates a capnogram point, a qualified sample and advective clearance while timing negligible ventilation', () => {
    const model = new GasExchangeModel(fixture.gasExchange!, () => null);
    model.startBreath(0, 5);
    const small = { systemicCo2MmHg: 55, sensorCo2MmHg: 0, lastValidSensorCo2MmHg: 43,
      expiredAlveolarVolumeL: 0.0001, sensorExpiredAlveolarVolumeL: 0.0001,
      emittedCo2MmHgL: 0.01, reinspiredCo2MmHgL: 0.015, netPulmonaryAdvectiveClearanceMmHgL: -0.005 };
    model.advance(1, 1, undefined, true, small);
    expect(model.capnographyMmHg).toBe(0);
    expect(model.finishExpiration()).toBeNull();
    expect(model.getSnapshot().secondsWithoutEffectiveVentilation).toBe(1);
    model.advance(2, 3, undefined, true, { ...small, expiredAlveolarVolumeL: 0 }, true);
    expect(model.getSnapshot().secondsWithoutEffectiveVentilation).toBe(1);
    const fresh = { ...small, expiredAlveolarVolumeL: 0.01, sensorExpiredAlveolarVolumeL: 0.002, sensorCo2MmHg: 42 };
    model.advance(1, 4, undefined, true, fresh);
    expect(model.getSnapshot().secondsWithoutEffectiveVentilation).toBe(0);
    expect(model.finishExpiration()).toBe(43);
    model.completeBreath(5);
    expect(model.getSnapshot().lastBreathTransport).toEqual({
      distalAlveolarGasL: 0.0101, sensorAlveolarGasL: 0.0022, emittedCo2MmHgL: 0.03,
      reinspiredCo2MmHgL: 0.045, netPulmonaryAdvectiveClearanceMmHgL: -0.015,
    });
  });

  it('retains the last eligible EtCO₂ sample without replacing the final substep of the capnogram', () => {
    const model = new RegionalLungModel(fixture);
    const substep = { systemicCo2MmHg: 55, expiredAlveolarVolumeL: 0, sensorCo2MmHg: 0 };
    const transport = vi.spyOn(model.gas!, 'step')
      .mockReturnValueOnce({ ...substep, expiredAlveolarVolumeL: 0.002, sensorCo2MmHg: 43 })
      .mockImplementation(() => ({ ...substep }));
    const interval = model.advance('expiration', 0.02, fixture.initialSettings.peepCmH2O);
    expect(transport.mock.calls.length).toBeGreaterThan(1);
    expect(interval).toMatchObject({
      sensorCo2MmHg: 0, lastValidSensorCo2MmHg: 43, sensorExpiredAlveolarVolumeL: 0.002,
    });
  });

  it('clears the earlier EtCO₂ sample if a disconnect and reconnection occur within one interval', () => {
    const model = new GasExchangeModel(fixture.gasExchange!, () => null);
    model.startBreath(0, 5);
    const prior = { systemicCo2MmHg: 55, expiredAlveolarVolumeL: 0.002, sensorCo2MmHg: 43, sensorConnected: true };
    model.advance(0.01, 0.01, undefined, true, prior);
    expect(model.finishExpiration()).toBe(43);
    model.advance(0.01, 0.02, undefined, true, { ...prior, expiredAlveolarVolumeL: 0, sensorInterrupted: true });
    expect(model.finishExpiration()).toBeNull();
  });

  it('continues systemic CO₂ safety timing during an intact measurement hold', () => {
    const model = new GasExchangeModel(fixture.gasExchange!, () => null);
    const seconds = fixture.gasExchange!.safety.criticalDurationSeconds;
    const sample = { systemicCo2MmHg: fixture.gasExchange!.safety.criticalMmHg + 1,
      expiredAlveolarVolumeL: 0, sensorCo2MmHg: 0 };
    const failure = model.advance(seconds, seconds, undefined, false, sample, true);
    expect(failure?.reason).toBe('critical-hypercapnia');
    expect(model.getSnapshot().secondsWithoutEffectiveVentilation).toBe(0);
  });

  it.each([
    ['total anatomical inflation', { maximumTotalAnatomicalGasVolumeL: 2.59 }, 'anatomical-gas-volume'],
    ['regional anatomical inflation', { regions: { linear: { maximumAnatomicalGasVolumeL: 2.59 } } }, 'anatomical-gas-volume'],
    ['regional transpulmonary pressure', { regions: { linear: { maximumTranspulmonaryPressureCmH2O: 8.8 } } }, 'transpulmonary-pressure'],
  ] as const)('checks %s before a conventional tidal volume is available', (_name, inflationLimits, metric) => {
    const engine = new SimulationEngine({ ...fixture, inflationLimits });
    engine.start();
    engine.advance(1.0);
    const snap = engine.getSnapshot(false);
    expect(snap.error).toMatchObject({ type: 'inflation', metric });
    expect(snap.inflationPeaks!.regions[0].anatomicalGasVolumeL).toBeGreaterThan(2.52);
    expect(snap.measurements.deliveredTidalVolumeL).toBeNull();
  });

  it('checks the thoracic relaxed patient pressure before inspiration ends', () => {
    const engine = new SimulationEngine({ ...fixture,
      autoPeepSafetyRules: { ...fixture.autoPeepSafetyRules, terminalPplatCmH2O: 8 },
    });
    engine.start();
    engine.advance(1);
    const snap = engine.getSnapshot(false);
    expect(snap.error).toMatchObject({ type: 'terminal' });
    expect(snap.simulationTimeSeconds).toBeLessThan(0.84);
    expect(snap.measurements.deliveredTidalVolumeL).toBeNull();
  });

  it('keeps regional anatomy and tracer fixed when the PEEP display reference changes', () => {
    const model = new RegionalLungModel(thoracicFixtures.recruitable);
    const volumes = [...model.mechanics.volumesL];
    const gas = model.gas!.inventory();
    const dynamics = model.mechanics.dynamics!.state();
    expect(model.volumeAbovePeep(10)).toBeLessThan(model.volumeAbovePeep(3));
    expect(model.mechanics.volumesL).toEqual(volumes);
    expect(model.gas!.inventory()).toEqual(gas);
    expect(model.mechanics.dynamics!.state()).toEqual(dynamics);
  });

  it('pairs properly equilibrated hold volumes with their measured pressures', () => {
    const initialSettings = { ...fixture.initialSettings, flowPattern: 'square' as const };
    const engine = new SimulationEngine({ ...fixture, initialSettings }, true);
    engine.start();
    engine.requestInspiratoryHold();
    const firstHoldTick = Math.ceil(100 * calculateBreathTiming(initialSettings).inspiratoryTimeSeconds) / 100;
    engine.advance(firstHoldTick);
    const beforeDecompression = engine.getSnapshot(false);
    expect(beforeDecompression.holdActive).toBe('inspiratory');
    engine.advance(3.5 - firstHoldTick);
    const insp = engine.getSnapshot(false);
    expect(insp.holdActive).toBe('inspiratory');
    expect(insp.inflationPeaks!.totalAnatomicalGasVolumeL).toBeGreaterThan(beforeDecompression.inflationPeaks!.totalAnatomicalGasVolumeL);
    engine.requestInspiratoryHold();
    engine.requestExpiratoryHold();
    engine.advance(7);
    const exp = engine.getSnapshot(false);
    expect(exp.holdActive).toBe('expiratory');
    engine.requestExpiratoryHold();
    const m = engine.getSnapshot(false).measurements;
    expect(m.plateauPressureCmH2O?.incompleteEquilibration).toBeFalsy();
    expect(m.totalPeepCmH2O?.incompleteEquilibration).toBeFalsy();
    const dv = insp.regions![0].volumeL - exp.regions![0].volumeL;
    expect(m.staticComplianceLPerCmH2O?.value).toBeCloseTo(dv / m.drivingPressureCmH2O!.value, 4);
    expect(m.staticComplianceLPerCmH2O?.value).toBeCloseTo(0.04, 4);
    expect(engine.getSnapshot(false).lastBreathInflationPeaks!.regions[0].anatomicalGasVolumeL)
      .toBeGreaterThan(engine.getSnapshot(false).inflationPeaks!.regions[0].anatomicalGasVolumeL);
  });

  it('withholds Cstat when either measurement in a same-breath pair is incomplete', () => {
    const initialSettings = { ...fixture.initialSettings, flowPattern: 'square' as const };
    const engine = new SimulationEngine({ ...fixture, initialSettings }, true);
    engine.start();
    engine.requestInspiratoryHold();
    engine.advance(Math.ceil(100 * calculateBreathTiming(initialSettings).inspiratoryTimeSeconds) / 100);
    expect(engine.getSnapshot(false).holdActive).toBe('inspiratory');
    engine.requestInspiratoryHold();
    engine.requestExpiratoryHold();
    engine.advance(7);
    expect(engine.getSnapshot(false).holdActive).toBe('expiratory');
    engine.requestExpiratoryHold();
    const m = engine.getSnapshot(false).measurements;
    expect(m.plateauPressureCmH2O?.incompleteEquilibration).toBe(true);
    expect(m.drivingPressureCmH2O?.incompleteEquilibration).toBe(true);
    expect(m.totalPeepCmH2O?.incompleteEquilibration).toBeFalsy();
    expect(m.staticComplianceLPerCmH2O).toBeNull();
  });

  it('rejects small cycle residuals as a certificate when tracer washout is slow', () => {
    expect(periodicTracerErrorBound(0.001, 0.5, 8)).toBeCloseTo(0.016);
    expect(periodicTracerErrorBound(0.001, 0.9999, 8)).toBeGreaterThan(0.25);
    expect(periodicTracerErrorBound(0.001, 1, 8)).toBe(Infinity);
  });

  it('certifies a forecast against the full tracer state and keeps the live inventories unchanged', () => {
    const model = new RegionalLungModel(fixture);
    const { mechanics, gas, initialVolumes } = model;
    const before = gas!.inventory();
    const forecast = model.forecastMechanics(fixture.initialSettings);
    const replay = predictRegionalGas(gas!, initialVolumes, fixture.initialSettings, forecast);
    expect(replay.converged).toBe(true);
    expect(replay.convergenceResiduals?.periodicErrorBoundMmHg).toBeLessThanOrEqual(0.25);
    expect(gas!.inventory()).toEqual(before);
    expect(mechanics.volumesL).toEqual(initialVolumes);
  });

  it('counts closed-hold transfer to the circuit as internal, then credits reinspiration from the airway', () => {
    const model = new ParallelGas([region], fixture.gasExchange!, 24, [0.35], 55, undefined, 0.05);
    const total = (inventory: ReturnType<typeof model.inventory>) => inventory.systemic + sum(inventory.regional) +
      inventory.deadSpace + inventory.circuit + inventory.eliminated - inventory.produced;
    const inventory = total(model.inventory());
    const out = model.step('inspiratory-hold', 0.03, [0.35], [-0.025], {
      sourceL: 0, valveL: 0, storedBeforeL: 0.05, storedAfterL: 0.075,
    });
    expect(out.emittedCo2MmHgL).toBe(0);
    expect(out.netPulmonaryAdvectiveClearanceMmHgL).toBeGreaterThan(0);
    const inward = model.step('inspiratory-hold', 0.03, [0.325], [0.025], {
      sourceL: 0, valveL: 0, storedBeforeL: 0.075, storedAfterL: 0.05,
    });
    expect(inward.reinspiredCo2MmHgL).toBeGreaterThan(0);
    expect(inward.netPulmonaryAdvectiveClearanceMmHgL).toBeCloseTo(-inward.reinspiredCo2MmHgL!, 12);
    expect(total(model.inventory())).toBeCloseTo(inventory, 10);
  });

  it('does not count untagged gas leaving via a cuff leak during a hold as alveolar ventilation', () => {
    const model = new ParallelGas([region], fixture.gasExchange!, 24, [0.35], 55, undefined, 0.05);
    const sample = model.step('expiratory-hold', 0.03, [0.35], [-0.025], {
      sourceL: 0, valveL: 0, storedBeforeL: 0.05, storedAfterL: 0.05,
      faultPaths: { ettL: 0, cuffL: 0.025, circuitLeakL: 0, outletL: 0, connected: true },
    });
    expect(sample.emittedCo2MmHgL).toBeGreaterThan(0);
    expect(sample.expiredAlveolarVolumeL).toBe(0);
    expect(sample.sensorExpiredAlveolarVolumeL).toBe(0);
  });
});
