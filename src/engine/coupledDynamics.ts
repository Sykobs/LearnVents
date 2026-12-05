import type { ActiveVentilatorEquipment, EndotrachealTube, LungCompartment, ThoracicMechanics, VentilatorSettings } from '../domain';
import { elasticPressure, increasingRoot, instantaneousCompliance } from './elasticMechanics';
import { effectiveExpiratoryResistance, gasVolumeRatio, maximumExpiratoryFlow, rohrerFlow } from './expiratoryMechanics';
import type { JunctionOutput, RegionalPhase } from './parallelMechanics';
import { atmosphereLeak, isFaulted, leakSlope, obstructionMultiplier, syntheticTube, tubeClosed, validateFaultState,
  type EquipmentFaultState } from './equipmentFaults';
import { closedActuators, ettPressureDrop, peepValveFlow, planActuation, targetPressure,
  validateEquipment, type ActuatorState } from './ventilatorController';
import { approachRecruitment, hasThoracicMechanics, initialAeration, lungCompliance, lungRecoil, minimumAnatomicalGasL,
  pleuralOffset, pleuralRoot, sharedPleural, validateThorax, type AerationState } from './thoracicMechanics';

export interface DynamicState {
  circuitPressureCmH2O: number;
  tissuePressureCmH2O: readonly number[];
  actuators?: ActuatorState;
  aeration?: readonly AerationState[];
  trachealPressureCmH2O?: number;
}

export interface CircuitTransfer {
  sourceL: number;
  makeupL?: number;
  valveL: number;
  storedBeforeL: number;
  storedAfterL: number;
  faultPaths?: { ettL: number; cuffL: number; circuitLeakL: number; outletL: number; connected: boolean };
}

export interface DynamicOptions {
  circuitComplianceLPerCmH2O?: number;
  compensationMaxFlowLps?: number;
  initialState?: DynamicState;
  equipment?: ActiveVentilatorEquipment;
  tube?: EndotrachealTube;
  fault?: EquipmentFaultState;
  thoracicMechanics?: ThoracicMechanics;
  auditRoot?: RootAudit;
  pleuralDrive?: (elapsedSeconds: number) => number;
}

export type RootAudit = (kind: 'branch' | 'pleural' | 'coupled' | 'ett' | 'circuit', coordinate: number,
  residual: (coordinate: number) => readonly [number, number]) => void;

type Branch = { linear: number; quadratic: number; cap: number | null };
export type CoupledStep = DynamicState & { changes: number[]; circuit?: CircuitTransfer; sourceL: number; drivePressureCmH2O?: number };
export interface ControlInterval { settings: VentilatorSettings; elapsed: number }
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const REVERSAL_VOLUME_L = 1e-7;
const MIN_STEP_SECONDS = 1e-7;

// The empirical outward ceiling is bypassed only during an occlusion, including a programmed pause.
const usesOutwardCeiling = (phase: RegionalPhase): boolean => phase === 'inspiration' || phase === 'expiration';

export function relaxTissue(pressure: number, stiffness: number, tau: number, flow: number, dt: number): number {
  const retained = Math.exp(-dt / tau);
  return pressure * retained - stiffness * flow * tau * Math.expm1(-dt / tau);
}

/** Implicit scalar junction solve with a monotone regional solve at each trial pressure. */
export class CoupledDynamics {
  pressure: number;
  private trachealPressure?: number;
  private readonly auditRoot?: RootAudit;
  private readonly pleuralDrive?: DynamicOptions['pleuralDrive'];
  tissue: number[];
  lastSourceFlowLps = 0;
  readonly compliance: number;
  readonly compensation: number;
  readonly equipment?: ActiveVentilatorEquipment;
  readonly tube?: EndotrachealTube;
  fault?: EquipmentFaultState;
  readonly circuitGasAtAtmosphereL: number;
  actuators: ActuatorState;
  readonly thorax?: ThoracicMechanics;
  readonly thoracicEnabled: boolean;
  readonly aerationStepSeconds: number;
  aeration: AerationState[];
  elapsedSeconds = 0;
  readonly patencyEvents: { region: number; closed: boolean; time: number }[] = [];

