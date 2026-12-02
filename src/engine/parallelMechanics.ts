import type { LungCompartment, RegionalExpirationState, VentilatorSettings } from '../domain';
import { elasticPressure, elasticPressureDifference, increasingRoot, instantaneousCompliance, validateElasticMechanics, volumeAtPressure } from './elasticMechanics';
import {
  effectiveExpiratoryResistance, gasVolumeRatio, hasNonlinearExpiration, limitExpiratoryFlow,
  maximumExpiratoryFlow, rohrerFlow, validateNonlinearExpiration,
} from './expiratoryMechanics';
import { normalizedInspiredVolume, normalizedInspiratoryFlow } from './inspiratoryFlow';
import { calculateBreathTiming } from './volumeControl';
import { CoupledDynamics, type CircuitTransfer, type CoupledStep, type DynamicOptions } from './coupledDynamics';
import { nominalSourceVolume, scheduledExpiration, targetPressure } from './ventilatorController';
import { hasThoracicMechanics, lungVolumeAtRecoil, pleuralOffset, pleuralRoot } from './thoracicMechanics';
import { tubeClosed } from './equipmentFaults';

export type RegionalPhase = 'inspiration' | 'expiration' | 'inspiratory-hold' | 'expiratory-hold';
export const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
export const regionalTauSeconds = (region: LungCompartment): number =>
  region.expiratoryResistanceCmH2OPerLps * region.complianceLPerCmH2O;
const SOLVER_STEP_SECONDS = 0.01;
type AcceptedStep = (seconds: number, before: number[], changes: number[], circuit?: CircuitTransfer, state?: CoupledStep) => void;
export class MechanicsNumericalError extends Error {}

export function validateCompartments(regions: readonly LungCompartment[]): void {
  if (regions.length === 0 || new Set(regions.map((region) => region.id)).size !== regions.length) {
    throw new RangeError('Provide at least one compartment and use unique identifiers.');
  }
  for (const region of regions) {
    validateNonlinearExpiration(region);
    validateElasticMechanics(region);
    const positive = [region.complianceLPerCmH2O, region.inspiratoryResistanceCmH2OPerLps,
      region.expiratoryResistanceCmH2OPerLps, region.baselineGasVolumeL, regionalTauSeconds(region),
      region.inspiratoryResistanceCmH2OPerLps * region.complianceLPerCmH2O];
    if (!region.id.trim() || !region.name.trim() || positive.some((value) => !Number.isFinite(value) || value <= 0) ||
        !Number.isFinite(region.perfusionWeight) || region.perfusionWeight < 0) {
      throw new RangeError('Each compartment requires a name, positive mechanics and gas volume, and a nonnegative perfusion weight.');
    }
  }
}

export interface JunctionOutput {
  pressureCmH2O: number;
  flowLps: number;
  regionalFlowsLps: number[];
  sourceFlowLps?: number;
  valveFlowLps?: number;
  makeupFlowLps?: number;
  valveOpening?: number;
  trachealPressureCmH2O?: number | null;
  lungFlowLps?: number;
  ettFlowLps?: number;
  cuffLeakFlowLps?: number;
  circuitLeakFlowLps?: number;
  outletFlowLps?: number;
  patientConnected?: boolean;
  targetPressureCmH2O?: number | null;
  expiration?: RegionalExpirationState[];
}

/** State volumes use a fixed zero-pressure reference. Regional steps return signed volume changes. */
export class ParallelMechanics {
  readonly referenceComplianceLPerCmH2O: number;
  readonly volumesL: number[];
  private readonly inspiratoryR: number[];
  private readonly expiratoryR: number[];
  private readonly nonlinearExpiration: boolean[];
  private readonly nonlinearExpiratoryResistance: boolean;
  readonly nonlinearElasticity: boolean;
  readonly dynamics?: CoupledDynamics;
  private equilibrium?: { peep: number; volumes: number[] };

  constructor(readonly regions: readonly LungCompartment[], volumesL: readonly number[],
    readonly circuitResistanceCmH2OPerLps = 0, options: DynamicOptions = {}) {
    validateCompartments(regions);
    if (!Number.isFinite(circuitResistanceCmH2OPerLps) || circuitResistanceCmH2OPerLps < 0) {
      throw new RangeError('Expiratory circuit resistance must be finite and nonnegative.');
    }
    const advanced = hasThoracicMechanics(regions, options.thoracicMechanics);
    if (volumesL.length !== regions.length || volumesL.some((volume, i) => !Number.isFinite(volume) ||
        (advanced ? regions[i].baselineGasVolumeL + volume <= 0 : volume < 0))) {
      throw new RangeError('Initial volumes must match the compartments and stay within the anatomical gas-volume domain.');
    }
    this.volumesL = [...volumesL];
    const lungCompliance = sum(regions.map((region) => region.complianceLPerCmH2O));
    this.referenceComplianceLPerCmH2O = options.thoracicMechanics?.enabled
      ? 1 / (1 / lungCompliance + 1 / options.thoracicMechanics.chestWallComplianceLPerCmH2O) : lungCompliance;
    this.inspiratoryR = regions.map((region) => region.inspiratoryResistanceCmH2OPerLps);
    this.expiratoryR = regions.map((region) => region.expiratoryResistanceCmH2OPerLps);
    this.nonlinearExpiration = regions.map((region) => region.nonlinearCompliance?.enabled || hasNonlinearExpiration(region));
    this.nonlinearExpiratoryResistance = regions.some(hasNonlinearExpiration);
    this.nonlinearElasticity = regions.some((region) => region.nonlinearCompliance?.enabled);
    if ((options.circuitComplianceLPerCmH2O ?? 0) !== 0 || (options.compensationMaxFlowLps ?? 0) !== 0 ||
        options.equipment || options.tube?.linearCmH2OPerLps || options.tube?.quadraticCmH2OPerLpsSquared ||
        regions.some((region) => region.viscoelasticity?.enabled) || advanced) {
      this.dynamics = new CoupledDynamics(regions, circuitResistanceCmH2OPerLps, options);
    }
    volumesL.forEach((volume, i) => {
      if (this.dynamics?.thoracicEnabled) this.dynamics.recoil(volume, i);
      else elasticPressure(volume, regions[i]);
      gasVolumeRatio(regions[i], volume);
    });
  }

  elasticPressures(volumes = this.volumesL as readonly number[]): number[] {
    const dynamics = this.dynamics;
    return dynamics?.thoracicEnabled ? volumes.map((volume, i) => dynamics.recoil(volume, i))
      : volumes.map((volume, i) => elasticPressure(volume, this.regions[i]));
  }

  relaxedPressures(volumes = this.volumesL as readonly number[]): number[] {
    return this.dynamics?.thoracicEnabled ? this.dynamics.relaxedPressures(volumes) : this.elasticPressures(volumes);
  }

  alveolarPressures(volumes = this.volumesL as readonly number[]): number[] {
    return this.relaxedPressures(volumes).map((pressure, i) => pressure + (this.dynamics?.tissue[i] ?? 0));
  }

  equilibriumVolumes(peep: number, fixedFractions?: readonly number[]): readonly number[] {
    if (this.dynamics?.thoracicEnabled) return this.communicatingEquilibriumAtPressure(peep, this.volumesL, true, fixedFractions, true).volumes;
    if (this.equilibrium?.peep !== peep) {
      this.equilibrium = { peep, volumes: this.regions.map((region) => volumeAtPressure(peep, region)) };
    }
    return this.equilibrium.volumes;
  }

