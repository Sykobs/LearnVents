import type { GasExchangeConfiguration, LungCompartment, VentilatorSettings } from '../domain';
import { CO2_CONVERSION, validateGasExchangeConfiguration, type RegionalGasSample } from './gasExchange';
import { MechanicsNumericalError, ParallelMechanics, predictRegionalMechanics, runRegionalBreath, sum, validateCompartments, type RegionalPhase } from './parallelMechanics';
import { calculateBreathTiming } from './volumeControl';
import type { CircuitTransfer } from './coupledDynamics';

export interface Packet {
  volumeL: number;
  content: number;
  expiration: number;
}

interface TransportOnly {
  freshPressureMmHg: number;
}

/** Packets are ordered from sensor to alveoli. Each crossing preserves volume and tracer mass. */
class SharedDeadSpace {
  packets: Packet[];

  constructor(volumeL: number, concentration: number) {
    this.packets = volumeL > 0 ? [{ volumeL, content: volumeL * concentration, expiration: -1 }] : [];
  }

  move(incoming: Packet, inspiratory: boolean): { content: number; alveolarVolumeL: number } {
    if (inspiratory) this.packets.unshift(incoming);
    else this.packets.push(incoming);
    let remaining = incoming.volumeL;
    let content = 0;
    let alveolarVolumeL = 0;
    while (remaining > 0 && this.packets.length) {
      const packet = inspiratory ? this.packets.at(-1)! : this.packets[0];
      const volume = Math.min(packet.volumeL, remaining);
      if (!inspiratory && incoming.expiration >= 0 && packet.expiration === incoming.expiration) alveolarVolumeL += volume;
      const portion = packet.content * (volume / packet.volumeL);
      content += portion;
      remaining -= volume;
      if (volume === packet.volumeL) {
        if (inspiratory) this.packets.pop();
        else this.packets.shift();
      } else {
        packet.volumeL -= volume;
        packet.content -= portion;
      }
    }
    return { content, alveolarVolumeL };
  }
}

/** Pressure-volume tracer storage. Exchange, advection and dead space all conserve content. */
export class ParallelGas {
  private systemicContent: number;
  private regionalContent: number[];
  private deadSpace: SharedDeadSpace;
  private expiration = 0;
  private eliminatedContent = 0;
  private producedContent = 0;
  private emittedByPath = { valve: 0, circuitLeak: 0, cuff: 0, ventilatorOutlet: 0, patientOutlet: 0 };
  private circuitContent: number;
  private circuitStoredL: number;
  private readonly conductanceLps: number[];
  private productionEnabled = true;

  constructor(
    readonly regions: readonly LungCompartment[],
    readonly configuration: GasExchangeConfiguration,
    readonly totalConductanceLpm: number,
    volumesL: readonly number[],
    systemicCo2MmHg = configuration.initialAlveolarCo2MmHg,
    regionalCo2MmHg: readonly number[] = regions.map(() => systemicCo2MmHg),
    circuitStoredL = 0,
  ) {
    validateGasExchangeConfiguration(configuration);
    validateCompartments(regions);
    if (volumesL.length !== regions.length || regionalCo2MmHg.length !== regions.length ||
        volumesL.some((volume, i) => !Number.isFinite(volume) || volume + regions[i].baselineGasVolumeL <= 0) ||
        [systemicCo2MmHg, ...regionalCo2MmHg, circuitStoredL].some((value) => !Number.isFinite(value) || value < 0)) {
      throw new RangeError('CO₂ reservoirs require positive gas volumes and finite nonnegative pressures.');
    }
    const weights = sum(regions.map((region) => region.perfusionWeight));
    if (!Number.isFinite(weights) || weights <= 0 || !Number.isFinite(totalConductanceLpm) || totalConductanceLpm <= 0) {
      throw new RangeError('Gas exchange requires positive total perfusion and conductance.');
    }
    this.conductanceLps = regions.map((region) => totalConductanceLpm / 60 * region.perfusionWeight / weights);
    this.systemicContent = configuration.co2DistributionVolumeL * systemicCo2MmHg;
    this.regionalContent = regionalCo2MmHg.map((co2, i) => co2 * (regions[i].baselineGasVolumeL + volumesL[i]));
    this.deadSpace = new SharedDeadSpace(configuration.deadSpaceL, systemicCo2MmHg);
    this.circuitStoredL = circuitStoredL;
    this.circuitContent = circuitStoredL * systemicCo2MmHg;
  }