  constructor(readonly regions: readonly LungCompartment[], readonly resistance: number, options: DynamicOptions) {
    this.auditRoot = options.auditRoot;
    this.pleuralDrive = options.pleuralDrive;
    this.thorax = options.thoracicMechanics;
    this.thoracicEnabled = hasThoracicMechanics(regions, this.thorax);
    validateThorax(regions, this.thorax);
    this.aeration = regions.map((r, i) => ({ ...(options.initialState?.aeration?.[i] ?? initialAeration(r)) }));
    if (options.initialState?.aeration && options.initialState.aeration.length !== regions.length ||
        this.aeration.some((a, i) => {
          const r = regions[i].recruitment;
          const closure = regions[i].airwayClosure;
          return !Number.isFinite(a.fraction) || (r?.enabled ? a.fraction < r.minimumFraction || a.fraction > 1 : a.fraction !== 1) ||
            (!closure?.enabled && a.closed) || (closure?.enabled && closure.fixedClosed && !a.closed) ||
            [a.openingExposure, a.closingExposure, a.recruited, a.derecruited].some((n) => !Number.isFinite(n) || n < 0);
        })) throw new RangeError('Invalid persisted regional aeration state.');
    this.aerationStepSeconds = Math.max(1e-5, Math.min(Infinity, ...regions.map(({ recruitment: r, airwayClosure: a }) => Math.min(
      r?.enabled ? Math.min(r.openingTimeSeconds, r.closingTimeSeconds) / 10 : Infinity,
      a?.enabled && !a.fixedClosed ? Math.min(a.openingExposureSeconds, a.closingExposureSeconds) : Infinity))));
    this.compliance = options.circuitComplianceLPerCmH2O ?? 0;
    this.compensation = options.compensationMaxFlowLps ?? 0;
    this.equipment = options.equipment;
    this.tube = options.tube ?? (options.fault && (options.fault.secretions || options.fault.kink) ? syntheticTube : undefined);
    this.fault = options.fault ? { ...options.fault } : undefined;
    this.circuitGasAtAtmosphereL = this.fault || this.pleuralDrive ? 0.08 : 0;
    if (this.fault) validateFaultState(this.fault);
    if (this.fault && (!this.equipment || !this.compliance)) throw new RangeError('Equipment faults require a compliant active circuit.');
    if (this.equipment) validateEquipment(this.equipment);
    if (this.equipment && !this.equipment.idealPressureRegulation && !this.compliance) {
      throw new RangeError('Active ventilator actuators require circuit compliance.');
    }
    if (this.tube && Object.values(this.tube).some((value) => !Number.isFinite(value) || value < 0)) {
      throw new RangeError('ETT resistance coefficients must be finite and nonnegative.');
    }
    this.actuators = { ...(options.initialState?.actuators ?? closedActuators) };
    this.pressure = options.initialState?.circuitPressureCmH2O ?? 0;
    this.trachealPressure = options.initialState?.trachealPressureCmH2O;
    this.tissue = [...(options.initialState?.tissuePressureCmH2O ?? regions.map(() => 0))];
    if ([this.compliance, this.compensation].some((v) => !Number.isFinite(v) || v < 0) ||
        !Number.isFinite(this.pressure) || (this.trachealPressure !== undefined && !Number.isFinite(this.trachealPressure)) || !Number.isFinite(this.storage) || this.storage < 0 ||
        (this.compliance > 0 && resistance <= 0) || (this.compensation > 0 && this.compliance === 0) ||
        this.tissue.length !== regions.length || !this.tissue.every(Number.isFinite)) {
      throw new RangeError('Circuit storage requires finite nonnegative parameters and positive expiratory resistance. Compensation requires storage.');
    }
    for (let i = 0; i < regions.length; i++) {
      const tissue = regions[i].viscoelasticity;
      if (tissue?.enabled) {
        if (!Number.isFinite(tissue.stiffnessCmH2OPerL) || tissue.stiffnessCmH2OPerL < 0 ||
            !Number.isFinite(tissue.relaxationTimeSeconds) || tissue.relaxationTimeSeconds <= 0) {
          throw new RangeError('Tissue stiffness must be nonnegative and relaxation time must be positive.');
        }
      } else if (this.tissue[i] !== 0) {
        throw new RangeError('Disabled viscoelasticity requires zero initial stress.');
      }
    }
  }

  state(): DynamicState {
    return { circuitPressureCmH2O: this.pressure, tissuePressureCmH2O: [...this.tissue],
      ...(this.thoracicEnabled ? { aeration: this.aeration.map((a) => ({ ...a })), trachealPressureCmH2O: this.trachealPressure } : {}),
      ...(this.equipment ? { actuators: { ...this.actuators } } : {}) };
  }

  passivePleural(volumes: readonly number[]): number {
    return sharedPleural(sum(volumes), this.thorax);
  }

  pleural(volumes: readonly number[], elapsed = this.elapsedSeconds): number {
    return this.passivePleural(volumes) + (this.pleuralDrive?.(elapsed) ?? 0);
  }

  recoil(volume: number, i: number, fraction = this.aeration[i].fraction): number {
    return this.thoracicEnabled ? lungRecoil(volume, this.regions[i], fraction) : elasticPressure(volume, this.regions[i]);
  }

  lungCompliance(volume: number, i: number, fraction = this.aeration[i].fraction): number {
    return this.thoracicEnabled ? lungCompliance(volume, this.regions[i], fraction) : instantaneousCompliance(volume, this.regions[i]);
  }

  relaxedPressures(volumes: readonly number[], elapsed = this.elapsedSeconds): number[] {
    const pleural = this.pleural(volumes, elapsed);
    return volumes.map((volume, i) => pleural + pleuralOffset(this.regions[i], this.thorax) + this.recoil(volume, i));
  }

  volumeFloor(i: number): number {
    return this.thoracicEnabled ? -this.regions[i].baselineGasVolumeL + minimumAnatomicalGasL : 0;
  }