  /** The all-patent reference is used for trapping. Measured pressure uses communicating volumes only. */
  communicatingEquilibriumAtPressure(paw: number, initial = this.volumesL as readonly number[], allCompartments = false,
    fixedFractions?: readonly number[], passiveReference = false) {
    const dynamics = this.dynamics!;
    const at = (pleural: number) => {
      let compliance = 0;
      let constrained = false;
      const volumes = this.regions.map((region, i) => {
        const state = dynamics.aeration[i];
        const fraction = fixedFractions?.[i] ?? state.fraction;
        if (state.closed && !allCompartments) return initial[i];
        const floor = dynamics.volumeFloor(i);
        const raw = lungVolumeAtRecoil(paw - pleural - pleuralOffset(region, dynamics.thorax), region, fraction);
        constrained ||= raw <= floor;
        const volume = Math.max(floor, raw);
        if (volume > floor) compliance += dynamics.lungCompliance(volume, i, fraction);
        return volume;
      });
      return { volumes, compliance, constrained };
    };
    const ccw = dynamics.thorax?.enabled ? dynamics.thorax.chestWallComplianceLPerCmH2O : Infinity;
    const total = sum(initial);
    const basePleural = passiveReference ? dynamics.passivePleural(initial) : dynamics.pleural(initial);
    const pleural = Number.isFinite(ccw) ? pleuralRoot(basePleural, ccw, (p) => {
      const trial = at(p);
      return { deltaL: sum(trial.volumes) - total, compliance: trial.compliance };
    }) : 0;
    const result = at(pleural);
    const noCommunication = !allCompartments && dynamics.aeration.every((a) => a.closed);
    return { ...result, pleural, compliance: result.compliance / (1 + result.compliance / ccw),
      status: noCommunication ? 'unavailable' as const : result.constrained ? 'domain-constrained' as const : 'valid' as const };
  }

  excessVolumes(peep: number): number[] {
    const equilibrium = this.equilibriumVolumes(peep);
    return this.volumesL.map((volume, i) => volume - equilibrium[i]);
  }

  equilibratedPressure(volumes = this.volumesL as readonly number[], allCompartments = false): number {
    const total = sum(volumes);
    const dynamics = this.dynamics;
    if (dynamics?.thoracicEnabled) {
      const pressures = dynamics.relaxedPressures(volumes).filter((_, i) => allCompartments || !dynamics.aeration[i].closed);
      if (!pressures.length) return dynamics.pressure;
      // The total patient volume is fixed, so its pleural pressure is known in this solve.
      const pleural = dynamics.pleural(volumes);
      return increasingRoot(Math.min(...pressures), Math.max(...pressures), (pressure) => {
        let volume = 0;
        let compliance = 0;
        for (let i = 0; i < this.regions.length; i++) {
          const region = this.regions[i];
          const { closed, fraction } = dynamics.aeration[i];
          if (closed && !allCompartments) { volume += volumes[i]; continue; }
          const floor = dynamics.volumeFloor(i);
          const next = Math.max(floor, lungVolumeAtRecoil(pressure - pleural - pleuralOffset(region, dynamics.thorax), region, fraction));
          volume += next;
          if (next > floor) compliance += dynamics.lungCompliance(next, i);
        }
        return [volume - total, compliance];
      }, 1e-12);
    }
    if (!this.nonlinearElasticity) return total / this.referenceComplianceLPerCmH2O;
    const pressures = this.elasticPressures(volumes);
    return increasingRoot(Math.min(...pressures), Math.max(...pressures), (pressure) => {
      let volume = 0;
      let compliance = 0;
      for (const region of this.regions) {
        const equilibrated = volumeAtPressure(pressure, region);
        volume += equilibrated;
        compliance += instantaneousCompliance(equilibrated, region);
      }
      return [volume - total, compliance];
    });
  }

  circuitPatientEquilibriumCmH2O(): number {
    const circuit = this.dynamics;
    if (!circuit?.compliance) return this.equilibratedPressure();
    if (circuit.thoracicEnabled) {
      if (circuit.fault?.connected === false || tubeClosed(circuit.fault) || circuit.aeration.every((a) => a.closed)) return circuit.pressure;
      const total = sum(this.volumesL) + circuit.compliance * circuit.pressure;
      const pressures = [circuit.pressure, ...circuit.relaxedPressures(this.volumesL).filter((_, i) => !circuit.aeration[i].closed)];
      const low = Math.max(Math.min(...pressures), -circuit.circuitGasAtAtmosphereL / circuit.compliance);
      return increasingRoot(low, Math.max(...pressures), (pressure) => {
        const { volumes, compliance } = this.communicatingEquilibriumAtPressure(pressure, this.volumesL, false);
        return [sum(volumes) + circuit.compliance * pressure - total, compliance + circuit.compliance];
      }, 1e-12);
    }
    const total = Math.max(0, sum(this.volumesL) + circuit.storage - circuit.circuitGasAtAtmosphereL);
    if (!this.nonlinearElasticity) return total / (this.referenceComplianceLPerCmH2O + circuit.compliance);
    const pressures = [...this.elasticPressures(), Math.max(0, circuit.pressure)];
    return increasingRoot(Math.min(...pressures), Math.max(...pressures), (pressure) => {
      let volume = circuit.compliance * pressure;
      let derivative = circuit.compliance;
      for (const region of this.regions) {
        const next = volumeAtPressure(pressure, region);
        volume += next;
        derivative += instantaneousCompliance(next, region);
      }
      return [volume - total, derivative];
    });
  }

  pressureEquilibrium(includeCircuit = false) {
    const dynamics = this.dynamics;
    if (!dynamics?.thoracicEnabled) return { status: 'valid' as const,
      pressureCmH2O: includeCircuit ? this.circuitPatientEquilibriumCmH2O() : this.equilibratedPressure() };
    const fault = dynamics.fault;
    const allClosed = dynamics.aeration.every((a) => a.closed);
    const circuitIsolated = allClosed || fault?.connected === false || tubeClosed(fault);
    if (includeCircuit && dynamics.compliance && circuitIsolated && fault?.connected !== false && !fault?.circuitLeakCoefficient) {
      return { status: 'circuit-only' as const, pressureCmH2O: dynamics.pressure };
    }
    if (allClosed || includeCircuit && (fault?.connected === false || fault?.circuitLeakCoefficient || fault?.cuffLeakCoefficient)) {
      return { status: 'unavailable' as const, pressureCmH2O: null };
    }
    const p = includeCircuit ? this.circuitPatientEquilibriumCmH2O() : this.equilibratedPressure();
    const reference = this.communicatingEquilibriumAtPressure(p);
    const circuitCompliance = includeCircuit ? dynamics.compliance : 0;
    const residual = sum(reference.volumes) - sum(this.volumesL) + circuitCompliance * (p - dynamics.pressure);
    if (reference.status !== 'valid' || Math.abs(residual) > 1e-9 || !Number.isFinite(p)) {
      return { status: 'domain-constrained' as const, pressureCmH2O: null };
    }
    return { status: 'valid' as const, pressureCmH2O: p, quasiStaticComplianceLPerCmH2O: reference.compliance };
  }

