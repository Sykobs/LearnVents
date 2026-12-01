import type { RegionalMechanicsState, SimulationScenario, SimulationState, VentilatorLoopSample, VentilatorSettings } from '../domain';
import type { RegionalGasSample } from './gasExchange';
import { elasticPressure, elasticPressureDifference, instantaneousCompliance, stiffnessRatio, volumeAtPressure } from './elasticMechanics';
import { ParallelGas, predictRegionalGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, regionalTauSeconds, sum, type JunctionOutput, type RegionalPhase } from './parallelMechanics';
import type { CircuitTransfer } from './coupledDynamics';
import { EquipmentFaultTimeline, isFaulted, syntheticTube, tubeClosed, type EquipmentIntervention } from './equipmentFaults';
import { WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';
import { VentilatorLoopRecorder } from './ventilatorLoopRecorder';

type MechanicsPrediction = ReturnType<typeof predictRegionalMechanics>;

/** Adapts the parallel solver to the session clock and records comparable breath endpoints. */
export class RegionalLungModel {
  readonly mechanics: ParallelMechanics;
  readonly gas: ParallelGas | null;
  readonly faults?: EquipmentFaultTimeline;
  readonly initialVolumes: readonly number[];
  readonly initialAutoPeepCmH2O: number;
  private readonly initialEndInspiratoryVolumes: readonly number[];
  private breathStart: readonly number[];
  private endInspiration: readonly number[] | null = null;
  private tidalStart: readonly number[];
  private openExpirationStart: readonly number[];
  private endExpiration: readonly number[];
  private endExpirationPressure: readonly number[];
  private peepAtExpiration: number;
  private delivered: readonly number[] | null = null;
  private expired: readonly number[] | null = null;
  private lastOutput: JunctionOutput;
  private readonly traces: RegionalMechanicsState['traces'][];
  private readonly circuitTrace: NonNullable<SimulationState['circuitTraces']> = { sourceFlowLps: [], valveFlowLps: [], storedVolumeL: [] };
  private inspiredSourceL = 0;
  private lastSourceTidalL: number | null = null;
  private grossInspiredL = 0;
  private lastGrossInspiredL: number | null = null;
  private startingStorageL = 0;
  private lastStorageChangeL: number | null = null;
  private postInspiratorySourceL = 0;
  private connectorInspiredL = 0;
  private connectorExpiredL = 0;
  private connectorVolumeL = 0;
  private circuitLossL = 0;
  private ettInspiredL = 0;
  private ettExpiredL = 0;
  private lastEttInspiredL: number | null = null;
  private lastEttExpiredL: number | null = null;
  private holdIntegrity = true;
  holdSensorConnected = true;
  readonly loops = new VentilatorLoopRecorder();
  private readonly mechanicsCache = new Map<string, MechanicsPrediction>();
  private readonly co2Cache = new Map<string, ReturnType<typeof predictRegionalGas>>();

  constructor(scenario: SimulationScenario) {
    const regions = scenario.compartments!;
    const settings = scenario.initialSettings;
    const circuitResistanceCmH2OPerLps = scenario.expiratoryCircuitResistanceCmH2OPerLps ?? 0;
    const equilibrium = regions.map((region) => volumeAtPressure(settings.peepCmH2O, region));
    const circuit = { circuitComplianceLPerCmH2O: scenario.circuitComplianceLPerCmH2O,
      compensationMaxFlowLps: scenario.complianceCompensationMaxFlowLps, equipment: scenario.ventilatorEquipment,
      tube: scenario.endotrachealTube };
    const initial = predictRegionalMechanics(regions, equilibrium, settings, { circuitResistanceCmH2OPerLps, ...circuit });
    if (!initial.converged) throw new RangeError(initial.numericalFailure ?? 'Initial ventilation did not converge to periodic regional mechanics.');
    this.initialVolumes = initial.endExpiratoryVolumesL;
    this.initialAutoPeepCmH2O = initial.autoPeepCmH2O;
    this.initialEndInspiratoryVolumes = initial.endInspiratoryVolumesL;
    if (scenario.equipmentFaults) {
      this.faults = new EquipmentFaultTimeline(scenario.equipmentFaults);
    }
    const requiresTube = scenario.equipmentFaults && [scenario.equipmentFaults.initial,
      ...scenario.equipmentFaults.events?.map((event) => event.changes) ?? []].some((step) => step?.secretions || step?.kink);
    this.mechanics = new ParallelMechanics(regions, this.initialVolumes, circuitResistanceCmH2OPerLps,
      { ...circuit, tube: circuit.tube ?? (requiresTube ? syntheticTube : undefined),
        fault: this.faults?.current(), initialState: initial.dynamicState });
    this.gas = scenario.gasExchange ? new ParallelGas(regions, scenario.gasExchange,
      scenario.regionalExchangeConductanceLpm ?? 24, this.initialVolumes, undefined, undefined, this.mechanics.dynamics?.storage) : null;
    this.tidalStart = this.breathStart = this.openExpirationStart = this.endExpiration = this.initialVolumes;
    this.peepAtExpiration = settings.peepCmH2O;
    this.endExpirationPressure = this.mechanics.alveolarPressures();
    this.lastOutput = this.mechanics.output('expiration', settings.peepCmH2O);
    if (circuit.equipment) {
      this.circuitTrace.makeupFlowLps = [];
      this.circuitTrace.valveOpening = [];
      this.circuitTrace.targetPressureCmH2O = [];
    }
    if (circuit.tube || circuit.equipment) this.circuitTrace.trachealPressureCmH2O = [];
    this.traces = regions.map((region) => ({
      pressureCmH2O: [], flowLps: [], lungVolumeL: [], unrestrictedExpirationLps: [],
      ...(region.viscoelasticity?.enabled ? { elasticPressureCmH2O: [], viscoelasticPressureCmH2O: [] } : {}),
    }));
    if (!isFaulted(this.mechanics.dynamics?.fault) && !requiresTube)
      this.mechanicsCache.set(this.forecastKey(settings), { ...initial, fault: this.currentFaults });
  }

  volumeAbovePeep(peep: number): number { return sum(this.mechanics.excessVolumes(peep)); }
  get sensorConnected(): boolean { return this.mechanics.dynamics?.fault?.connected !== false; }
  get sensorInspiredVolumeL(): number | undefined { return this.faults ? this.connectorInspiredL : undefined; }
  get sensorVolumeL(): number | undefined { return this.faults ? this.connectorVolumeL : undefined; }
  get estimatedCircuitLossL(): number { return Math.max(0, this.circuitLossL); }
  get currentFaults() { return this.mechanics.dynamics?.fault; }

  intervene(action: EquipmentIntervention): void {
    this.faults?.intervene(action);
    if (this.faults) this.mechanics.dynamics!.fault = this.faults.current();
  }

  private get intactHold(): boolean {
    const fault = this.currentFaults;
    return !fault || (fault.connected && !tubeClosed(fault) && !fault.circuitLeakCoefficient && !fault.cuffLeakCoefficient);
  }

  beginHold(): void {
    this.holdIntegrity = this.intactHold;
    this.holdSensorConnected = this.sensorConnected;
  }

  output(phase: RegionalPhase, peep: number, flow = 0, target: number | null = null) {
    this.lastOutput = this.mechanics.output(phase, peep, flow, target);
    return this.lastOutput;
  }

  private transport(phase: RegionalPhase) {
    const gas = this.gas;
    let sample: RegionalGasSample | undefined;
    const accept = (seconds: number, before: number[], changes: number[], circuit?: CircuitTransfer) => {
      if (this.faults) {
        const path = circuit?.faultPaths;
        const ettL = path?.ettL ?? sum(changes);
        const sensed = path?.connected === false ? path.outletL : ettL;
        this.connectorVolumeL += sensed;
        if (circuit) this.circuitLossL += circuit.sourceL + (circuit.makeupL ?? 0) - sensed - circuit.valveL -
          (circuit.storedAfterL - circuit.storedBeforeL);
        if (phase === 'inspiration') {
          this.connectorInspiredL += Math.max(0, sensed);
          this.ettInspiredL += Math.max(0, ettL);
        }
        if (phase === 'expiration') {
          this.connectorExpiredL += Math.max(0, -sensed);
          this.ettExpiredL += Math.max(0, -ettL);
        }
        if (phase.endsWith('-hold')) {
          this.holdIntegrity &&= this.intactHold;
          this.holdSensorConnected &&= this.sensorConnected;
        }
      }
      if (phase === 'inspiration') {
        this.inspiredSourceL += circuit?.sourceL ?? 0;
        this.grossInspiredL += Math.max(0, sum(changes));
      } else this.postInspiratorySourceL += circuit?.sourceL ?? 0;
      if (!gas) return;
      const next = gas.step(phase, seconds, before, changes, circuit);
      const observed = next.sensorExpiredAlveolarVolumeL ?? next.expiredAlveolarVolumeL;
      const earlierObserved = sample?.sensorExpiredAlveolarVolumeL ?? sample?.expiredAlveolarVolumeL ?? 0;
      if (sample && next.sensorConnected !== false && observed === 0 && earlierObserved > 0) {
        next.sensorCo2MmHg = sample.sensorCo2MmHg;
      }
      if (this.faults) next.sensorExpiredAlveolarVolumeL = next.sensorConnected === false ? 0 : observed + earlierObserved;
      next.expiredAlveolarVolumeL += sample?.expiredAlveolarVolumeL ?? 0;
      sample = next;
    };
    return { accept, sample: () => sample };
  }

  advance(phase: RegionalPhase, dt: number, peep: number, delivered = 0, sourceVolumeAt?: (offset: number) => number) {
    const transport = this.transport(phase);
    this.mechanics.step(phase, dt, peep, delivered, this.gas || this.mechanics.dynamics?.compliance ? transport.accept : undefined, sourceVolumeAt);
    return transport.sample();
  }

  advanceControlled(phase: RegionalPhase, dt: number, settings: VentilatorSettings, elapsed: number,
    sourceVolumeAt: (offset: number) => number = () => 0) {
    const transport = this.transport(phase);
    if (this.faults) {
      const dynamics = this.mechanics.dynamics!;
      const start = this.faults.time;
      let seconds = 0;
      let limited = false;
      let peak = { pressureCmH2O: dynamics.pressure, seconds: 0 };
      while (dt - seconds > 1e-12 && !limited) {
        const at = start + seconds;
        this.faults.advance(at);
        const interval = Math.min(dt - seconds, this.faults.nextEventTime - at, 0.005);
        dynamics.fault = this.faults.current(at + interval / 2);
        const offset = seconds;
        const part = this.mechanics.stepControlled(phase, interval, settings, elapsed + offset,
          (t) => sourceVolumeAt(t + offset), transport.accept);
        if (part.peak.pressureCmH2O > peak.pressureCmH2O) peak = { ...part.peak, seconds: offset + part.peak.seconds };
        seconds += part.seconds;
        limited = part.limited;
      }
      this.faults.advance(start + seconds);
      dynamics.fault = this.faults.current();
      return { seconds, limited, peak, gas: transport.sample() };
    }
    const result = this.mechanics.stepControlled(phase, dt, settings, elapsed, sourceVolumeAt, transport.accept);
    return { ...result, gas: transport.sample() };
  }

  beginBreath() {
    this.breathStart = [...this.mechanics.volumesL];
    this.inspiredSourceL = 0;
    this.grossInspiredL = 0;
    this.startingStorageL = this.mechanics.dynamics?.storage ?? 0;
    this.postInspiratorySourceL = 0;
    this.connectorInspiredL = this.connectorExpiredL = this.connectorVolumeL = 0;
    this.circuitLossL = 0;
    this.ettInspiredL = this.ettExpiredL = 0;
  }

  finishInspiration() {
    this.endInspiration = [...this.mechanics.volumesL];
    this.tidalStart = this.breathStart;
    this.delivered = this.endInspiration.map((volume, i) => volume - this.tidalStart[i]);
    this.lastSourceTidalL = this.inspiredSourceL;
    this.lastGrossInspiredL = this.grossInspiredL;
    this.lastStorageChangeL = (this.mechanics.dynamics?.storage ?? 0) - this.startingStorageL;
    this.lastEttInspiredL = this.ettInspiredL;
  }

  beginExpiration() {
    this.openExpirationStart = [...this.mechanics.volumesL];
    this.gas?.beginExpiration();
  }

  finishExpiration(peep: number) {
    this.endExpiration = [...this.mechanics.volumesL];
    this.endExpirationPressure = this.mechanics.alveolarPressures();
    this.peepAtExpiration = peep;
    this.expired = this.endExpiration.map((volume, i) => this.openExpirationStart[i] - volume);
    this.lastEttExpiredL = this.ettExpiredL;
    return this.faults ? this.connectorExpiredL : sum(this.expired);
  }

  regionalWorsening(volumes = this.endExpiration): number {
    return this.mechanics.regions.length > 1 ? Math.max(0, ...volumes.map((volume, i) =>
      elasticPressureDifference(volume, this.initialVolumes[i], this.mechanics.regions[i]))) : 0;
  }

  regionalOverdistension(volumes = this.endInspiration): number {
    if (!volumes || !this.mechanics.nonlinearElasticity) return 0;
    return Math.max(0, ...this.mechanics.regions.map((region, i) => {
      const baseline = this.initialEndInspiratoryVolumes[i];
      const volume = volumes[i];
      return volume > baseline && stiffnessRatio(volume, region) > stiffnessRatio(baseline, region)
        ? elasticPressureDifference(volume, baseline, region) : 0;
    }));
  }

  incompleteEquilibration(tolerance: number): boolean {
    if (!this.intactHold || !this.holdIntegrity) return true;
    const pressure = this.mechanics.alveolarPressures();
    const dynamics = this.mechanics.dynamics;
    if (dynamics?.compliance) {
      pressure.push(dynamics.pressure);
      const residual = Math.abs(this.lastOutput.flowLps);
      if (residual > 0.5 / 60 || residual / dynamics.compliance > 0.1) return true;
    } else if (dynamics && this.mechanics.regions.some((region, i) => {
      const ve = region.viscoelasticity;
      const flow = this.lastOutput.regionalFlowsLps[i];
      const rate = flow / instantaneousCompliance(this.mechanics.volumesL[i], region) +
        (ve?.enabled ? ve.stiffnessCmH2OPerL * flow - dynamics.tissue[i] / ve.relaxationTimeSeconds : 0);
      return Math.abs(rate) > 0.1;
    })) {
      return true;
    }
    return Math.max(...pressure) - Math.min(...pressure) > tolerance;
  }

  regionalChanges(initialPeep: number) {
    return this.mechanics.regions.map((region, i) => ({
      id: region.id, name: region.name,
      initialAutoPeepCmH2O: elasticPressure(this.initialVolumes[i], region) - initialPeep,
      finalAutoPeepCmH2O: elasticPressure(this.endExpiration[i], region) - this.peepAtExpiration,
    }));
  }

  forecastMechanics(settings: VentilatorSettings): MechanicsPrediction {
    const key = this.forecastKey(settings);
    const cached = this.mechanicsCache.get(key);
    if (cached) return cached;
    const result = predictRegionalMechanics(this.mechanics.regions, this.mechanics.volumesL, settings, {
      circuitResistanceCmH2OPerLps: this.mechanics.circuitResistanceCmH2OPerLps,
      circuitComplianceLPerCmH2O: this.mechanics.dynamics?.compliance,
      compensationMaxFlowLps: this.mechanics.dynamics?.compensation,
      equipment: this.mechanics.dynamics?.equipment, tube: this.mechanics.dynamics?.tube,
      initialState: this.mechanics.dynamics?.state(), fault: this.currentFaults,
    });
    if (this.mechanicsCache.size >= 32) this.mechanicsCache.clear();
    this.mechanicsCache.set(key, result);
    return result;
  }

  forecastCo2(settings: VentilatorSettings): number | null {
    const result = this.forecastVentilation(settings);
    return result?.converged ? result.maxSystemicCo2MmHg : null;
  }

  forecastVentilation(settings: VentilatorSettings): ReturnType<typeof predictRegionalGas> | null {
    if (!this.gas) return null;
    const key = this.forecastKey(settings);
    const cached = this.co2Cache.get(key);
    if (cached) return cached;
    const mechanics = this.forecastMechanics(settings);
    const result = predictRegionalGas(this.gas, this.mechanics.volumesL, settings, mechanics);
    if (this.co2Cache.size >= 32) this.co2Cache.clear();
    this.co2Cache.set(key, result);
    return result;
  }

  predictionLimits(settings: VentilatorSettings) {
    const key = this.forecastKey(settings);
    const mechanics = this.mechanicsCache.get(key);
    const gas = this.co2Cache.get(key);
    if (mechanics && !mechanics.converged) return { mechanicsSeconds: mechanics.simulatedSeconds,
      reason: mechanics.numericalFailure ? 'numerical-failure' : 'not-yet-converged' };
    if (gas && !gas.converged) return { co2Seconds: gas.simulatedSeconds, reason: gas.unavailableReason };
    return undefined;
  }

  beginLoop(breathNumber: number, settings: VentilatorSettings): void {
    const flows = this.mechanics.regions.map((region) => 1 / region.inspiratoryResistanceCmH2OPerLps);
    const pressureHint = (settings.inspiratoryFlowLps + sum(this.mechanics.alveolarPressures().map((p, i) => p * flows[i]))) / sum(flows);
    const pcv = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
    const predicted = pcv ? this.mechanicsCache.get(this.forecastKey(settings)) : undefined;
    const tidalVolumeL = pcv ? Math.max(0.1, predicted?.patientTidalVolumeL ??
      (this.delivered ? sum(this.delivered) : 0.4)) : settings.tidalVolumeL;
    this.loops.begin({
      breathNumber,
      startVolumeL: sum(this.mechanics.volumesL),
      equilibriumVolumeL: sum(this.mechanics.equilibriumVolumes(settings.peepCmH2O)),
      tidalVolumeL,
      peakFlowLps: pcv ? Math.min(this.mechanics.dynamics?.equipment?.maximumSourceFlowLps ?? 3,
        pcv.pressureAbovePeepCmH2O * sum(flows)) : settings.inspiratoryFlowLps,
      pressureScaleHintCmH2O: pcv ? settings.peepCmH2O + pcv.pressureAbovePeepCmH2O + 5
        : pressureHint + 1.5 * settings.tidalVolumeL / this.mechanics.referenceComplianceLPerCmH2O,
    });
  }

  recordLoop(timeSeconds: number, phase: VentilatorLoopSample['phase'], output: JunctionOutput): void {
    const volumes = this.mechanics.volumesL;
    const pressures = this.mechanics.alveolarPressures();
    this.loops.record({
      timeSeconds, phase, volumeL: sum(volumes), pressureCmH2O: output.pressureCmH2O, flowLps: output.flowLps,
      sensorVolumeL: this.sensorVolumeL, lungFlowLps: this.faults ? sum(output.regionalFlowsLps) : undefined,
      regions: volumes.map((volumeL, i) => ({ volumeL, pressureCmH2O: pressures[i], flowLps: output.regionalFlowsLps[i] })),
    });
  }

  circuitSnapshot(settings: VentilatorSettings): SimulationState['circuit'] {
    const circuit = this.mechanics.dynamics;
    if (!circuit?.compliance) return undefined;
    return {
      pressureCmH2O: circuit.pressure, storedVolumeL: circuit.storage,
      sourceFlowLps: this.lastOutput.sourceFlowLps ?? 0, patientFlowLps: this.lastOutput.flowLps,
      valveFlowLps: this.lastOutput.valveFlowLps ?? 0, patientOnlyEquilibriumCmH2O: this.mechanics.equilibratedPressure(),
      closedSystemEquilibriumCmH2O: this.mechanics.circuitPatientEquilibriumCmH2O(),
      commandedTidalVolumeL: settings.ventilation?.mode === 'PCV' ? null : settings.tidalVolumeL, sourceTidalVolumeL: this.lastSourceTidalL,
      patientTidalVolumeL: this.delivered ? sum(this.delivered) : null,
      ...(circuit.equipment ? {
        grossPatientInspiredVolumeL: this.lastGrossInspiredL, storageChangeL: this.lastStorageChangeL,
        postInspiratorySourceL: this.postInspiratorySourceL,
        makeupFlowLps: this.lastOutput.makeupFlowLps, valveOpening: this.lastOutput.valveOpening,
        targetPressureCmH2O: this.lastOutput.targetPressureCmH2O,
      } : {}),
      trachealPressureCmH2O: this.lastOutput.trachealPressureCmH2O,
      ...(this.faults ? {
        patientConnected: this.sensorConnected, lungFlowLps: this.lastOutput.lungFlowLps,
        ettFlowLps: this.lastOutput.ettFlowLps, cuffLeakFlowLps: this.lastOutput.cuffLeakFlowLps,
        circuitLeakFlowLps: this.lastOutput.circuitLeakFlowLps, outletFlowLps: this.lastOutput.outletFlowLps,
        ettInspiredVolumeL: this.lastEttInspiredL, ettExpiredVolumeL: this.lastEttExpiredL,
        lungExpiredVolumeL: this.expired ? sum(this.expired) : null,
      } : {}),
    };
  }

  circuitTraces(): SimulationState['circuitTraces'] {
    if (!this.mechanics.dynamics?.compliance) return undefined;
    return { ...this.circuitTrace, sourceFlowLps: this.circuitTrace.sourceFlowLps.slice(),
      valveFlowLps: this.circuitTrace.valveFlowLps.slice(), storedVolumeL: this.circuitTrace.storedVolumeL.slice(),
      makeupFlowLps: this.circuitTrace.makeupFlowLps?.slice(), valveOpening: this.circuitTrace.valveOpening?.slice(),
      trachealPressureCmH2O: this.circuitTrace.trachealPressureCmH2O?.slice(),
      targetPressureCmH2O: this.circuitTrace.targetPressureCmH2O?.slice() };
  }

  record(timeSeconds: number, peep: number) {
    const pressures = this.mechanics.alveolarPressures();
    const excess = this.mechanics.excessVolumes(peep);
    for (let i = 0; i < this.traces.length; i++) {
      const { pressureCmH2O, flowLps, lungVolumeL, unrestrictedExpirationLps, elasticPressureCmH2O, viscoelasticPressureCmH2O } = this.traces[i];
      pressureCmH2O.push({ timeSeconds, value: pressures[i] });
      flowLps.push({ timeSeconds, value: this.lastOutput.regionalFlowsLps[i] });
      lungVolumeL.push({ timeSeconds, value: excess[i] });
      unrestrictedExpirationLps.push({ timeSeconds, value: this.lastOutput.expiration?.[i].unrestrictedFlowLps ?? null });
      const stress = this.mechanics.dynamics?.tissue[i] ?? 0;
      elasticPressureCmH2O?.push({ timeSeconds, value: pressures[i] - stress });
      viscoelasticPressureCmH2O?.push({ timeSeconds, value: stress });
      for (const points of [pressureCmH2O, flowLps, lungVolumeL, unrestrictedExpirationLps, elasticPressureCmH2O, viscoelasticPressureCmH2O]) {
        if (!points) continue;
        while (points.length > 1 && points[0].timeSeconds < timeSeconds - WAVEFORM_WINDOW_SECONDS) points.shift();
      }
    }
    const circuit = this.mechanics.dynamics;
    if (circuit?.compliance) {
      this.circuitTrace.sourceFlowLps.push({ timeSeconds, value: this.lastOutput.sourceFlowLps ?? 0 });
      this.circuitTrace.valveFlowLps.push({ timeSeconds, value: this.lastOutput.valveFlowLps ?? 0 });
      this.circuitTrace.storedVolumeL.push({ timeSeconds, value: circuit.storage });
      this.circuitTrace.makeupFlowLps?.push({ timeSeconds, value: this.lastOutput.makeupFlowLps ?? 0 });
      this.circuitTrace.valveOpening?.push({ timeSeconds, value: this.lastOutput.valveOpening ?? 0 });
      this.circuitTrace.trachealPressureCmH2O?.push({ timeSeconds, value: this.lastOutput.trachealPressureCmH2O ?? this.lastOutput.pressureCmH2O });
      this.circuitTrace.targetPressureCmH2O?.push({ timeSeconds, value: this.lastOutput.targetPressureCmH2O ?? null });
      for (const trace of Object.values(this.circuitTrace)) {
        if (!trace) continue;
        while (trace.length > 1 && trace[0].timeSeconds < timeSeconds - WAVEFORM_WINDOW_SECONDS) trace.shift();
      }
    }
  }

  snapshot(includeTraces: boolean): RegionalMechanicsState[] {
    const pressure = this.mechanics.alveolarPressures();
    const co2 = this.gas?.regionalCo2MmHg(this.mechanics.volumesL);
    const expiration = this.lastOutput.expiration ?? this.mechanics.expirationDiagnostics();
    const passiveVolumes = this.mechanics.equilibriumVolumes(this.peepAtExpiration);
    return this.mechanics.regions.map((region, i) => {
      const volume = this.mechanics.volumesL[i];
      const endInspiration = this.endInspiration?.[i] ?? null;
      const pressureRise = endInspiration === null ? 0 : elasticPressureDifference(endInspiration, this.tidalStart[i], region);
      const stiffness = stiffnessRatio(volume, region);
      const stress = this.mechanics.dynamics?.tissue[i] ?? 0;
      return {
        id: region.id, name: region.name,
        volumeL: volume, flowLps: this.lastOutput.regionalFlowsLps[i],
        alveolarPressureCmH2O: pressure[i], alveolarCo2MmHg: co2?.[i] ?? null,
        elasticPressureCmH2O: pressure[i] - stress, viscoelasticPressureCmH2O: stress,
        endExpiratoryAlveolarPressureCmH2O: this.endExpirationPressure[i],
        endExpiratoryElasticPressureCmH2O: elasticPressure(this.endExpiration[i], region),
        expiratoryTimeConstantSeconds: regionalTauSeconds(region),
        expiration: { ...expiration[i] },
        endInspiratoryVolumeL: endInspiration, endExpiratoryVolumeL: this.endExpiration[i],
        endExpiratoryExcessVolumeL: this.endExpiration[i] - passiveVolumes[i],
        inspiredVolumeL: this.delivered?.[i] ?? null, expiredVolumeL: this.expired?.[i] ?? null,
        autoPeepCmH2O: elasticPressure(this.endExpiration[i], region) - this.peepAtExpiration,
        elastic: {
          referenceComplianceLPerCmH2O: region.complianceLPerCmH2O,
          instantaneousComplianceLPerCmH2O: region.complianceLPerCmH2O / stiffness,
          endExpiratoryComplianceLPerCmH2O: instantaneousCompliance(this.endExpiration[i], region),
          endInspiratoryComplianceLPerCmH2O: endInspiration === null ? null : instantaneousCompliance(endInspiration, region),
          tidalComplianceLPerCmH2O: pressureRise > 0 && this.delivered ? this.delivered[i] / pressureRise : null,
          stiffnessRatio: stiffness,
          complianceFraction: 1 / stiffness,
          tidalStartVolumeL: this.tidalStart[i],
        },
        traces: {
          pressureCmH2O: includeTraces ? this.traces[i].pressureCmH2O.map((point) => ({ ...point })) : [],
          flowLps: includeTraces ? this.traces[i].flowLps.map((point) => ({ ...point })) : [],
          lungVolumeL: includeTraces ? this.traces[i].lungVolumeL.map((point) => ({ ...point })) : [],
          unrestrictedExpirationLps: includeTraces ? this.traces[i].unrestrictedExpirationLps.map((point) => ({ ...point })) : [],
          elasticPressureCmH2O: includeTraces ? this.traces[i].elasticPressureCmH2O?.slice() : undefined,
          viscoelasticPressureCmH2O: includeTraces ? this.traces[i].viscoelasticPressureCmH2O?.slice() : undefined,
        },
      };
    });
  }

  get totalTrappedVolumeL(): number {
    return sum(this.endExpiration) - sum(this.mechanics.equilibriumVolumes(this.peepAtExpiration));
  }

  private forecastKey(settings: VentilatorSettings): string {
    const fault = this.currentFaults;
    return settingsKey(settings) + (fault && isFaulted(fault) ? JSON.stringify(fault) : '');
  }
}

function settingsKey(settings: VentilatorSettings) {
  const { tidalVolumeL, respiratoryRateBpm, peepCmH2O, inspiratoryFlowLps,
    flowPattern, inspiratoryPauseSeconds, inspiratoryRiseTimeSeconds } = settings;
  const rise = flowPattern === 'sine' ? 0 : inspiratoryRiseTimeSeconds ?? 0;
  return [tidalVolumeL, respiratoryRateBpm, peepCmH2O, inspiratoryFlowLps, flowPattern ?? 'square', inspiratoryPauseSeconds, rise,
    JSON.stringify(settings.ventilation ?? { mode: 'VCV' }), settings.inspiratoryPressureCutoffCmH2O].join('|');
}