  get storage(): number { return this.circuitGasAtAtmosphereL + this.compliance * this.pressure; }

  isolate(): void { this.actuators = { ...closedActuators }; }

  stopSource(): void { this.actuators = { ...this.actuators, source: 0 }; }

  private throughTube<T extends { patient: number; slope: number }>(paw: number, equilibriumPressures: readonly number[],
    evaluate: (ptrach: number) => T): T & { trachealPressureCmH2O: number | null; ett: number; circuitPatient: number; cuff: number } {
    const fault = this.fault;
    const disconnected = fault?.connected === false;
    const upstream = disconnected ? 0 : paw;
    const coefficient = fault?.cuffLeakCoefficient ?? 0;
    const obstructed = !!fault && (fault.secretions > 0 || fault.kink > 0);
    const closed = tubeClosed(fault);
    const baseline = this.tube;
    const scale = obstructed && !closed ? obstructionMultiplier(fault!) : 1;
    const tube = baseline && scale !== 1 ? {
      linearCmH2OPerLps: baseline.linearCmH2OPerLps * scale,
      quadraticCmH2OPerLpsSquared: baseline.quadraticCmH2OPerLpsSquared * scale,
    } : baseline;
    const at = (p: number) => {
      const regional = evaluate(p);
      const cuff = coefficient ? atmosphereLeak(p, coefficient) : 0;
      return { ...regional, cuff, ett: regional.patient + cuff,
        slope: regional.slope + (coefficient ? leakSlope(p, coefficient) : 0) };
    };
    const low = Math.min(upstream, ...equilibriumPressures, coefficient ? 0 : upstream);
    const high = Math.max(upstream, ...equilibriumPressures, coefficient ? 0 : upstream);
    if (closed) {
      if (!coefficient && this.aeration.every((a) => a.closed)) {
        // No path or storage determines junction pressure. Every flow is identically zero.
        return { ...at(0), trachealPressureCmH2O: null, ett: 0, circuitPatient: 0, slope: 0 };
      }
      const ptrach = increasingRoot(low, high, (p) => { const f = at(p); return [f.ett, f.slope]; });
      return { ...at(ptrach), trachealPressureCmH2O: ptrach, ett: 0, circuitPatient: 0, slope: 0 };
    }
    if (!tube || (!tube.linearCmH2OPerLps && !tube.quadraticCmH2OPerLpsSquared)) {
      const flow = at(upstream);
      return { ...flow, trachealPressureCmH2O: upstream, circuitPatient: disconnected ? 0 : flow.ett,
        slope: disconnected ? 0 : flow.slope };
    }
    const dropSlope = (q: number) => tube.linearCmH2OPerLps + 2 * tube.quadraticCmH2OPerLpsSquared * Math.abs(q);
    const residual = (p: number): readonly [number, number] => {
        const { ett, slope } = at(p);
        return [p + ettPressureDrop(ett, tube) - upstream, 1 + dropSlope(ett) * slope];
    };
    const ptrach = increasingRoot(low, high, residual);
    this.auditRoot?.('ett', ptrach, residual);
    const flow = at(ptrach);
    return { ...flow, trachealPressureCmH2O: ptrach, circuitPatient: disconnected ? 0 : flow.ett,
      slope: disconnected ? 0 : flow.slope / (1 + dropSlope(flow.ett) * flow.slope) };
  }

  private circuitLeak(paw: number): number {
    const coefficient = this.fault?.circuitLeakCoefficient ?? 0;
    return coefficient ? atmosphereLeak(paw, coefficient) : 0;
  }

  private circuitLeakSlope(paw: number): number {
    const coefficient = this.fault?.circuitLeakCoefficient ?? 0;
    return coefficient ? leakSlope(paw, coefficient) : 0;
  }

  private get outletConductance(): number {
    return this.fault?.connected === false ? 1 / this.fault.outletResistance : 0;
  }

  private outlet(paw: number): number { return paw * this.outletConductance; }

  private outwardBranch(region: LungCompartment, volume: number, useCeiling: boolean): Branch {
    const ratio = gasVolumeRatio(region, volume);
    return {
      linear: effectiveExpiratoryResistance(region, ratio),
      quadratic: region.nonlinearExpiration?.quadraticResistanceCmH2OPerLpsSquared ?? 0,
      cap: useCeiling ? maximumExpiratoryFlow(region, ratio) : null,
    };
  }

  private atPressure(phase: RegionalPhase, pressure: number, volumes: readonly number[], stress: readonly number[],
    relaxed = this.relaxedPressures(volumes)) {
    const branches = this.regions.map((region, i) => {
      const gradient = pressure - relaxed[i] - stress[i];
      const { linear, quadratic, cap } = this.outwardBranch(region, volumes[i], usesOutwardCeiling(phase));
      if (this.aeration[i].closed) return { linear, cap: null, raw: 0, flow: 0, slope: 0 };
      if (gradient >= 0) {
        const slope = 1 / region.inspiratoryResistanceCmH2OPerLps;
        const flow = gradient * slope;
        return { linear, cap, raw: flow, flow, slope };
      }
      const raw = rohrerFlow(gradient, linear, quadratic);
      const limited = cap !== null && raw <= -cap;
      const flow = limited ? -cap : raw;
      return { linear, cap, raw, flow, slope: limited ? 0 : 1 / (linear + 2 * quadratic * Math.abs(raw)) };
    });
    const flows = branches.map(({ flow }) => flow);
    return { branches, flows, patient: sum(flows), slope: sum(branches.map((b) => b.slope)) };
  }