  output(phase: RegionalPhase, peep: number, imposedFlowLps = 0, target: number | null = null): JunctionOutput {
    if (this.dynamics) return this.dynamics.output(phase, peep, this.volumesL, imposedFlowLps, target);
    if (phase === 'expiration') {
      if (this.circuitResistanceCmH2OPerLps > 0) {
        const result = this.circuitExpiration(this.volumesL, peep);
        const regionalFlowsLps = result.flows;
        return {
          pressureCmH2O: result.paw, flowLps: sum(regionalFlowsLps), regionalFlowsLps,
          expiration: result.branches.map(({ linear, maximum }, i) => this.expirationState(i, linear, maximum, result.unrestricted[i])),
        };
      }
      const expiration = this.expirationDiagnostics(peep);
      const regionalFlowsLps = expiration.map((region) => region.actualFlowLps!);
      return { pressureCmH2O: peep, flowLps: sum(regionalFlowsLps), regionalFlowsLps, expiration };
    }
    if (phase === 'expiratory-hold' && this.nonlinearExpiratoryResistance) {
      const { paw, flows } = this.expiratoryHold(this.volumesL);
      return { pressureCmH2O: paw, flowLps: 0, regionalFlowsLps: flows };
    }
    const pressure = this.alveolarPressures();
    const resistance = this.resistance(phase);
    const externalFlow = phase === 'inspiration' ? imposedFlowLps : 0;
    const paw = solveJunction(pressure, resistance, externalFlow);
    const regionalFlowsLps = pressure.map((palv, i) => (paw - palv) / resistance[i]);
    return { pressureCmH2O: paw, flowLps: externalFlow, regionalFlowsLps };
  }

  /** Solve accepted intervals and locate a protective cutoff before committing any rejected trial transfer. */
  stepControlled(phase: RegionalPhase, seconds: number, settings: VentilatorSettings, elapsed: number,
    nominalAt: (offset: number) => number, onStep?: AcceptedStep) {
    const dynamics = this.dynamics;
    if (!dynamics?.equipment) throw new RangeError('Controlled ventilation requires configured equipment.');
    const cutoff = phase === 'inspiration' ? settings.inspiratoryPressureCutoffCmH2O : undefined;
    const peep = settings.peepCmH2O;
    const initial = [...this.volumesL];
    const state = dynamics.state();
    const initialSource = dynamics.lastSourceFlowLps;
    const initialElapsed = dynamics.elapsedSeconds;
    const initialEvents = dynamics.patencyEvents.length;
    const pending: Parameters<AcceptedStep>[] = [];
    let advanced = 0;
    let limited = false;
    let peak = { pressureCmH2O: dynamics.pressure, seconds: 0 };
    const trial = (start: number, dt: number) => dynamics.solve(phase, dt, peep,
      nominalAt(start + dt) - nominalAt(start), this.volumesL, { settings, elapsed: elapsed + start });
    const commit = (dt: number, step: CoupledStep) => {
      dynamics.accept(step, dt);
      this.commit(dt, step.changes, onStep ? (...args) => pending.push(args) : undefined, step.circuit, step);
      advanced += dt;
      if (dynamics.pressure > peak.pressureCmH2O) {
        peak = { pressureCmH2O: dynamics.pressure, seconds: advanced };
      }
    };
    const advance = (start: number, dt: number): void => {
      if (limited) return;
      if (cutoff !== undefined && dynamics.compliance && dynamics.pressure >= cutoff) {
        limited = true;
        return;
      }
      const step = trial(start, dt);
      if (!step) {
        if (dt <= 1e-7) throw new MechanicsNumericalError('Active ventilator mechanics could not resolve a physical step.');
        advance(start, dt / 2);
        advance(start + dt / 2, dt / 2);
        return;
      }
      if (cutoff !== undefined && dynamics.compliance) {
        const midpoint = step.circuitPressureCmH2O < cutoff && dynamics.pressure >= cutoff - 2
          ? trial(start, dt / 2) : null;
        let crossed = step.circuitPressureCmH2O >= cutoff ? step
          : midpoint && midpoint.circuitPressureCmH2O >= cutoff ? midpoint : null;
        if (crossed) {
          let low = 0;
          let high = crossed === step ? dt : dt / 2;
          while (high - low > 1e-10) {
            const mid = (high + low) / 2;
            const candidate = trial(start, mid);
            if (!candidate) {
              if (dt <= 1e-7) throw new MechanicsNumericalError('Could not bracket the inspiratory pressure cutoff.');
              advance(start, dt / 2);
              advance(start + dt / 2, dt / 2);
              return;
            }
            if (candidate.circuitPressureCmH2O >= cutoff) { high = mid; crossed = candidate; }
            else low = mid;
          }
          commit(high, crossed);
          limited = true;
          return;
        }
      }
      commit(dt, step);
      limited = cutoff !== undefined && Boolean(dynamics.compliance) && step.circuitPressureCmH2O >= cutoff;
    };
    try {
      const maxStep = Math.min(dynamics.aerationStepSeconds, phase === 'inspiration' || dynamics.fault ? 0.005 : SOLVER_STEP_SECONDS);
      const subdivisions = Math.max(1, Math.ceil(seconds / maxStep));
      for (let i = 0; i < subdivisions && !limited; i++) advance(seconds * i / subdivisions, seconds / subdivisions);
    } catch (error) {
      for (let i = 0; i < initial.length; i++) this.volumesL[i] = initial[i];
      dynamics.restore(state, initialSource, initialElapsed, initialEvents);
      throw error;
    }
    if (limited) dynamics.stopSource();
    if (onStep) for (const args of pending) onStep(...args);
    return { seconds: advanced, limited, peak };
  }

  expirationDiagnostics(peep?: number): RegionalExpirationState[] {
    if (this.dynamics?.thoracicEnabled) return this.output('expiration', peep ?? 0).expiration!;
    const equilibrium = peep === undefined ? undefined : this.equilibriumVolumes(peep);
    return this.regions.map((region, i) => {
      const ratio = gasVolumeRatio(region, this.volumesL[i]);
      const effective = effectiveExpiratoryResistance(region, ratio);
      const ceiling = maximumExpiratoryFlow(region, ratio);
      // Use the same equilibrium-volume reference as the integrator at zero gradient.
      const unrestricted = equilibrium ? rohrerFlow(elasticPressureDifference(equilibrium[i], this.volumesL[i], region),
        effective, this.quadratic(i)) : null;
      return this.expirationState(i, effective, ceiling, unrestricted);
    });
  }

  private expirationState(i: number, effective: number, ceiling: number | null, unrestricted: number | null): RegionalExpirationState {
    const actual = unrestricted === null ? null : limitExpiratoryFlow(unrestricted, ceiling);
    return {
      effectiveResistanceCmH2OPerLps: effective,
      referenceResistanceCmH2OPerLps: this.expiratoryR[i],
      maximumFlowLps: ceiling,
      unrestrictedFlowLps: unrestricted,
      actualFlowLps: actual,
      flowLimited: unrestricted !== null && actual !== unrestricted,
    };
  }