  forecastState() {
    return { configuration: this.configuration, conductance: this.totalConductanceLpm,
      systemicCo2MmHg: this.systemicCo2MmHg, circuitStoredL: this.circuitStoredL, transport: this.transportState() };
  }

  transportState() {
    return { regional: [...this.regionalContent], circuit: this.circuitContent, packets: this.deadSpaceProfile() };
  }

  restoreTransport(state: ReturnType<ParallelGas['transportState']>): void {
    this.regionalContent = [...state.regional];
    this.circuitContent = state.circuit;
    this.deadSpace.packets = state.packets.map((packet) => ({ ...packet, expiration: -1 }));
  }

  get systemicCo2MmHg(): number {
    return this.systemicContent / this.configuration.co2DistributionVolumeL;
  }

  regionalCo2MmHg(volumesL: readonly number[]): number[] {
    return volumesL.map((volume, i) => this.regionalContent[i] / (this.regions[i].baselineGasVolumeL + volume));
  }

  regionalContentAt(index: number): number { return this.regionalContent[index]; }

  addRegionalContent(index: number, amount: number): void { this.regionalContent[index] += amount; }

  inventory() {
    return {
      systemic: this.systemicContent, regional: [...this.regionalContent],
      deadSpace: sum(this.deadSpace.packets.map((packet) => packet.content)),
      circuit: this.circuitContent,
      eliminated: this.eliminatedContent, produced: this.producedContent, emittedByPath: { ...this.emittedByPath },
    };
  }

  deadSpaceMeanCo2MmHg(): number {
    const volume = this.configuration.deadSpaceL;
    return volume > 0 ? sum(this.deadSpace.packets.map((packet) => packet.content)) / volume : 0;
  }

  deadSpaceProfile(): readonly Packet[] { return this.deadSpace.packets.map((packet) => ({ ...packet })); }

  /** Volume-normalized L1 distance between ordered profiles, independent of packet partitioning. */
  deadSpaceDistance(previous: readonly Packet[], maximum = false): number {
    const current = this.deadSpace.packets;
    if (current.length === 0 && previous.length === 0) return 0;
    let a = 0, b = 0, usedA = 0, usedB = 0, difference = 0;
    while (a < current.length && b < previous.length) {
      const one = current[a], two = previous[b];
      const volume = Math.min(one.volumeL - usedA, two.volumeL - usedB);
      const local = Math.abs(one.content / one.volumeL - two.content / two.volumeL);
      if (maximum) {
        if (volume > 1e-15) difference = Math.max(difference, local);
      } else difference += volume * local;
      usedA += volume;
      usedB += volume;
      if (usedA >= one.volumeL - 1e-15) { a++; usedA = 0; }
      if (usedB >= two.volumeL - 1e-15) { b++; usedB = 0; }
    }
    return maximum ? difference : difference / this.configuration.deadSpaceL;
  }

  /** The homogeneous tracer response uses the same ordered reservoirs without metabolic production. */
  uniformPerturbation(volumes: readonly number[]): ParallelGas {
    const copy = new ParallelGas(this.regions, this.configuration, this.totalConductanceLpm, volumes, 1,
      undefined, this.circuitStoredL);
    copy.productionEnabled = false;
    copy.deadSpace.packets = this.deadSpace.packets.map(({ volumeL }) => ({ volumeL, content: volumeL, expiration: -1 }));
    copy.circuitContent = this.circuitStoredL;
    return copy;
  }

  maximumConcentrationMmHg(volumes: readonly number[]): number {
    return Math.max(this.systemicCo2MmHg, ...this.regionalCo2MmHg(volumes), this.circuitCo2MmHg,
      ...this.deadSpace.packets.map(({ volumeL, content }) => content / volumeL));
  }

  get circuitCo2MmHg(): number { return this.circuitStoredL > 0 ? this.circuitContent / this.circuitStoredL : 0; }