  inspiratoryConnectorFlowAtPressure(volumes: readonly number[], proximalPressure: number): number {
    const relaxed = this.relaxedPressures(volumes);
    const alveolar = relaxed.map((pressure, i) => pressure + this.tissue[i]);
    return this.throughTube(proximalPressure, alveolar,
      (tracheal) => this.atPressure('inspiration', tracheal, volumes, this.tissue, relaxed)).ett;
  }

  output(phase: RegionalPhase, peep: number, volumes: readonly number[], nominalFlow: number, target: number | null = null,
    tissue = this.tissue as readonly number[]): JunctionOutput {
    const source = phase === 'inspiration' ? nominalFlow : 0;
    const open = phase === 'expiration';
    let pressure = this.pressure;
    const relaxed = this.relaxedPressures(volumes);
    const alv = relaxed.map((p, i) => p + tissue[i]);
    const at = (paw: number) => this.throughTube(paw, alv, (ptrach) => this.atPressure(phase, ptrach, volumes, tissue, relaxed));
    if (this.compliance === 0) {
      const high = Math.max(peep, ...alv) + source * Math.max(...this.regions.map((r) => r.inspiratoryResistanceCmH2OPerLps)) +
        (this.tube ? ettPressureDrop(source, this.tube) : 0);
      pressure = this.equipment?.idealPressureRegulation && target !== null && phase === 'inspiration' ? target
        : this.aeration.every((a) => a.closed) ? peep
        : open && this.resistance === 0 ? peep : increasingRoot(Math.min(peep, ...alv), high, (paw) => {
        const { patient, slope } = at(paw);
        return open ? [paw - peep + this.resistance * patient, 1 + this.resistance * slope] : [patient - source, slope];
      });
    }
    const { branches, flows, patient, ett, cuff, trachealPressureCmH2O } = at(pressure);
    const active = this.equipment && this.compliance > 0;
    return {
      pressureCmH2O: pressure, flowLps: this.fault?.connected === false ? this.outlet(pressure) : ett, regionalFlowsLps: flows,
      ...(this.fault ? { lungFlowLps: patient, ettFlowLps: ett, cuffLeakFlowLps: cuff,
        circuitLeakFlowLps: this.circuitLeak(pressure), outletFlowLps: this.outlet(pressure), patientConnected: this.fault.connected } : {}),
      trachealPressureCmH2O, targetPressureCmH2O: phase === 'inspiration' ? target : null,
      sourceFlowLps: active ? this.actuators.source : phase === 'inspiration' && target !== null ? patient
        : phase === 'inspiration' && this.compensation > 0 ? this.lastSourceFlowLps : source,
      valveFlowLps: active ? peepValveFlow(this.actuators.valve, pressure, peep, this.resistance)
        : open ? this.compliance > 0 ? (pressure - peep) / this.resistance : -patient : 0,
      makeupFlowLps: active ? this.actuators.makeup : 0,
      valveOpening: active ? this.actuators.valve : undefined,
      expiration: open ? branches.map((b, i) => ({
        effectiveResistanceCmH2OPerLps: b.linear, referenceResistanceCmH2OPerLps: this.regions[i].expiratoryResistanceCmH2OPerLps,
        maximumFlowLps: b.cap, unrestrictedFlowLps: b.raw, actualFlowLps: b.flow, flowLimited: b.flow !== b.raw,
      })) : undefined,
    };
  }