  step(phase: RegionalPhase, seconds: number, peep: number, deliveredL = 0, onStep?: AcceptedStep,
    sourceVolumeAt?: (offsetSeconds: number) => number): number[] {
    if (seconds <= 0) return this.regions.map(() => 0);
    const dynamic = this.dynamics;
    if (dynamic) {
      const initial = [...this.volumesL];
      const initialState = dynamic.state();
      const initialSourceFlow = dynamic.lastSourceFlowLps;
      const initialElapsed = dynamic.elapsedSeconds;
      const initialEvents = dynamic.patencyEvents.length;
      const acceptedSteps: Parameters<AcceptedStep>[] = [];
      const deferTransport: AcceptedStep | undefined = onStep ? (...args) => acceptedSteps.push(args) : undefined;
      const source = phase === 'inspiration' ? sourceVolumeAt ?? ((offset: number) => deliveredL * offset / seconds) : (() => 0);
      const advance = (start: number, end: number): void => {
        const dt = end - start;
        const accepted = dynamic.solve(phase, dt, peep, source(end) - source(start), this.volumesL);
        if (!accepted) {
          if (dt <= 1e-7) throw new MechanicsNumericalError('The coupled solver could not stay within the supported pressure and gas-volume domain.');
          const midpoint = (start + end) / 2;
          advance(start, midpoint);
          advance(midpoint, end);
          return;
        }
        dynamic.accept(accepted, dt);
        this.commit(dt, accepted.changes, deferTransport, accepted.circuit, accepted);
      };
      const steps = Math.ceil(seconds / Math.min(SOLVER_STEP_SECONDS, dynamic.aerationStepSeconds));
      try {
        for (let n = 1; n <= steps; n++) advance(seconds * (n - 1) / steps, seconds * n / steps);
      } catch (error) {
        for (let i = 0; i < initial.length; i++) this.volumesL[i] = initial[i];
        dynamic.restore(initialState, initialSourceFlow, initialElapsed, initialEvents);
        throw error;
      }
      if (onStep) for (const args of acceptedSteps) onStep(...args);
      return this.volumesL.map((volume, i) => volume - initial[i]);
    }
    const circuitExpiration = phase === 'expiration' && this.circuitResistanceCmH2OPerLps > 0;
    const nonlinearStep = phase === 'expiration' ? circuitExpiration || this.nonlinearExpiration.some(Boolean)
      : this.nonlinearElasticity || (phase === 'expiratory-hold' && this.nonlinearExpiratoryResistance);
    if (nonlinearStep) {
      const total = this.regions.map(() => 0);
      const steps = Math.ceil(seconds / SOLVER_STEP_SECONDS);
      const dt = seconds / steps;
      const equilibrium = phase === 'expiration' && !circuitExpiration ? this.equilibriumVolumes(peep) : [];
      let delivered = 0;
      for (let n = 0; n < steps; n++) {
        const deliveredNext = (phase === 'inspiration' ? deliveredL : 0) * (n + 1) / steps;
        const changes = phase === 'expiration'
          ? circuitExpiration ? this.circuitExpirationChanges(dt, peep)
            : this.volumesL.map((volume, i) => this.expirationChange(i, volume, equilibrium[i], dt))
          : this.coupledChanges(phase, dt, deliveredNext - delivered);
        delivered = deliveredNext;
        this.commit(dt, changes, onStep);
        for (let i = 0; i < total.length; i++) total[i] += changes[i];
      }
      return total;
    }
    let changes: number[];
    if (phase === 'expiration') {
      changes = this.excessVolumes(peep).map((excess, i) => excess * Math.expm1(-seconds / regionalTauSeconds(this.regions[i])));
    } else {
      const resistance = this.resistance(phase);
      // Implicit midpoint for ordinary steps, backward Euler when the step is stiffer than a branch.
      const theta = this.regions.some((region, i) => seconds > resistance[i] * region.complianceLPerCmH2O) ? 1 : 0.5;
      const effectiveR = resistance.map((r, i) => r + theta * seconds / this.regions[i].complianceLPerCmH2O);
      const pressure = this.alveolarPressures();
      const paw = solveJunction(pressure, effectiveR, phase === 'inspiration' ? deliveredL / seconds : 0);
      changes = pressure.map((palv, i) => seconds * (paw - palv) / effectiveR[i]);
    }
    this.commit(seconds, changes, onStep);
    return changes;
  }

  private commit(dt: number, changes: number[], onStep?: AcceptedStep, circuit?: CircuitTransfer, state?: CoupledStep): void {
    const before = onStep ? [...this.volumesL] : [];
    for (let i = 0; i < changes.length; i++) this.volumesL[i] += changes[i];
    onStep?.(dt, before, changes, circuit, state);
  }

  private quadratic(i: number): number {
    return this.regions[i].nonlinearExpiration?.quadraticResistanceCmH2OPerLpsSquared ?? 0;
  }

  private expirationChange(i: number, volume: number, equilibrium: number, dt: number): number {
    const region = this.regions[i];
    if (volume === equilibrium) return 0;
    if (!this.nonlinearExpiration[i]) return (volume - equilibrium) * Math.expm1(-dt / regionalTauSeconds(region));

    const quadratic = this.quadratic(i);
    const flowAt = (value: number) => {
      const ratio = gasVolumeRatio(region, value);
      const free = rohrerFlow(elasticPressureDifference(equilibrium, value, region), effectiveExpiratoryResistance(region, ratio), quadratic);
      return limitExpiratoryFlow(free, maximumExpiratoryFlow(region, ratio));
    };
    const low = Math.min(volume, equilibrium);
    const high = Math.max(volume, equilibrium);
    const compliance = instantaneousCompliance(high, region);
    const minimumResistance = region.nonlinearCompliance?.enabled && region.nonlinearExpiration?.resistanceVolumeExponent
      ? 0.4 * this.expiratoryR[i] : this.expiratoryR[i];
    if (dt <= 0.2 * minimumResistance * compliance) {
      const a = flowAt(volume);
      const b = flowAt(volume + dt * a / 2);
      const c = flowAt(volume + dt * b / 2);
      const d = flowAt(volume + dt * c);
      const change = dt * (a + 2 * b + 2 * c + d) / 6;
      if (volume + change >= low && volume + change <= high) return change;
    }
    // Backward Euler bracketed between the original volume and passive equilibrium.
    return bracketedRoot(low, high, (next) => dt * flowAt(next) - (next - volume)) - volume;
  }

  private circuitExpiration(volumes: readonly number[], peep: number, pressures = this.alveolarPressures(volumes)) {
    const circuit = this.circuitResistanceCmH2OPerLps;
    const branches = this.regions.map((region, i) => {
      const ratio = gasVolumeRatio(region, volumes[i]);
      return {
        linear: effectiveExpiratoryResistance(region, ratio),
        quadratic: this.quadratic(i),
        maximum: maximumExpiratoryFlow(region, ratio),
      };
    });
    const rawFlow = (paw: number, i: number) => rohrerFlow(paw - pressures[i], branches[i].linear, branches[i].quadratic);
    const paw = increasingRoot(Math.min(peep, ...pressures), Math.max(peep, ...pressures), (pressure) => {
      let flow = 0;
      let conductance = 0;
      for (let i = 0; i < branches.length; i++) {
        const { linear, quadratic, maximum } = branches[i];
        const raw = rawFlow(pressure, i);
        const actual = limitExpiratoryFlow(raw, maximum);
        flow += actual;
        if (actual === raw) conductance += 1 / (linear + 2 * quadratic * Math.abs(raw));
      }
      return [pressure - peep + circuit * flow, 1 + circuit * conductance];
    });
    const unrestricted = branches.map((_, i) => rawFlow(paw, i));
    const flows = branches.map(({ maximum }, i) => limitExpiratoryFlow(unrestricted[i], maximum));
    return { paw, branches, unrestricted, flows };
  }