  copyAtVolumes(previous: readonly number[], next: readonly number[], circuitStoredL = this.circuitStoredL): ParallelGas {
    const copy = new ParallelGas(this.regions, this.configuration, this.totalConductanceLpm, next,
      this.systemicCo2MmHg, this.regionalCo2MmHg(previous), circuitStoredL);
    copy.deadSpace.packets = this.deadSpace.packets.map((packet) => ({ ...packet, expiration: -1 }));
    copy.circuitContent = this.circuitCo2MmHg * circuitStoredL;
    return copy;
  }

  beginExpiration(): void { this.expiration++; }

  step(phase: RegionalPhase, dt: number, before: readonly number[], change: readonly number[], circuit?: CircuitTransfer,
    transportOnly?: TransportOnly): RegionalGasSample {
    const eliminatedBefore = this.eliminatedContent;
    const halfProduction = this.productionEnabled && !transportOnly ? CO2_CONVERSION * this.configuration.co2ProductionMlPerMin * dt / 120 : 0;
    this.systemicContent += halfProduction;
    this.producedContent += 2 * halfProduction;
    if (!transportOnly) this.exchange(before, dt / 2, false);

    const pressure = this.regionalCo2MmHg(before);
    const regionalBeforeAdvection = sum(this.regionalContent);
    let reinspiredCo2MmHgL = 0;
    let outgoingContent = 0;
    let totalIn = 0;
    let totalOut = 0;
    for (let i = 0; i < change.length; i++) {
      if (change[i] > 0) totalIn += change[i];
      else {
        const removed = -change[i] * pressure[i];
        this.regionalContent[i] -= removed;
        totalOut -= change[i];
        outgoingContent += removed;
      }
    }
    const closed = phase === 'inspiratory-hold' || phase === 'expiratory-hold';
    const external = closed && !circuit ? 0 : totalIn - totalOut;
    let expiredAlveolarVolumeL = 0;
    let sensorCo2MmHg = 0;
    let sensorExpiredAlveolarVolumeL: number | undefined;
    if (circuit?.faultPaths) {
      const fault = circuit.faultPaths;
      const airwayOut = Math.max(0, -external);
      const airwayIn = Math.max(0, external);
      const content = airwayOut > 0 ? outgoingContent * (airwayOut / totalOut) : 0;
      const airway = airwayOut > 0 ? this.deadSpace.move({
        volumeL: airwayOut, content, expiration: phase === 'expiration' ? this.expiration : -1,
      }, false) : { content: 0, alveolarVolumeL: 0 };
      outgoingContent -= content;
      const ettIn = Math.max(0, fault.ettL);
      const ettOut = Math.max(0, -fault.ettL);
      const cuffOut = Math.max(0, fault.cuffL);
      // The shared packet buffer starts distal to the cuff. The junction mixes before gas exits
      // through the cuff or ETT. The proximal sensor samples the ETT stream when connected.
      const targetVolume = airwayIn + ettOut + cuffOut;
      if (Math.abs(targetVolume - (airwayOut + ettIn + Math.max(0, -fault.cuffL))) > 2e-10) {
        throw new RangeError('Tracheal gas transfer does not conserve volume.');
      }
      const circuitIntoEtt = ettIn > 0 ? this.moveCircuit(circuit, fault.connected ? ettIn : 0, 0) : 0;
      const mixed = targetVolume > 0 ? (airway.content + circuitIntoEtt) / targetVolume : 0;
      const fromEtt = mixed * ettOut;
      if (!ettIn) this.moveCircuit(circuit, fault.connected ? -ettOut : 0, fault.connected ? fromEtt : 0);
      this.emit('cuff', mixed * cuffOut);
      if (!fault.connected) this.emit('patientOutlet', fromEtt);
      if (airwayIn > 0) {
        reinspiredCo2MmHgL = this.deadSpace.move({ volumeL: airwayIn, content: mixed * airwayIn, expiration: -1 }, true).content;
        outgoingContent += reinspiredCo2MmHgL;
      }
      expiredAlveolarVolumeL = airway.alveolarVolumeL;
      sensorExpiredAlveolarVolumeL = fault.connected && targetVolume > 0 ? airway.alveolarVolumeL * ettOut / targetVolume : 0;
      sensorCo2MmHg = fault.connected && ettOut > 0 ? mixed : 0;
    } else if (external > 1e-12) {
      const incoming = circuit ? this.moveCircuit(circuit, external, 0, transportOnly?.freshPressureMmHg) : 0;
      reinspiredCo2MmHgL = this.deadSpace.move({ volumeL: external, content: incoming, expiration: -1 }, true).content;
      outgoingContent += reinspiredCo2MmHgL;
    } else if (external < -1e-12) {
      const content = outgoingContent * (-external / totalOut);
      const emitted = this.deadSpace.move({ volumeL: -external, content, expiration: phase === 'expiration' ? this.expiration : -1 }, false);
      if (circuit) this.moveCircuit(circuit, external, emitted.content, transportOnly?.freshPressureMmHg);
      else this.emit('patientOutlet', emitted.content);
      outgoingContent -= content;
      if (phase === 'expiration') expiredAlveolarVolumeL = emitted.alveolarVolumeL;
      sensorCo2MmHg = emitted.content / -external;
    } else if (circuit) {
      this.moveCircuit(circuit, 0, 0, transportOnly?.freshPressureMmHg);
    }
    if (totalIn > 0) {
      const mixed = outgoingContent / totalIn;
      for (let i = 0; i < change.length; i++) {
        if (change[i] > 0) this.regionalContent[i] += change[i] * mixed;
      }
    } else if (Math.abs(external) <= 1e-12 && outgoingContent > 0) {
      // Retain round-off-sized unmatched outflow in the original reservoirs.
      for (let i = 0; i < change.length; i++) this.regionalContent[i] -= change[i] * pressure[i];
    }
    const netPulmonaryAdvectiveClearanceMmHgL = regionalBeforeAdvection - sum(this.regionalContent);
    this.systemicContent += halfProduction;
    if (!transportOnly) this.exchange(before.map((volume, i) => volume + change[i]), dt / 2, true);
    return { systemicCo2MmHg: this.systemicCo2MmHg, expiredAlveolarVolumeL, sensorCo2MmHg,
      sensorExpiredAlveolarVolumeL, sensorConnected: circuit?.faultPaths?.connected,
      emittedCo2MmHgL: this.eliminatedContent - eliminatedBefore, reinspiredCo2MmHgL, netPulmonaryAdvectiveClearanceMmHgL };
  }