  solve(phase: RegionalPhase, dt: number, peep: number, nominalL: number, volumes: readonly number[],
    control?: ControlInterval): CoupledStep | null {
    const open = phase === 'expiration';
    const valveConductance = open && this.compliance > 0 ? 1 / this.resistance : 0;
    const branches = this.regions.map((r, i) => this.outwardBranch(r, volumes[i], usesOutwardCeiling(phase)));
    const conductance = sum(this.regions.map((r, i) => this.aeration[i].closed ? 0 :
      1 / Math.min(r.inspiratoryResistanceCmH2OPerLps, branches[i].linear)));
    const extraSlope = this.outletConductance + this.circuitLeakSlope(this.pressure) +
      (this.fault?.cuffLeakCoefficient ? leakSlope(this.pressure, this.fault.cuffLeakCoefficient) : 0);
    const stiffCircuit = this.compliance > 0 && dt * (conductance + valveConductance + extraSlope) / this.compliance > 1.95;
    const theta = stiffCircuit ? 1 : 0.5;
    const h = theta * dt;
    // The drive is a prescribed pressure at the implicit stage, independent of trial flow.
    const pleuralAtStage = this.pleural(volumes, this.elapsedSeconds + h);
    const parameters = this.regions.map((region, i) => {
      const volume = volumes[i];
      const outward = branches[i];
      const ve = region.viscoelasticity;
      const volumeExponent = region.nonlinearExpiration?.resistanceVolumeExponent ?? 0;
      const stress = ve?.enabled ? relaxTissue(this.tissue[i], 0, ve.relaxationTimeSeconds, 0, h) : 0;
      const gain = ve?.enabled ? relaxTissue(0, ve.stiffnessCmH2OPerL, ve.relaxationTimeSeconds, 1, h) : 0;
      const offset = pleuralOffset(region, this.thorax);
      const staticPressure = this.recoil(volume, i) + stress + offset;
      const bound = this.volumeFloor(i);
      const low = (bound - volume) / dt;
      const stageVolume = (flow: number) => flow <= 0 ? (1 - theta) * volume + theta * bound + h * (flow - low) : volume + h * flow;
      const ceiling = (flow: number) => maximumExpiratoryFlow(region, gasVolumeRatio(region, stageVolume(flow)));
      let cap = -Infinity;
      if (outward.cap !== null) {
        const exponent = region.nonlinearExpiration!.flowLimitVolumeExponent;
        cap = -ceiling(low)!;
        if (cap >= low) {
          cap = increasingRoot(low, 0, (flow) => {
            const limit = ceiling(flow)!;
            return [flow + limit, 1 + h * limit * exponent / (region.baselineGasVolumeL + stageVolume(flow))];
          });
        }
      }
      return { outward, gain, staticPressure, stress, offset, low, cap, stageVolume, volumeExponent };
    });
    const atFixedPleural = (ptrach: number, pleural: number) => {
      const paw = ptrach - pleural;
      let patient = 0;
      let slope = 0;
      let valid = true;
      const flows = parameters.map(({ outward, gain, staticPressure, stress, offset, low, cap, stageVolume, volumeExponent }, i) => {
        if (this.aeration[i].closed) return 0;
        const region = this.regions[i];
        // At q = 0 the stage volume is unchanged and the old tissue stress has only relaxed.
        // The residual's sign there brackets the root on one side of the directional kink.
        const inward = paw >= staticPressure;
        const linear = inward ? region.inspiratoryResistanceCmH2OPerLps : outward.linear;
        const quadratic = inward ? 0 : outward.quadratic;
        const exponent = inward ? 0 : volumeExponent;
        const high = inward ? (paw - staticPressure) / (linear + gain) : 0;
        const floor = inward ? 0 : Math.max(low, cap);
        const residual = (flow: number): readonly [number, number] => {
          if (flow === 0) return [staticPressure - paw, h / this.lungCompliance(volumes[i], i) + linear + gain];
          const atVolume = stageVolume(flow);
          const resistance = exponent ? effectiveExpiratoryResistance(region, gasVolumeRatio(region, atVolume)) : linear;
          const scale = resistance / region.expiratoryResistanceCmH2OPerLps;
          const derivative = exponent && scale > 0.4 && scale < 4
            ? -exponent * resistance / (region.baselineGasVolumeL + atVolume) : 0;
          return [this.recoil(atVolume, i) + stress + offset + (resistance + gain + quadratic * Math.abs(flow)) * flow - paw,
            h / this.lungCompliance(atVolume, i) + resistance + gain + 2 * quadratic * Math.abs(flow) + h * flow * derivative];
        };
        const floorResidual = inward ? 0 : residual(floor)[0];
        if (!inward && floorResidual >= 0) {
          if (floor === low && cap < low && floorResidual > 1e-10) valid = false;
          patient += floor;
          return floor;
        }
        const q = !exponent && !region.nonlinearCompliance?.enabled && quadratic === 0
          ? (paw - staticPressure) / (linear + gain + h / this.lungCompliance(volumes[i], i))
          : increasingRoot(floor, high, residual);
        const [difference, derivative] = residual(q);
        this.auditRoot?.('branch', q, residual);
        if (Math.abs(difference) > 1e-8 || derivative <= 0) valid = false;
        patient += q;
        slope += derivative > 0 ? 1 / derivative : 0;
        return q;
      });
      return { patient, flows, slope, valid };
    };
    const regionalAt = (ptrach: number) => {
      if (!this.thorax?.enabled) return atFixedPleural(ptrach, 0);
      const ccw = this.thorax.chestWallComplianceLPerCmH2O;
      const pleural = pleuralRoot(pleuralAtStage, ccw, (p) => {
        const { patient, slope } = atFixedPleural(ptrach, p);
        return { deltaL: h * patient, compliance: h * slope };
      }, this.auditRoot ? (value, residual) => this.auditRoot?.('pleural', value, residual) : undefined);
      const result = atFixedPleural(ptrach, pleural);
      return { ...result, slope: result.slope / (1 + h * result.slope / ccw) };
    };
    const fixed = parameters.map((part) => part.staticPressure + pleuralAtStage);
    const at = (paw: number) => this.throughTube(paw, fixed, regionalAt);
    const zeroLow = Math.min(peep, ...fixed);
    const requestedFlow = nominalL / dt;
    const zeroHigh = Math.max(peep, ...parameters.map((p, i) =>
      this.recoil(volumes[i] + h * requestedFlow, i) + p.stress + p.offset + pleuralAtStage +
      (this.thorax?.enabled ? h * requestedFlow / this.thorax.chestWallComplianceLPerCmH2O : 0) +
      requestedFlow * (this.regions[i].inspiratoryResistanceCmH2OPerLps + p.gain))) +
      (this.tube ? ettPressureDrop(requestedFlow, this.tube) : 0);
    const prescribed = () => increasingRoot(zeroLow, zeroHigh, (paw) => {
      const { patient, slope } = at(paw);
      return [patient - nominalL / dt, slope];
    });
    let sourceL = nominalL;
    let makeupL = 0;
    let valve = (paw: number) => valveConductance * (paw - peep);
    let actuators: ActuatorState | undefined;
    let stage: number;
    const ideal = control && this.equipment?.idealPressureRegulation && this.compliance === 0 && phase === 'inspiration'
      ? targetPressure(control.settings, control.elapsed + h) : null;
    if (this.compliance === 0) {
      stage = ideal ?? (this.aeration.every((a) => a.closed) ? peep : open ? this.resistance === 0 ? peep : increasingRoot(zeroLow, zeroHigh, (paw) => {
        const { patient, slope } = at(paw);
        return [paw - peep + this.resistance * patient, 1 + this.resistance * slope];
      }) : prescribed());
    } else {
      if (phase === 'inspiration' && this.compensation > 0 && control?.settings.ventilation?.mode !== 'PCV' &&
          this.fault?.connected !== false && !tubeClosed(this.fault) && this.aeration.some((a) => !a.closed)) {
        const target = prescribed();
        const requested = nominalL + this.compliance * (target - this.pressure) / theta;
        sourceL = Math.max(0, Math.min(nominalL + dt * this.compensation, requested));
      }
      if (this.equipment && control) {
        const patientFlow = phase === 'inspiration' && control.settings.ventilation?.mode === 'PCV'
          ? this.output(phase, peep, volumes, 0).flowLps : 0;
        const actual = planActuation(this.equipment, this.actuators, phase, control.settings, control.elapsed, dt,
          this.pressure, patientFlow, sourceL);
        actuators = actual.end;
        sourceL = dt * actual.mean.source;
        makeupL = dt * actual.mean.makeup;
        valve = (paw) => peepValveFlow(actual.mean.valve, paw, peep, this.resistance);
      }
      const low = (1 - theta) * this.pressure - theta * this.circuitGasAtAtmosphereL / this.compliance;
      const high = Math.max(zeroHigh, this.pressure + theta * (sourceL + makeupL) / this.compliance, low);
      const evaluate = (paw: number): readonly [number, number] => {
        // Volume residual [L], with storage derivative C/θ [L/cmH₂O].
        const { circuitPatient, slope } = at(paw);
        const slopeValve = actuators ? paw > peep ? valve(peep + 1) : 0 : valveConductance;
        return [this.compliance * (paw - this.pressure) / theta + dt *
          (circuitPatient + valve(paw) + this.circuitLeak(paw) + this.outlet(paw)) - sourceL - makeupL,
          this.compliance / theta + dt * (slope + slopeValve + this.circuitLeakSlope(paw) + this.outletConductance)];
      };
      if (evaluate(low)[0] > 1e-12 || evaluate(high)[0] < -1e-12) return null;
      stage = increasingRoot(low, high, evaluate);
      this.auditRoot?.('circuit', stage, evaluate);
      if (Math.abs(evaluate(stage)[0]) > 1e-10) return null;
    }
    const solution = at(stage);
    if (solution.trachealPressureCmH2O !== null) this.auditRoot?.('coupled', solution.trachealPressureCmH2O, (p) => {
      const { patient, slope } = regionalAt(p);
      return [patient, slope];
    });
    if (!solution.valid) return null;
    const changes = solution.flows.map((q) => dt * q);
    if (ideal !== null) sourceL = sum(changes);
    const tissuePressureCmH2O = this.regions.map((region, i) => {
      const ve = region.viscoelasticity;
      return ve?.enabled ? relaxTissue(this.tissue[i], ve.stiffnessCmH2OPerL, ve.relaxationTimeSeconds, solution.flows[i], dt) : 0;
    });
    const circuitPressureCmH2O = this.compliance === 0 ? ideal === null ? 0 : targetPressure(control!.settings, control!.elapsed + dt)!
      : (stage - (1 - theta) * this.pressure) / theta;
    const storedAfterL = this.circuitGasAtAtmosphereL + this.compliance * circuitPressureCmH2O;
    if (!tissuePressureCmH2O.every(Number.isFinite) || !Number.isFinite(circuitPressureCmH2O) ||
        !Number.isFinite(storedAfterL) || storedAfterL < 0 || (!this.compliance && circuitPressureCmH2O < 0) ||
        changes.some((change, i) => volumes[i] + change < this.volumeFloor(i) - (this.thoracicEnabled ? 1e-14 : 0))) return null;
    const circuit = this.compliance > 0 ? {
      sourceL, ...(actuators ? { makeupL } : {}), valveL: open || actuators ? dt * valve(stage) : 0, storedBeforeL: this.storage,
      storedAfterL,
      ...(this.fault && isFaulted(this.fault) ? { faultPaths: { ettL: dt * solution.ett, cuffL: dt * solution.cuff,
        circuitLeakL: dt * this.circuitLeak(stage), outletL: dt * this.outlet(stage), connected: this.fault.connected } } : {}),
    } : undefined;
    if (!circuit && !open && Math.abs(sum(changes) - sourceL) > 1e-10) return null;
    if (circuit && dt > MIN_STEP_SECONDS && this.reverses(phase, peep, dt, volumes, changes, stage, circuitPressureCmH2O, tissuePressureCmH2O,
      'faultPaths' in circuit ? circuit.faultPaths : undefined)) return null;
    const aeration = Number.isFinite(this.aerationStepSeconds)
      ? this.advanceAeration(phase, dt, peep, volumes, changes, tissuePressureCmH2O, circuitPressureCmH2O,
        solution.trachealPressureCmH2O, theta, nominalL / dt, control) : undefined;
    if (aeration === null) return null;
    return { changes, circuit, circuitPressureCmH2O, tissuePressureCmH2O, sourceL, actuators, aeration,
      ...(this.pleuralDrive && { drivePressureCmH2O: this.pleuralDrive(this.elapsedSeconds + dt) }),
      trachealPressureCmH2O: this.thoracicEnabled ? solution.trachealPressureCmH2O ?? undefined : undefined };
  }