  private circuitExpirationChanges(dt: number, peep: number): number[] {
    const pressures = this.alveolarPressures();
    const low = Math.min(peep, ...pressures);
    const high = Math.max(peep, ...pressures);
    const withinPressureRange = (pressure: number) => pressure >= low - 1e-10 && pressure <= high + 1e-10;
    const changes = rk4Changes(this.volumesL, dt, (volumes) => {
      if (volumes.some((volume) => volume < 0)) return null;
      const stagePressures = this.alveolarPressures(volumes);
      if (!stagePressures.every(withinPressureRange)) return null;
      const { branches, unrestricted, flows } = this.circuitExpiration(volumes, peep, stagePressures);
      for (let i = 0; i < branches.length; i++) {
        const region = this.regions[i];
        const flow = flows[i];
        const { linear, quadratic } = branches[i];
        const rate = flow === unrestricted[i]
          ? 1 / ((linear + 2 * quadratic * Math.abs(flow)) * instantaneousCompliance(volumes[i], region))
          : (region.nonlinearExpiration!.flowLimitVolumeExponent * -flow) / (region.baselineGasVolumeL + volumes[i]);
        if (dt * rate > 0.2) return null;
      }
      return flows;
    });
    if (changes) {
      const next = this.volumesL.map((volume, i) => volume + changes[i]);
      if (next.every((volume) => volume >= 0) && this.alveolarPressures(next).every(withinPressureRange)) return changes;
    }
    return this.implicitCircuitExpiration(dt, peep, pressures, low, high);
  }

  private implicitCircuitExpiration(dt: number, peep: number, pressures: readonly number[], low: number, high: number): number[] {
    // The same shared boundary applies at the end of a stiff backward Euler step.
    // Freeze K1 for this substep, while keeping the end-volume elasticity and flow ceiling.
    const resistance = this.holdResistance('expiratory-hold', this.volumesL);
    const lowerVolumes = this.regions.map((region, i) => {
      const start = this.volumesL[i];
      const maximumAt = (volume: number) => maximumExpiratoryFlow(region, gasVolumeRatio(region, volume));
      const maximumAtZero = maximumAt(0);
      if (maximumAtZero === null || dt * maximumAtZero >= start) return 0;
      const beta = region.nonlinearExpiration!.flowLimitVolumeExponent;
      return increasingRoot(0, start, (volume) => {
        const maximum = maximumAt(volume)!;
        return [volume - start + dt * maximum, 1 + dt * beta * maximum / (region.baselineGasVolumeL + volume)];
      });
    });
    const circuit = this.circuitResistanceCmH2OPerLps;
    const nextAt = (paw: number) => this.regions.map((region, i) => {
      const start = this.volumesL[i];
      const quadratic = this.quadratic(i);
      const equilibrium = volumeAtPressure(paw, region);
      const volume = increasingRoot(Math.min(start, equilibrium), Math.max(start, equilibrium), (next) => {
        const flow = (next - start) / dt;
        return [elasticPressure(next, region) + flow * (resistance[i] + quadratic * Math.abs(flow)) - paw,
          1 / instantaneousCompliance(next, region) + (resistance[i] + 2 * quadratic * Math.abs(flow)) / dt];
      });
      if (volume < lowerVolumes[i]) return { change: lowerVolumes[i] - start, slope: 0 };
      const change = volume - start;
      const slope = 1 / (dt / instantaneousCompliance(volume, region) + resistance[i] + 2 * quadratic * Math.abs(change / dt));
      return { change, slope };
    });
    if (low === high && pressures.every((pressure) => pressure === peep)) return this.regions.map(() => 0);
    const paw = increasingRoot(low, high, (pressure) => {
      const next = nextAt(pressure);
      return [pressure - peep + circuit * sum(next.map(({ change }) => change)) / dt,
        1 + circuit * sum(next.map(({ slope }) => slope))];
    });
    return nextAt(paw).map(({ change }) => change);
  }

  private expiratoryHold(volumes: readonly number[], pressures = this.alveolarPressures(volumes),
    linear = this.holdResistance('expiratory-hold', volumes)) {
    const flowsAt = (paw: number) => pressures.map((palv, i) => rohrerFlow(paw - palv, linear[i], this.quadratic(i)));
    const paw = bracketedRoot(Math.min(...pressures), Math.max(...pressures), (pressure) => sum(flowsAt(pressure)));
    return { paw, flows: flowsAt(paw) };
  }

  private coupledChanges(phase: Exclude<RegionalPhase, 'expiration'>, dt: number, delivered: number): number[] {
    if (this.regions.length === 1) return [delivered];
    const startPressures = this.alveolarPressures();
    const high = Math.max(...startPressures);
    const low = Math.min(...startPressures);
    const flowsAt = (volumes: readonly number[]) => {
      if (volumes.some((volume) => volume < 0)) return null;
      const resistance = this.holdResistance(phase, volumes);
      if (volumes.some((volume, i) => dt > 0.2 * resistance[i] * instantaneousCompliance(volume, this.regions[i]))) return null;
      const pressure = this.alveolarPressures(volumes);
      if (delivered === 0 && pressure.some((value) => value < low - 1e-10 || value > high + 1e-10)) return null;
      if (phase === 'expiratory-hold' && this.nonlinearExpiratoryResistance) return this.expiratoryHold(volumes, pressure, resistance).flows;
      const paw = solveJunction(pressure, resistance, delivered / dt);
      return pressure.map((palv, i) => (paw - palv) / resistance[i]);
    };
    const explicit = rk4Changes(this.volumesL, dt, flowsAt);
    if (explicit) {
      const changes = conserveVolume(explicit, delivered);
      const next = this.volumesL.map((volume, i) => volume + changes[i]);
      if (next.every((volume) => volume >= 0) && (delivered > 0 ||
          this.alveolarPressures(next).every((pressure) => pressure >= low - 1e-10 && pressure <= high + 1e-10))) return changes;
    }
    return this.implicitCoupledChanges(phase, dt, delivered, low, high);
  }

  private holdResistance(phase: Exclude<RegionalPhase, 'expiration'>, volumes: readonly number[]): readonly number[] {
    return phase === 'expiratory-hold' ? this.regions.map((region, i) =>
      effectiveExpiratoryResistance(region, gasVolumeRatio(region, volumes[i]))) : this.inspiratoryR;
  }