  private emit(path: keyof ParallelGas['emittedByPath'], mass: number): void {
    this.emittedByPath[path] += mass;
    this.eliminatedContent += mass;
  }

  private moveCircuit(transfer: CircuitTransfer, intoPatientL: number, fromPatientContent: number, freshPressureMmHg = 0): number {
    const { sourceL, valveL, storedBeforeL, storedAfterL, faultPaths } = transfer;
    const leak = faultPaths?.circuitLeakL ?? 0;
    const outlet = faultPaths?.outletL ?? 0;
    const mixedL = storedBeforeL + sourceL + (transfer.makeupL ?? 0) + Math.max(0, -valveL) +
      Math.max(0, -intoPatientL) + Math.max(0, -leak) + Math.max(0, -outlet);
    const patientOutL = Math.max(0, intoPatientL);
    const valveOutL = Math.max(0, valveL);
    const leakOutL = Math.max(0, leak);
    const outletOutL = Math.max(0, outlet);
    if (Math.abs(this.circuitStoredL - storedBeforeL) > 2e-10 ||
        Math.abs(mixedL - patientOutL - valveOutL - leakOutL - outletOutL - storedAfterL) > 2e-10) {
      throw new RangeError('Circuit gas transfer does not conserve the stored volume.');
    }
    const content = this.circuitContent + fromPatientContent +
      freshPressureMmHg * (sourceL + (transfer.makeupL ?? 0) + Math.max(0, -valveL));
    const co2 = mixedL > 0 ? content / mixedL : 0;
    const toPatient = co2 * patientOutL;
    const toValve = co2 * valveOutL;
    this.circuitContent = content - toPatient - toValve - co2 * (leakOutL + outletOutL);
    if (this.circuitContent < 0 && this.circuitContent > -1e-12) this.circuitContent = 0;
    if (!Number.isFinite(this.circuitContent) || this.circuitContent < 0) throw new RangeError('Circuit tracer content left its supported domain.');
    this.emit('valve', toValve);
    this.emit('circuitLeak', co2 * leakOutL);
    this.emit('ventilatorOutlet', co2 * outletOutL);
    this.circuitStoredL = storedAfterL;
    return toPatient;
  }