  private advanceAeration(phase: RegionalPhase, dt: number, peep: number, before: readonly number[], changes: readonly number[],
    endStress: readonly number[], endPaw: number, stageTrach: number | null, theta: number, nominalFlow: number,
    control?: ControlInterval): AerationState[] | null {
    const after = before.map((v, i) => v + changes[i]);
    const stage = before.map((v, i) => v + theta * changes[i]);
    const tracheal = (paw: number, volumes: readonly number[], stress: readonly number[], offset: number) => {
      const relaxed = this.relaxedPressures(volumes, this.elapsedSeconds + offset);
      return this.throughTube(paw, relaxed.map((p, i) => p + stress[i]),
        (ptrach) => this.atPressure(phase, ptrach, volumes, stress, relaxed)).trachealPressureCmH2O;
    };
    const trachAt = (paw: number, volumes: readonly number[], stress: readonly number[], offset: number) => {
      if (this.compliance) return tracheal(paw, volumes, stress, offset);
      const target = control ? targetPressure(control.settings, control.elapsed + offset) : null;
      return this.output(phase, peep, volumes, nominalFlow, target, stress).trachealPressureCmH2O ?? null;
    };
    const pressureBefore = trachAt(this.pressure, before, this.tissue, 0);
    const pressureAfter = trachAt(endPaw, after, endStress, dt);
    const plBefore = this.pleural(before);
    const plAfter = this.pleural(after, this.elapsedSeconds + dt);
    const plStage = this.pleural(stage, this.elapsedSeconds + theta * dt);
    const resolveToSeconds = 1e-5;
    let refine = false;
    const next = this.aeration.map((a, i) => {
      const region = this.regions[i];
      const { airwayClosure: closure, recruitment, viscoelasticity: ve } = region;
      const state = { ...a };
      if (closure?.enabled && !closure.fixedClosed && pressureBefore !== null && stageTrach !== null && pressureAfter !== null) {
        const offset = pleuralOffset(region, this.thorax);
        const exposed = (tm: number) => a.closed ? tm > closure.openingPressureCmH2O : tm < closure.closingPressureCmH2O;
        const start = exposed(pressureBefore - plBefore - offset);
        const middle = exposed(stageTrach - plStage - offset);
        const end = exposed(pressureAfter - plAfter - offset);
        if (start !== middle || middle !== end) refine = true;
        const required = a.closed ? closure.openingExposureSeconds : closure.closingExposureSeconds;
        const prior = a.closed ? a.openingExposure : a.closingExposure;
        const exposure = middle ? prior + dt : 0;
        if (exposure >= required - 1e-12) {
          if (exposure > required + resolveToSeconds) refine = true;
          state.closed = !a.closed;
          state.openingExposure = state.closingExposure = 0;
        } else if (a.closed) state.openingExposure = end ? exposure : 0;
        else state.closingExposure = end ? exposure : 0;
      } else if (closure?.enabled) state.openingExposure = state.closingExposure = 0;
      if (recruitment?.enabled && !a.closed && !tubeClosed(this.fault)) {
        const classify = (p: number) => p > recruitment.openingPressureCmH2O ? 1
          : p < recruitment.closingPressureCmH2O ? -1 : 0;
        const stress = ve?.enabled ? relaxTissue(this.tissue[i], ve.stiffnessCmH2OPerL,
          ve.relaxationTimeSeconds, changes[i] / dt, theta * dt) : 0;
        const startPressure = this.recoil(before[i], i) + this.tissue[i];
        const middlePressure = this.recoil(stage[i], i) + stress;
        const endPressure = this.recoil(after[i], i) + endStress[i];
        const start = classify(startPressure);
        const middle = classify(middlePressure);
        const end = classify(endPressure);
        // Recoil and recruitment can pin pressure near a threshold in any phase.
        // Use the midpoint regime when the sampled pressure span is at most 0.001 cmH₂O.
        const pressureSpan = Math.max(startPressure, middlePressure, endPressure) -
          Math.min(startPressure, middlePressure, endPressure);
        if ((start !== middle || middle !== end) && pressureSpan > 0.001) refine = true;
        if (middle) {
          state.fraction = approachRecruitment(a.fraction, middle > 0 ? 1 : recruitment.minimumFraction, dt,
            middle > 0 ? recruitment.openingTimeSeconds : recruitment.closingTimeSeconds);
          const endpoint = (fraction: number) => this.recoil(after[i], i, fraction) + endStress[i];
          if (end === middle && classify(endpoint(state.fraction)) !== middle) {
            // Stop the update at the threshold reached by recruitment itself.
            let inside = a.fraction;
            let outside = state.fraction;
            for (let n = 0; n < 36; n++) {
              const mid = (inside + outside) / 2;
              if (classify(endpoint(mid)) === middle) inside = mid;
              else outside = mid;
            }
            state.fraction = outside;
          }
          const delta = state.fraction - a.fraction;
          state.recruited += Math.max(0, delta);
          state.derecruited += Math.max(0, -delta);
        }
      }
      return state;
    });
    return refine && dt > resolveToSeconds ? null : next;
  }