  private implicitCoupledChanges(phase: Exclude<RegionalPhase, 'expiration'>, dt: number, delivered: number, low: number, high: number): number[] {
    // Freeze resistance at the start of a stiff step and solve with the full elastic curve.
    const resistance = this.holdResistance(phase, this.volumesL);
    const quadratic = this.regions.map((_, i) => phase === 'expiratory-hold' ? this.quadratic(i) : 0);
    const drop = (flow: number, i: number) => flow * (resistance[i] + quadratic[i] * Math.abs(flow));
    const target = sum(this.volumesL) + delivered;
    const nextAt = (paw: number) => this.regions.map((region, i) => {
      const start = this.volumesL[i];
      return increasingRoot(0, Math.max(start, paw * region.complianceLPerCmH2O), (volume) => {
        const flow = (volume - start) / dt;
        return [elasticPressure(volume, region) + drop(flow, i) - paw,
          1 / instantaneousCompliance(volume, region) + (resistance[i] + 2 * quadratic[i] * Math.abs(flow)) / dt];
      });
    });
    if (delivered > 0) high = Math.max(...this.regions.map((region, i) =>
      elasticPressure(this.volumesL[i] + delivered, region) + drop(delivered / dt, i)));
    const paw = bracketedRoot(low, high, (candidate) => sum(nextAt(candidate)) - target);
    return conserveVolume(nextAt(paw).map((volume, i) => volume - this.volumesL[i]), delivered);
  }

  private resistance(phase: RegionalPhase): readonly number[] {
    return phase === 'expiration' || phase === 'expiratory-hold' ? this.expiratoryR : this.inspiratoryR;
  }
}

function rk4Changes(volumes: readonly number[], dt: number, flowsAt: (volumes: readonly number[]) => number[] | null): number[] | null {
  const shifted = (flows: number[], step: number) => volumes.map((volume, i) => volume + step * flows[i]);
  const a = flowsAt(volumes);
  const b = a && flowsAt(shifted(a, dt / 2));
  const c = b && flowsAt(shifted(b, dt / 2));
  const d = c && flowsAt(shifted(c, dt));
  return a && b && c && d ? a.map((flow, i) => dt * (flow + 2 * b[i] + 2 * c[i] + d[i]) / 6) : null;
}

function bracketedRoot(low: number, high: number, evaluate: (value: number) => number): number {
  if (low === high) return low;
  const lowSign = Math.sign(evaluate(low));
  if (lowSign === 0) return low;
  for (let i = 0; i < 52; i++) {
    const mid = low + (high - low) / 2;
    if (mid === low || mid === high) return mid;
    const sign = Math.sign(evaluate(mid));
    if (sign === 0) return mid;
    if (sign === lowSign) low = mid;
    else high = mid;
  }
  return low + (high - low) / 2;
}

function conserveVolume(changes: number[], delivered: number): number[] {
  // Remove roundoff in the junction solve without changing the prescribed external volume.
  const largest = changes.reduce((index, change, i) => Math.abs(change) > Math.abs(changes[index]) ? i : index, 0);
  changes[largest] += delivered - sum(changes);
  return changes;
}

function solveJunction(pressure: readonly number[], resistance: readonly number[], totalFlow: number): number {
  let conductance = 0;
  let weightedPressure = 0;
  for (let i = 0; i < pressure.length; i++) {
    conductance += 1 / resistance[i];
    weightedPressure += pressure[i] / resistance[i];
  }
  return (totalFlow + weightedPressure) / conductance;
}

export interface RegionalPredictionOptions extends DynamicOptions {
  stepSeconds?: number;
  volumeToleranceL?: number;
  maximumSeconds?: number;
  circuitResistanceCmH2OPerLps?: number;
}

/** A prolonged sealed hold, with tissue relaxation and aeration allowed to evolve. */
export function forecastRelaxedHold(lung: ParallelMechanics, settings: VentilatorSettings, maximumSeconds = 120) {
  if (!Number.isFinite(maximumSeconds) || maximumSeconds <= 0) throw new RangeError('Hold forecast horizon must be finite and positive.');
  const source = lung.dynamics;
  const fault = source?.fault;
  if (fault && (!fault.connected || tubeClosed(fault) || fault.cuffLeakCoefficient || fault.circuitLeakCoefficient)) {
    return { converged: false, pressureCmH2O: null, simulatedSeconds: 0 };
  }
  const copy = new ParallelMechanics(lung.regions, lung.volumesL, lung.circuitResistanceCmH2OPerLps, {
    circuitComplianceLPerCmH2O: source?.compliance, equipment: source?.equipment, tube: source?.tube,
    fault, thoracicMechanics: source?.thorax, initialState: source?.state(),
  });
  copy.dynamics?.isolate();
  const phase = 'expiratory-hold';
  let elapsed = 0;
  let stableSeconds = 0;
  while (elapsed < maximumSeconds) {
    const step = Math.min(0.25, maximumSeconds - elapsed);
    const before = copy.dynamics?.state();
    copy.dynamics?.patencyEvents.splice(0);
    try {
      if (source?.equipment) copy.stepControlled(phase, step, settings, elapsed, () => 0);
      else copy.step(phase, step, settings.peepCmH2O);
    } catch (error) {
      if (!(error instanceof MechanicsNumericalError)) throw error;
      break;
    }
    elapsed += step;
    const output = copy.output(phase, settings.peepCmH2O);
    const dynamic = copy.dynamics;
    const pendingAeration = dynamic?.aeration.some((a, i) => {
      const recruitment = lung.regions[i].recruitment;
      if (a.openingExposure || a.closingExposure || a.closed || !recruitment?.enabled) return !!(a.openingExposure || a.closingExposure);
      const transpulmonary = dynamic.recoil(copy.volumesL[i], i) + dynamic.tissue[i];
      return transpulmonary > recruitment.openingPressureCmH2O && 1 - a.fraction > 1e-7 ||
        transpulmonary < recruitment.closingPressureCmH2O && a.fraction - recruitment.minimumFraction > 1e-7;
    });
    const stable = !pendingAeration && !dynamic?.patencyEvents.length &&
      (!before || Math.abs(dynamic!.pressure - before.circuitPressureCmH2O) <= 1e-6) &&
      (dynamic?.tissue.every((p) => Math.abs(p) <= 1e-6) ?? true) &&
      output.regionalFlowsLps.every((flow) => Math.abs(flow) <= 1e-8);
    stableSeconds = stable ? stableSeconds + step : 0;
    if (stableSeconds >= 0.5) {
      const status = dynamic?.thoracicEnabled ? copy.pressureEquilibrium(true).status : 'valid';
      return { converged: status === 'valid', pressureCmH2O: status === 'valid' ? output.pressureCmH2O : null, simulatedSeconds: elapsed };
    }
  }
  return { converged: false, pressureCmH2O: null, simulatedSeconds: elapsed };
}