  private exchange(volumes: readonly number[], dt: number, reverse: boolean): void {
    const systemicVolume = this.configuration.co2DistributionVolumeL;
    for (let n = 0; n < volumes.length; n++) {
      const i = reverse ? volumes.length - 1 - n : n;
      const regionalVolume = this.regions[i].baselineGasVolumeL + volumes[i];
      const capacity = 1 / systemicVolume + 1 / regionalVolume;
      const gradient = this.systemicCo2MmHg - this.regionalContent[i] / regionalVolume;
      const transferred = gradient * -Math.expm1(-this.conductanceLps[i] * dt * capacity) / capacity;
      this.systemicContent -= transferred;
      this.regionalContent[i] += transferred;
    }
  }
}

export interface GasPredictionOptions {
  stepSeconds?: number;
  pressureToleranceMmHg?: number;
  maximumSeconds?: number;
  periodicErrorToleranceMmHg?: number;
}

export function periodicTracerErrorBound(delta: number, contraction: number, blockCycles: number): number {
  return contraction >= 0 && contraction < 1 ? blockCycles * delta / (1 - contraction) : Infinity;
}

export function predictRegionalGas(
  gas: ParallelGas, currentVolumes: readonly number[], settings: VentilatorSettings,
  mechanics: ReturnType<typeof predictRegionalMechanics>, options: GasPredictionOptions = {},
) {
  const { stepSeconds = mechanics.thoracicEnabled ? mechanics.stepSeconds : mechanics.equipment ? 0.02 : 0.04,
    pressureToleranceMmHg = 0.001, maximumSeconds = 3_600,
    periodicErrorToleranceMmHg = mechanics.thoracicEnabled ? 0.25 : Infinity } = options;
  if ([stepSeconds, pressureToleranceMmHg, maximumSeconds].some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError('Gas prediction settings must be finite and positive.');
  }
  if (!(periodicErrorToleranceMmHg > 0)) throw new RangeError('Periodic tracer error tolerance must be positive.');
  const periodic = mechanics.converged && (!mechanics.thoracicEnabled || stepSeconds !== mechanics.stepSeconds)
    ? predictRegionalMechanics(gas.regions, mechanics.endExpiratoryVolumesL, settings, {
      stepSeconds, volumeToleranceL: 1e-11, circuitResistanceCmH2OPerLps: mechanics.circuitResistanceCmH2OPerLps,
      circuitComplianceLPerCmH2O: mechanics.circuitComplianceLPerCmH2O, compensationMaxFlowLps: mechanics.compensationMaxFlowLps,
      initialState: mechanics.dynamicState, equipment: mechanics.equipment, tube: mechanics.tube, fault: mechanics.fault,
      thoracicMechanics: mechanics.thoracicMechanics,
    })
    : mechanics;
  const lung = new ParallelMechanics(gas.regions, periodic.endExpiratoryVolumesL, periodic.circuitResistanceCmH2OPerLps, {
    circuitComplianceLPerCmH2O: periodic.circuitComplianceLPerCmH2O, compensationMaxFlowLps: periodic.compensationMaxFlowLps,
    initialState: periodic.dynamicState, equipment: periodic.equipment, tube: periodic.tube, fault: periodic.fault,
    thoracicMechanics: periodic.thoracicMechanics,
  });
  const model = gas.copyAtVolumes(currentVolumes, lung.volumesL, lung.dynamics?.storage ?? 0);
  const trace: { phase: RegionalPhase; dt: number; before: number[]; change: number[]; circuit?: CircuitTransfer }[] = [];
  const cycle = calculateBreathTiming(settings).cycleTimeSeconds;
  let unavailableReason: 'mechanics-unavailable' | 'numerical-failure' | 'not-yet-converged' | 'no-effective-expiration' | undefined =
    periodic.numericalFailure ? 'numerical-failure' : periodic.converged ? 'not-yet-converged' : 'mechanics-unavailable';
  if (periodic.converged && cycle <= maximumSeconds) {
    try {
      runRegionalBreath(lung, settings, stepSeconds, (phase, dt, before, change, circuit) => trace.push({ phase, dt, before, change, circuit }));
    } catch (error) {
      if (!(error instanceof MechanicsNumericalError)) throw error;
      unavailableReason = 'numerical-failure';
    }
  }
  let converged = false;
  let simulatedSeconds = 0;
  let maxSystemicCo2MmHg = model.systemicCo2MmHg;
  let previousPeak: number | undefined;
  let previousEnd: number[] = [];
  let previousAirway: readonly Packet[] = [];
  let convergenceResiduals: { peakMmHg: number; endpointMmHg: number; airwayProfileMmHg: number; periodicErrorBoundMmHg?: number } | undefined;
  let contraction: number | undefined;
  const blockCycles = 8;
  let expiredAlveolarVolumeL = 0;
  let regionalPeaksMmHg: number[] = [];
  while (periodic.converged && unavailableReason !== 'numerical-failure' && simulatedSeconds + cycle <= maximumSeconds) {
    expiredAlveolarVolumeL = 0;
    regionalPeaksMmHg = model.regionalCo2MmHg(periodic.endExpiratoryVolumesL);
    maxSystemicCo2MmHg = model.systemicCo2MmHg;
    let openExpiration = false;
    try { for (const { phase, dt, before, change, circuit } of trace) {
      if (phase === 'expiration' && !openExpiration) {
        model.beginExpiration();
        openExpiration = true;
      }
      const sample = model.step(phase, dt, before, change, circuit);
      expiredAlveolarVolumeL += sample.expiredAlveolarVolumeL;
      maxSystemicCo2MmHg = Math.max(maxSystemicCo2MmHg, sample.systemicCo2MmHg);
      const regional = model.regionalCo2MmHg(before.map((volume, i) => volume + change[i]));
      for (let i = 0; i < regional.length; i++) regionalPeaksMmHg[i] = Math.max(regionalPeaksMmHg[i], regional[i]);
    } } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      unavailableReason = 'numerical-failure';
      break;
    }
    simulatedSeconds += cycle;
    if (expiredAlveolarVolumeL < 1e-9) { unavailableReason = 'no-effective-expiration'; break; }
    const endSignature = [model.systemicCo2MmHg, ...model.regionalCo2MmHg(lung.volumesL),
      model.deadSpaceMeanCo2MmHg(), model.circuitCo2MmHg];
    if (previousPeak !== undefined) {
      convergenceResiduals = {
        peakMmHg: Math.abs(previousPeak - maxSystemicCo2MmHg),
        endpointMmHg: endSignature.reduce((largest, value, i) => Math.max(largest, Math.abs(value - previousEnd[i])), 0),
        airwayProfileMmHg: mechanics.equipment ? model.deadSpaceDistance(previousAirway) : 0,
      };
      if (Object.values(convergenceResiduals).every((difference) => difference <= pressureToleranceMmHg)) {
        if (Number.isFinite(periodicErrorToleranceMmHg)) {
          if (contraction === undefined) {
            const perturbation = model.uniformPerturbation(trace[0].before);
            for (let i = 0; i < blockCycles; i++) {
              for (const { phase, dt, before, change, circuit } of trace) perturbation.step(phase, dt, before, change, circuit);
            }
            contraction = perturbation.maximumConcentrationMmHg(trace[0].before) + 1e-10;
          }
          const delta = Math.max(convergenceResiduals.endpointMmHg, model.deadSpaceDistance(previousAirway, true));
          convergenceResiduals.periodicErrorBoundMmHg = periodicTracerErrorBound(delta, contraction, blockCycles);
        }
        if ((convergenceResiduals.periodicErrorBoundMmHg ?? 0) <= periodicErrorToleranceMmHg &&
            convergenceResiduals.periodicErrorBoundMmHg !== Infinity) {
          converged = true;
          unavailableReason = undefined;
          break;
        }
      }
    }
    previousPeak = maxSystemicCo2MmHg;
    previousEnd = endSignature;
    if (mechanics.equipment || Number.isFinite(periodicErrorToleranceMmHg)) previousAirway = model.deadSpaceProfile();
  }
  return { converged, unavailableReason, convergenceResiduals, simulatedSeconds, maxSystemicCo2MmHg, regionalPeaksMmHg,
    systemicCo2MmHg: model.systemicCo2MmHg, regionalCo2MmHg: model.regionalCo2MmHg(lung.volumesL),
    effectiveVentilationLpm: 60 * expiredAlveolarVolumeL / cycle };
}