  restore(state: DynamicState, sourceFlow: number, elapsed: number, eventCount: number): void {
    this.pressure = state.circuitPressureCmH2O;
    this.tissue = [...state.tissuePressureCmH2O];
    if (state.actuators) this.actuators = { ...state.actuators };
    if (state.aeration) this.aeration = state.aeration.map((a) => ({ ...a }));
    this.trachealPressure = state.trachealPressureCmH2O;
    this.lastSourceFlowLps = sourceFlow;
    this.elapsedSeconds = elapsed;
    this.patencyEvents.length = eventCount;
  }

  private reverses(phase: RegionalPhase, peep: number, dt: number, volumes: readonly number[], changes: readonly number[],
    stagePressure: number, endPressure: number, endStress: readonly number[], paths?: CircuitTransfer['faultPaths']): boolean {
    const at = (paw: number, volume: readonly number[], stress: readonly number[], elapsed: number) => this.throughTube(
      paw, this.relaxedPressures(volume, elapsed).map((p, i) => p + stress[i]),
      (ptrach) => this.atPressure(phase, ptrach, volume, stress));
    const before = at(this.pressure, volumes, this.tissue, this.elapsedSeconds);
    const after = at(endPressure, volumes.map((v, i) => v + changes[i]), endStress, this.elapsedSeconds + dt);
    const reversal = (a: number, b: number, mean: number) =>
      [[a, b], [a, mean], [mean, b]].some(([x, y]) => x * y < 0 && dt * Math.min(Math.abs(x), Math.abs(y)) > REVERSAL_VOLUME_L);
    return reversal(before.patient, after.patient, sum(changes) / dt) ||
      (!!paths && (reversal(before.ett, after.ett, paths.ettL / dt) ||
        reversal(before.cuff, after.cuff, paths.cuffL / dt) ||
        reversal(this.circuitLeak(this.pressure), this.circuitLeak(endPressure), paths.circuitLeakL / dt) ||
        reversal(this.outlet(this.pressure), this.outlet(endPressure), paths.outletL / dt))) ||
      before.flows.some((q, i) => reversal(q, after.flows[i], changes[i] / dt)) ||
      (!this.equipment && phase === 'expiration' && reversal((this.pressure - peep) / this.resistance,
        (endPressure - peep) / this.resistance, (stagePressure - peep) / this.resistance));
  }

  accept(step: CoupledStep, dt: number): void {
    this.pressure = step.circuitPressureCmH2O;
    this.tissue = [...step.tissuePressureCmH2O];
    this.lastSourceFlowLps = step.sourceL / dt;
    if (step.actuators) this.actuators = { ...step.actuators };
    this.trachealPressure = step.trachealPressureCmH2O;
    if (this.thoracicEnabled) this.elapsedSeconds += dt;
    if (step.aeration) this.aeration = step.aeration.map((a, i) => {
      if (a.closed !== this.aeration[i].closed) this.patencyEvents.push({ region: i, closed: a.closed, time: this.elapsedSeconds });
      return { ...a };
    });
  }
}