function runControlledBreath(lung: ParallelMechanics, settings: VentilatorSettings, stepSeconds: number,
  onSegment?: (phase: RegionalPhase, dt: number, before: number[], change: number[], circuit?: CircuitTransfer) => void) {
  const timing = calculateBreathTiming(settings);
  const start = sum(lung.volumesL);
  const pcv = settings.ventilation?.mode === 'PCV';
  const peep = settings.peepCmH2O;
  let pip = lung.output('inspiration', peep, 0, targetPressure(settings, 0)).pressureCmH2O;
  let sourceTidalVolumeL = 0;
  let grossPatientInspiredVolumeL = 0;
  let limited = false;
  const run = (phase: RegionalPhase, duration: number): number => {
    let elapsed = 0;
    while (duration - elapsed > 1e-10) {
      const rise = timing.inspiratoryRiseTimeSeconds - elapsed;
      const dt = Math.min(stepSeconds, duration - elapsed, phase === 'inspiration' && rise > 1e-10 ? rise : Infinity);
      const result = lung.stepControlled(phase, dt, settings, elapsed,
        (offset) => phase === 'inspiration' ? nominalSourceVolume(settings, timing, elapsed + offset) : 0,
        onSegment || phase === 'inspiration' ? (accepted, before, change, circuit) => {
          if (phase === 'inspiration') {
            sourceTidalVolumeL += circuit?.sourceL ?? sum(change);
            grossPatientInspiredVolumeL += Math.max(0, sum(change));
          }
          onSegment?.(phase, accepted, before, change, circuit);
        } : undefined);
      elapsed += result.seconds;
      if (phase === 'inspiration') pip = Math.max(pip, result.peak.pressureCmH2O);
      if (result.limited) { limited = true; break; }
    }
    return elapsed;
  };
  const inspiration = run('inspiration', timing.inspiratoryTimeSeconds);
  const endInspiratoryVolumesL = [...lung.volumesL];
  const plateau = lung.pressureEquilibrium();
  const closedSystemPlateau = lung.pressureEquilibrium(true);
  const endInspiratoryTissueCmH2O = [...lung.dynamics!.tissue];
  const inspiratoryAeration = lung.dynamics?.state().aeration;
  const pause = limited || pcv ? 0 : settings.inspiratoryPauseSeconds;
  if (pause > 0) run('inspiratory-hold', pause);
  const startExpirationVolumesL = [...lung.volumesL];
  run('expiration', scheduledExpiration(timing, inspiration, pause));
  return { endInspiratoryVolumesL, startExpirationVolumesL, plateauCmH2O: plateau.pressureCmH2O ?? NaN,
    plateauStatus: plateau.status, closedSystemPlateauCmH2O: closedSystemPlateau.pressureCmH2O,
    pipCmH2O: pip, endInspiratoryTissueCmH2O, inspiratoryAeration, sourceTidalVolumeL, grossPatientInspiredVolumeL,
    patientTidalVolumeL: sum(endInspiratoryVolumesL) - start, inspiratorySeconds: inspiration, pressureLimited: limited };
}

/** Each breath uses the same solver as the live engine. Optionally records transport intervals. */
export function runRegionalBreath(
  lung: ParallelMechanics, settings: VentilatorSettings, stepSeconds: number,
  onSegment?: (phase: RegionalPhase, dt: number, before: number[], change: number[], circuit?: CircuitTransfer) => void,
) {
  if (settings.ventilation?.mode === 'PSV' || settings.assistControlTrigger) {
    throw new RangeError('Patient-triggered ventilation requires the live trigger controller.');
  }
  if (lung.dynamics?.equipment) return runControlledBreath(lung, settings, stepSeconds, onSegment);
  const timing = calculateBreathTiming(settings);
  const pattern = settings.flowPattern ?? 'square';
  const peak = settings.inspiratoryFlowLps;
  const ti = timing.inspiratoryTimeSeconds;
  const rise = timing.inspiratoryRiseTimeSeconds;
  const riseFraction = rise / ti;
  const inspiredAt = (fraction: number) => fraction >= 1 ? settings.tidalVolumeL
    : peak * ti * normalizedInspiredVolume(pattern, fraction, riseFraction);
  let pip = lung.output('inspiration', settings.peepCmH2O, peak * normalizedInspiratoryFlow(pattern, 0, riseFraction)).pressureCmH2O;
  let sourceTidalVolumeL = 0;
  const breathStartVolumeL = sum(lung.volumesL);
  const run = (phase: RegionalPhase, duration: number, startFraction = 0, endFraction = 1) => {
    if (duration <= 0) return;
    const steps = Math.ceil(duration / stepSeconds);
    let lastInspiredL = phase === 'inspiration' ? inspiredAt(startFraction) : 0;
    for (let i = 1; i <= steps; i++) {
      const fraction = i === steps ? endFraction : startFraction + (endFraction - startFraction) * (i / steps);
      const priorFraction = startFraction + (endFraction - startFraction) * ((i - 1) / steps);
      const inspiredL = phase === 'inspiration' ? inspiredAt(fraction) : 0;
      const dt = duration / steps;
      const callback = onSegment || (phase === 'inspiration' && lung.dynamics?.compliance) ? (acceptedDt: number, before: number[], change: number[], circuit?: CircuitTransfer) => {
        if (phase === 'inspiration' && circuit) sourceTidalVolumeL += circuit.sourceL;
        onSegment?.(phase, acceptedDt, before, change, circuit);
      } : undefined;
      lung.step(phase, dt, settings.peepCmH2O, inspiredL - lastInspiredL, callback,
        phase === 'inspiration' && lung.dynamics ? (offset) => inspiredAt(priorFraction + (fraction - priorFraction) * offset / dt) : undefined);
      lastInspiredL = inspiredL;
      if (phase === 'inspiration') {
        pip = Math.max(pip, lung.output(
          phase, settings.peepCmH2O, peak * normalizedInspiratoryFlow(pattern, fraction, riseFraction),
        ).pressureCmH2O);
      }
    }
  };
  run('inspiration', rise, 0, riseFraction);
  run('inspiration', ti - rise, riseFraction);
  const endInspiratoryVolumesL = [...lung.volumesL];
  const endInspiratoryTissueCmH2O = [...(lung.dynamics?.tissue ?? lung.regions.map(() => 0))];
  const inspiratoryAeration = lung.dynamics?.state().aeration;
  const plateau = lung.pressureEquilibrium();
  const closedSystemPlateau = lung.pressureEquilibrium(true);
  run('inspiratory-hold', settings.inspiratoryPauseSeconds);
  const startExpirationVolumesL = [...lung.volumesL];
  // The mechanics solver substeps nonlinear expiration even without a transport trace.
  if (onSegment || lung.dynamics) run('expiration', timing.expiratoryTimeSeconds);
  else lung.step('expiration', timing.expiratoryTimeSeconds, settings.peepCmH2O);
  return { endInspiratoryVolumesL, startExpirationVolumesL, plateauCmH2O: plateau.pressureCmH2O ?? NaN,
    plateauStatus: plateau.status, closedSystemPlateauCmH2O: closedSystemPlateau.pressureCmH2O, pipCmH2O: pip,
    endInspiratoryTissueCmH2O, inspiratoryAeration, sourceTidalVolumeL: lung.dynamics?.compliance ? sourceTidalVolumeL : settings.tidalVolumeL,
    patientTidalVolumeL: sum(endInspiratoryVolumesL) - breathStartVolumeL,
    grossPatientInspiredVolumeL: undefined, inspiratorySeconds: ti, pressureLimited: false };
}

export function predictRegionalMechanics(
  regions: readonly LungCompartment[], initialVolumesL: readonly number[], settings: VentilatorSettings,
  options: RegionalPredictionOptions = {},
) {
  if (settings.ventilation?.mode === 'PSV' || settings.assistControlTrigger) {
    throw new RangeError('Patient-triggered ventilation has no passive periodic mechanics forecast.');
  }
  const { stepSeconds = 0.01, volumeToleranceL = 1e-9, maximumSeconds = 300, circuitResistanceCmH2OPerLps = 0 } = options;
  if ([stepSeconds, volumeToleranceL, maximumSeconds].some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError('Prediction settings must be finite and positive.');
  }
  const lung = new ParallelMechanics(regions, initialVolumesL, circuitResistanceCmH2OPerLps, {
    ...options, initialState: options.initialState ?? { circuitPressureCmH2O: settings.peepCmH2O, tissuePressureCmH2O: regions.map(() => 0) },
  });
  const cycle = calculateBreathTiming(settings).cycleTimeSeconds;
  let converged = false;
  const initialEquilibrium = lung.pressureEquilibrium();
  let result: ReturnType<typeof runRegionalBreath> = {
    endInspiratoryVolumesL: [...initialVolumesL], startExpirationVolumesL: [...initialVolumesL],
    plateauCmH2O: initialEquilibrium.pressureCmH2O ?? NaN, plateauStatus: initialEquilibrium.status,
    pipCmH2O: lung.output('expiration', settings.peepCmH2O).pressureCmH2O,
    closedSystemPlateauCmH2O: lung.pressureEquilibrium(true).pressureCmH2O, endInspiratoryTissueCmH2O: regions.map(() => 0),
    inspiratoryAeration: lung.dynamics?.state().aeration,
    sourceTidalVolumeL: 0, patientTidalVolumeL: 0, grossPatientInspiredVolumeL: undefined as number | undefined,
    inspiratorySeconds: 0, pressureLimited: false,
  };
  let simulatedSeconds = 0;
  let numericalFailure: string | undefined;
  let previousEvents: { region: number; closed: boolean; time: number }[] | undefined;
  while (simulatedSeconds + cycle <= maximumSeconds) {
    const previous = [...lung.volumesL];
    const previousDynamic = lung.dynamics?.state();
    const start = lung.dynamics?.elapsedSeconds ?? 0;
    try {
      result = runRegionalBreath(lung, settings, stepSeconds);
    } catch (error) {
      if (!(error instanceof MechanicsNumericalError)) throw error;
      numericalFailure = error.message;
      break;
    }
    simulatedSeconds += cycle;
    const events = lung.dynamics?.patencyEvents.splice(0).map((event) => ({ ...event, time: event.time - start })) ?? [];
    const currentAeration = lung.dynamics?.aeration;
    const aerationConverged = !previousDynamic?.aeration || (previousDynamic.aeration.every((a, i) => {
      const next = currentAeration![i];
      const fractionDelta = Math.abs(a.fraction - next.fraction);
      const r = regions[i].recruitment;
      const slowTau = r?.enabled ? Math.max(r.openingTimeSeconds, r.closingTimeSeconds) : 0;
      // A nearly frozen fraction can satisfy the raw step tolerance very far from equilibrium.
      const resolvedSlowDrift = fractionDelta === 0 || !slowTau || (
        simulatedSeconds >= slowTau && fractionDelta / -Math.expm1(-cycle / slowTau) <= 1e-6);
      return a.closed === next.closed && resolvedSlowDrift && fractionDelta <= 1e-8 &&
        Math.abs(a.openingExposure - next.openingExposure) <= 1e-5 && Math.abs(a.closingExposure - next.closingExposure) <= 1e-5;
    }) && (events.length === 0 && !previousEvents || previousEvents?.length === events.length && events.every((e, i) => {
      const previous = previousEvents![i];
      return e.region === previous.region && e.closed === previous.closed && Math.abs(e.time - previous.time) <= 2e-5;
    })));
    previousEvents = events;
    const pressureTolerance = Math.max(1e-8, volumeToleranceL / lung.referenceComplianceLPerCmH2O);
    const beforeTrach = previousDynamic?.trachealPressureCmH2O;
    const afterTrach = lung.dynamics?.state().trachealPressureCmH2O;
    const junctionConverged = beforeTrach === undefined || afterTrach === undefined ? beforeTrach === afterTrach
      : Math.abs(beforeTrach - afterTrach) <= pressureTolerance;
    const dynamicsConverged = !previousDynamic || (Math.abs(previousDynamic.circuitPressureCmH2O - lung.dynamics!.pressure) <= pressureTolerance &&
      junctionConverged &&
      lung.dynamics!.tissue.every((value, i) => Math.abs(value - previousDynamic.tissuePressureCmH2O[i]) <= pressureTolerance) &&
      (!previousDynamic.actuators || (['source', 'valve', 'makeup'] as const).every((key) =>
        Math.abs(previousDynamic.actuators![key] - lung.dynamics!.actuators[key]) <= 1e-7)));
    if (dynamicsConverged && aerationConverged && lung.volumesL.every((value, i) => Math.abs(value - previous[i]) <= volumeToleranceL)) {
      converged = true;
      break;
    }
  }
  const excessVolumesL = lung.excessVolumes(settings.peepCmH2O);
  const equilibrium = lung.pressureEquilibrium();
  const totalPeepCmH2O = equilibrium.pressureCmH2O ?? settings.peepCmH2O;
  converged &&= equilibrium.status === 'valid' && result.plateauStatus === 'valid';
  const dynamic = lung.dynamics;
  const advanced = dynamic?.thoracicEnabled;
  const inspiratoryRecoil = advanced ? result.endInspiratoryVolumesL.map((v, i) => dynamic.recoil(v, i, result.inspiratoryAeration?.[i].fraction)) : undefined;
  return {
    ...result, converged, simulatedSeconds, circuitResistanceCmH2OPerLps, endExpiratoryVolumesL: [...lung.volumesL], excessVolumesL,
    dynamicState: lung.dynamics?.state(), circuitComplianceLPerCmH2O: lung.dynamics?.compliance ?? 0,
    compensationMaxFlowLps: lung.dynamics?.compensation ?? 0, numericalFailure,
    equipment: lung.dynamics?.equipment, tube: lung.dynamics?.tube, fault: lung.dynamics?.fault,
    thoracicMechanics: options.thoracicMechanics, thoracicEnabled: advanced, stepSeconds,
    closedSystemEquilibriumCmH2O: lung.pressureEquilibrium(true).pressureCmH2O,
    totalPeepCmH2O, equilibriumStatus: equilibrium.status,
    regionalAutoPeepCmH2O: lung.alveolarPressures().map((pressure) => pressure - settings.peepCmH2O),
    regionalEndInspiratoryPressuresCmH2O: (inspiratoryRecoil?.map((p, i) =>
      p + dynamic!.pleural(result.endInspiratoryVolumesL) + pleuralOffset(regions[i], dynamic!.thorax)) ??
      lung.elasticPressures(result.endInspiratoryVolumesL)).map((p, i) => p + result.endInspiratoryTissueCmH2O[i]),
    regionalEndInspiratoryTranspulmonaryCmH2O: inspiratoryRecoil?.map((p, i) => p + result.endInspiratoryTissueCmH2O[i]),
    regionalEndInspiratoryCompliancesLPerCmH2O: result.endInspiratoryVolumesL.map((volume, i) => advanced
      ? dynamic.lungCompliance(volume, i, result.inspiratoryAeration?.[i].fraction) : instantaneousCompliance(volume, regions[i])),
    totalTrappedVolumeL: sum(excessVolumesL), autoPeepCmH2O: totalPeepCmH2O - settings.peepCmH2O,
  };
}
