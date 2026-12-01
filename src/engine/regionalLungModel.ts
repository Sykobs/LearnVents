import type { PressureBreakdownSample, RegionalMechanicsState, SimulationScenario, SimulationState, VentilatorLoopSample, VentilatorSettings } from '../domain';
import type { RegionalGasSample } from './gasExchange';
import { elasticPressure, elasticPressureDifference, instantaneousCompliance, stiffnessRatio, volumeAtPressure } from './elasticMechanics';
import { ParallelGas, predictRegionalGas } from './parallelGas';
import { ParallelMechanics, predictRegionalMechanics, regionalTauSeconds, sum, type JunctionOutput, type RegionalPhase } from './parallelMechanics';
import type { CircuitTransfer, CoupledStep } from './coupledDynamics';
import { EquipmentFaultTimeline, isFaulted, syntheticTube, tubeClosed, type EquipmentIntervention } from './equipmentFaults';
import { WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';
import { VentilatorLoopRecorder } from './ventilatorLoopRecorder';
import { hasThoracicMechanics, pleuralOffset, type AerationState } from './thoracicMechanics';

type MechanicsPrediction = ReturnType<typeof predictRegionalMechanics>;

/** Adapts the parallel solver to the session clock and records comparable breath endpoints. */
export class RegionalLungModel {
  readonly mechanics: ParallelMechanics;
  readonly gas: ParallelGas | null;
  readonly faults?: EquipmentFaultTimeline;
  readonly initialVolumes: readonly number[];
  readonly initialAutoPeepCmH2O: number;
  private readonly initialEndInspiratoryVolumes: readonly number[];
  private readonly initialAero?: readonly AerationState[];
  private readonly displayFractions?: readonly number[];
  private volumeReference?: { peep: number; volumes: readonly number[] };
  private readonly initialInspiratoryAero?: readonly AerationState[];
  private readonly initialInspiratoryTranspulmonary?: readonly number[];
  private readonly forecastHorizon?: number;
  private readonly statefulAeration: boolean;
  private inspiratoryAeration?: readonly AerationState[];
  private expiratoryAeration?: readonly AerationState[];
  private inspiratoryTranspulmonary?: readonly number[];
  private endExpirationRelaxed: readonly number[];
  private endExpirationExcess: readonly number[];
  private tidalStartAeration?: readonly AerationState[];
  private cycleAeration?: readonly AerationState[];
  private lastAerationCycle?: { recruited: number; derecruited: number }[];
  private holdIsolated = false;
  private holdEventStart = 0;
  private holdPressureRate = 0;
  private readonly inflationLimits?: SimulationScenario['inflationLimits'];
  private peaks: NonNullable<SimulationState['inflationPeaks']>;
  private lastPeaks?: NonNullable<SimulationState['inflationPeaks']>;
  inflationViolation?: Omit<Extract<NonNullable<SimulationState['error']>, { type: 'inflation' }>, 'timeSeconds'>;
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
  private readonly pressureSamples: PressureBreakdownSample[] = [];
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
    this.inflationLimits = scenario.inflationLimits;
    const regionalLimits = Object.entries(this.inflationLimits?.regions ?? {});
    if (regionalLimits.some(([id]) => !regions.some((r) => r.id === id)) ||
        [this.inflationLimits?.maximumTotalAnatomicalGasVolumeL, ...regionalLimits.flatMap(([, limits]) => Object.values(limits))]
          .some((value) => value !== undefined && (!Number.isFinite(value) || value <= 0))) {
      throw new RangeError('Inflation limits require valid region IDs and finite positive limits.');
    }
    const settings = scenario.initialSettings;
    const circuitResistanceCmH2OPerLps = scenario.expiratoryCircuitResistanceCmH2OPerLps ?? 0;
    this.forecastHorizon = scenario.regionalForecastHorizonSeconds;
    if (this.forecastHorizon !== undefined && (!Number.isFinite(this.forecastHorizon) || this.forecastHorizon <= 0)) {
      throw new RangeError('Regional forecast horizon must be finite and positive.');
    }
    this.statefulAeration = regions.some((r) => r.recruitment?.enabled || r.airwayClosure?.enabled);
    const advanced = hasThoracicMechanics(regions, scenario.thoracicMechanics);
    const circuit = { circuitComplianceLPerCmH2O: scenario.circuitComplianceLPerCmH2O,
      compensationMaxFlowLps: scenario.complianceCompensationMaxFlowLps, equipment: scenario.ventilatorEquipment,
      tube: scenario.endotrachealTube, thoracicMechanics: scenario.thoracicMechanics };
    const equilibrium = scenario.initialRegionalDistendingVolumesL ?? (advanced
      ? new ParallelMechanics(regions, regions.map(() => 0), circuitResistanceCmH2OPerLps, circuit).equilibriumVolumes(settings.peepCmH2O)
      : regions.map((region) => volumeAtPressure(settings.peepCmH2O, region)));
    const initialPrediction = scenario.initialRegionalDistendingVolumesL || this.statefulAeration ? undefined : predictRegionalMechanics(regions, equilibrium, settings,
      { circuitResistanceCmH2OPerLps, maximumSeconds: this.forecastHorizon, ...circuit });
    if (initialPrediction && !initialPrediction.converged && !advanced) {
      throw new RangeError(initialPrediction.numericalFailure ?? 'Initial ventilation did not converge to periodic regional mechanics.');
    }
    const initial = initialPrediction?.converged ? initialPrediction : undefined;
    this.initialVolumes = [...(initial?.endExpiratoryVolumesL ?? equilibrium)];
    this.initialEndInspiratoryVolumes = initial?.endInspiratoryVolumesL ?? this.initialVolumes;
    if (scenario.equipmentFaults) {
      this.faults = new EquipmentFaultTimeline(scenario.equipmentFaults);
    }
    const requiresTube = scenario.equipmentFaults && [scenario.equipmentFaults.initial,
      ...scenario.equipmentFaults.events?.map((event) => event.changes) ?? []].some((step) => step?.secretions || step?.kink);
    this.mechanics = new ParallelMechanics(regions, this.initialVolumes, circuitResistanceCmH2OPerLps,
      { ...circuit, tube: circuit.tube ?? (requiresTube ? syntheticTube : undefined),
        fault: this.faults?.current(), initialState: initial?.dynamicState ??
          { circuitPressureCmH2O: settings.peepCmH2O, tissuePressureCmH2O: regions.map(() => 0) } });
    this.initialAutoPeepCmH2O = (this.mechanics.pressureEquilibrium().pressureCmH2O ?? settings.peepCmH2O) - settings.peepCmH2O;
    this.initialAero = this.mechanics.dynamics?.state().aeration;
    this.displayFractions = this.initialAero?.map((a) => a.fraction);
    this.initialInspiratoryAero = initial?.inspiratoryAeration ?? this.initialAero;
    this.initialInspiratoryTranspulmonary = initial?.regionalEndInspiratoryTranspulmonaryCmH2O ?? this.transpulmonary();
    this.expiratoryAeration = this.initialAero;
    this.gas = scenario.gasExchange ? new ParallelGas(regions, scenario.gasExchange,
      scenario.regionalExchangeConductanceLpm ?? 24, this.initialVolumes, undefined, undefined, this.mechanics.dynamics?.storage) : null;
    this.tidalStart = this.breathStart = this.openExpirationStart = this.endExpiration = this.initialVolumes;
    this.peepAtExpiration = settings.peepCmH2O;
    this.endExpirationPressure = this.mechanics.alveolarPressures();
    this.endExpirationRelaxed = this.mechanics.relaxedPressures();
    this.endExpirationExcess = this.mechanics.excessVolumes(this.peepAtExpiration);
    this.lastOutput = this.mechanics.output('expiration', settings.peepCmH2O);
    this.peaks = this.resetInflationPeaks();
    this.trackInflation(this.mechanics.volumesL);
    if (circuit.equipment) {
      this.circuitTrace.makeupFlowLps = [];
      this.circuitTrace.valveOpening = [];
      this.circuitTrace.targetPressureCmH2O = [];
    }
    if (circuit.tube || circuit.equipment) this.circuitTrace.trachealPressureCmH2O = [];
    this.traces = regions.map((region) => ({
      pressureCmH2O: [], flowLps: [], lungVolumeL: [], unrestrictedExpirationLps: [],
      ...(region.viscoelasticity?.enabled ? { elasticPressureCmH2O: [], viscoelasticPressureCmH2O: [] } : {}),
      ...(advanced ? { recruitmentFraction: [] } : {}),
    }));
    if (initial && !isFaulted(this.mechanics.dynamics?.fault) && !requiresTube)
      this.mechanicsCache.set(this.forecastKey(settings), { ...initial, fault: this.currentFaults });
  }

  private displayExcessVolumes(peep: number): number[] {
    if (!this.displayFractions) return this.mechanics.excessVolumes(peep);
    if (this.volumeReference?.peep !== peep) {
      this.volumeReference = { peep, volumes: this.mechanics.equilibriumVolumes(peep, this.displayFractions) };
    }
    return this.mechanics.volumesL.map((v, i) => v - this.volumeReference!.volumes[i]);
  }

  volumeAbovePeep(peep: number): number { return sum(this.displayExcessVolumes(peep)); }
  get sensorConnected(): boolean { return this.mechanics.dynamics?.fault?.connected !== false; }
  get totalDistendingVolumeL(): number { return sum(this.mechanics.volumesL); }
  inflationPeaks(completed = false): SimulationState['inflationPeaks'] {
    const peaks = completed ? this.lastPeaks : this.peaks;
    return peaks && { ...peaks, regions: peaks.regions.map((region) => ({ ...region })) };
  }

  private resetInflationPeaks() {
    return { totalAnatomicalGasVolumeL: 0, regions: this.mechanics.regions.map((r) => ({
      id: r.id, anatomicalGasVolumeL: 0, transpulmonaryPressureCmH2O: -Infinity,
    })) };
  }

  private trackInflation(volumes: readonly number[], step?: CoupledStep): void {
    const dynamics = this.mechanics.dynamics;
    const total = sum(volumes) + sum(this.mechanics.regions.map((r) => r.baselineGasVolumeL));
    this.peaks.totalAnatomicalGasVolumeL = Math.max(total, this.peaks.totalAnatomicalGasVolumeL);
    const check = (metric: 'anatomical-gas-volume' | 'transpulmonary-pressure', value: number, limit?: number, region?: string) => {
      if (limit !== undefined && value >= limit) this.inflationViolation ??= { type: 'inflation', metric, value, limit, region };
    };
    check('anatomical-gas-volume', total, this.inflationLimits?.maximumTotalAnatomicalGasVolumeL);
    for (let i = 0; i < volumes.length; i++) {
      const region = this.mechanics.regions[i];
      const gas = region.baselineGasVolumeL + volumes[i];
      const recoil = dynamics?.recoil(volumes[i], i, step?.aeration?.[i].fraction) ?? elasticPressure(volumes[i], region);
      const pressure = recoil + (step?.tissuePressureCmH2O[i] ?? dynamics?.tissue[i] ?? 0);
      const peak = this.peaks.regions[i];
      peak.anatomicalGasVolumeL = Math.max(peak.anatomicalGasVolumeL, gas);
      peak.transpulmonaryPressureCmH2O = Math.max(peak.transpulmonaryPressureCmH2O, pressure);
      const limits = this.inflationLimits?.regions?.[region.id];
      check('anatomical-gas-volume', gas, limits?.maximumAnatomicalGasVolumeL, region.name);
      check('transpulmonary-pressure', pressure, limits?.maximumTranspulmonaryPressureCmH2O, region.name);
    }
  }
  get intactMeasurementHold(): boolean { return this.intactHold && this.holdIntegrity && !this.holdIsolated; }
  get sensorInspiredVolumeL(): number | undefined { return this.faults ? this.connectorInspiredL : undefined; }
  get sensorVolumeL(): number | undefined { return this.faults ? this.connectorVolumeL : undefined; }
  get estimatedCircuitLossL(): number { return Math.max(0, this.circuitLossL); }
  get currentFaults() { return this.mechanics.dynamics?.fault; }
  get deliveredVolumeL(): number | undefined { return this.delivered ? sum(this.delivered) : undefined; }
  get hasAerationPhysics(): boolean { return this.mechanics.dynamics?.thoracicEnabled ?? false; }

  private transpulmonary(): number[] | undefined {
    const dynamics = this.mechanics.dynamics;
    if (dynamics?.thoracicEnabled) return this.mechanics.volumesL.map((v, i) => dynamics.recoil(v, i) + dynamics.tissue[i]);
  }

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
    this.holdIsolated = this.mechanics.dynamics?.aeration.some((a) => a.closed) ?? false;
    this.holdEventStart = this.mechanics.dynamics?.patencyEvents.length ?? 0;
    this.holdPressureRate = 0;
  }

  output(phase: RegionalPhase, peep: number, flow = 0, target: number | null = null) {
    this.lastOutput = this.mechanics.output(phase, peep, flow, target);
    return this.lastOutput;
  }

  private transport(phase: RegionalPhase) {
    const gas = this.gas;
    let sample: RegionalGasSample | undefined;
    const accept = (seconds: number, before: number[], changes: number[], circuit?: CircuitTransfer, state?: CoupledStep) => {
      this.trackInflation(before.map((volume, i) => volume + changes[i]), state);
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
      if (next.sensorConnected !== false) {
        next.lastValidSensorCo2MmHg = observed > 0 ? next.sensorCo2MmHg : sample?.lastValidSensorCo2MmHg;
      }
      next.sensorInterrupted = next.sensorConnected === false || sample?.sensorInterrupted;
      next.sensorExpiredAlveolarVolumeL = next.sensorConnected === false ? 0 : observed + earlierObserved;
      next.sensorObservedAlveolarVolumeL = observed + (sample?.sensorObservedAlveolarVolumeL ?? 0);
      next.emittedCo2MmHgL = (next.emittedCo2MmHgL ?? 0) + (sample?.emittedCo2MmHgL ?? 0);
      next.reinspiredCo2MmHgL = (next.reinspiredCo2MmHgL ?? 0) + (sample?.reinspiredCo2MmHgL ?? 0);
      next.netPulmonaryAdvectiveClearanceMmHgL = (next.netPulmonaryAdvectiveClearanceMmHgL ?? 0) +
        (sample?.netPulmonaryAdvectiveClearanceMmHgL ?? 0);
      next.expiredAlveolarVolumeL += sample?.expiredAlveolarVolumeL ?? 0;
      sample = next;
    };
    return { accept, sample: () => sample };
  }

  advance(phase: RegionalPhase, dt: number, peep: number, delivered = 0, sourceVolumeAt?: (offset: number) => number) {
    const transport = this.transport(phase);
    const fractions = this.holdFractions(phase);
    const before = this.mechanics.dynamics?.compliance ? this.mechanics.dynamics.pressure : this.lastOutput.pressureCmH2O;
    this.mechanics.step(phase, dt, peep, delivered, transport.accept, sourceVolumeAt);
    this.trackHold(phase, before, dt, peep, fractions);
    return transport.sample();
  }

  advanceControlled(phase: RegionalPhase, dt: number, settings: VentilatorSettings, elapsed: number,
    sourceVolumeAt: (offset: number) => number = () => 0) {
    const transport = this.transport(phase);
    const fractions = this.holdFractions(phase);
    const before = this.mechanics.dynamics!.pressure;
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
      this.trackHold(phase, before, seconds, settings.peepCmH2O, fractions);
      return { seconds, limited, peak, gas: transport.sample() };
    }
    const result = this.mechanics.stepControlled(phase, dt, settings, elapsed, sourceVolumeAt, transport.accept);
    this.trackHold(phase, before, result.seconds, settings.peepCmH2O, fractions);
    return { ...result, gas: transport.sample() };
  }

  private holdFractions(phase: RegionalPhase): number[] | undefined {
    return phase.endsWith('hold') ? this.mechanics.dynamics?.aeration.map((a) => a.fraction) : undefined;
  }

  private trackHold(phase: RegionalPhase, before: number, seconds: number, peep: number, fractions?: readonly number[]): void {
    const dynamics = this.mechanics.dynamics;
    if (!dynamics?.thoracicEnabled || !phase.endsWith('hold') || seconds <= 0) return;
    this.holdIsolated ||= dynamics.aeration.some((a) => a.closed) || dynamics.patencyEvents.slice(this.holdEventStart).some((e) => e.closed);
    const pressure = this.mechanics.output(phase, peep).pressureCmH2O;
    const relaxation = this.mechanics.regions.map((region, i) => {
      const volume = this.mechanics.volumesL[i];
      const recruitmentRate = fractions ? Math.abs(dynamics.recoil(volume, i) - dynamics.recoil(volume, i, fractions[i])) / seconds : 0;
      return Math.max(recruitmentRate, region.viscoelasticity?.enabled
        ? Math.abs(dynamics.tissue[i]) / region.viscoelasticity.relaxationTimeSeconds : 0);
    });
    this.holdPressureRate = Math.max(Math.abs(pressure - before) / seconds, ...relaxation);
  }

  beginBreath() {
    this.peaks = this.resetInflationPeaks();
    this.inflationViolation = undefined;
    this.trackInflation(this.mechanics.volumesL);
    this.cycleAeration = this.mechanics.dynamics?.state().aeration;
    this.mechanics.dynamics?.patencyEvents.splice(0);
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
    this.inspiratoryAeration = this.mechanics.dynamics?.state().aeration;
    this.tidalStartAeration = this.cycleAeration;
    this.inspiratoryTranspulmonary = this.transpulmonary();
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
    this.endExpirationRelaxed = this.mechanics.relaxedPressures();
    this.expiratoryAeration = this.mechanics.dynamics?.state().aeration;
    this.peepAtExpiration = peep;
    this.endExpirationExcess = this.mechanics.excessVolumes(peep);
    this.expired = this.endExpiration.map((volume, i) => this.openExpirationStart[i] - volume);
    this.lastEttExpiredL = this.ettExpiredL;
    return this.faults ? this.connectorExpiredL : sum(this.expired);
  }

  finishAerationCycle(): void {
    this.lastPeaks = this.peaks;
    if (!this.cycleAeration) return;
    this.lastAerationCycle = this.mechanics.dynamics!.aeration.map((a, i) => ({
      recruited: a.recruited - this.cycleAeration![i].recruited,
      derecruited: a.derecruited - this.cycleAeration![i].derecruited,
    }));
  }

  regionalWorsening(volumes = this.endExpiration, aeration = this.expiratoryAeration, pressures = this.endExpirationPressure,
    airwayPressure?: number): number {
    const dynamics = this.mechanics.dynamics;
    if (dynamics?.thoracicEnabled) {
      const communicating = aeration?.some((a) => a.closed)
        ? airwayPressure ?? this.mechanics.pressureEquilibrium().pressureCmH2O ?? this.peepAtExpiration : 0;
      return Math.max(0, ...volumes.map((v, i) => Math.max(
        v > this.initialVolumes[i] ? dynamics.recoil(v, i, aeration?.[i].fraction) -
          dynamics.recoil(this.initialVolumes[i], i, this.initialAero?.[i].fraction) : 0,
        aeration?.[i].closed ? pressures[i] - communicating : 0)));
    }
    return this.mechanics.regions.length > 1 ? Math.max(0, ...volumes.map((volume, i) =>
      elasticPressureDifference(volume, this.initialVolumes[i], this.mechanics.regions[i]))) : 0;
  }

  regionalOverdistension(volumes = this.endInspiration, aeration = this.inspiratoryAeration,
    transpulmonary = this.inspiratoryTranspulmonary): number {
    if (!volumes || !this.mechanics.nonlinearElasticity) return 0;
    const dynamics = this.mechanics.dynamics;
    if (dynamics?.thoracicEnabled) return Math.max(0, ...volumes.map((volume, i) => {
      const baseline = this.initialEndInspiratoryVolumes[i];
      if (volume <= baseline || dynamics.lungCompliance(volume, i, aeration?.[i].fraction) >=
          dynamics.lungCompliance(baseline, i, this.initialInspiratoryAero?.[i].fraction)) return 0;
      return (transpulmonary?.[i] ?? dynamics.recoil(volume, i, aeration?.[i].fraction)) -
        (this.initialInspiratoryTranspulmonary?.[i] ?? dynamics.recoil(baseline, i, this.initialInspiratoryAero?.[i].fraction));
    }));
    return Math.max(0, ...this.mechanics.regions.map((region, i) => {
      const baseline = this.initialEndInspiratoryVolumes[i];
      const volume = volumes[i];
      return volume > baseline && stiffnessRatio(volume, region) > stiffnessRatio(baseline, region)
        ? elasticPressureDifference(volume, baseline, region) : 0;
    }));
  }

  incompleteEquilibration(tolerance: number): boolean {
    if (!this.intactHold || !this.holdIntegrity || this.holdIsolated || this.holdPressureRate > 0.1) return true;
    const pressure = this.mechanics.alveolarPressures();
    const dynamics = this.mechanics.dynamics;
    if (dynamics?.compliance) {
      pressure.push(dynamics.pressure);
      const residual = Math.max(Math.abs(this.lastOutput.flowLps), ...this.lastOutput.regionalFlowsLps.map(Math.abs));
      if (residual > 0.5 / 60 || residual / dynamics.compliance > 0.1) return true;
    } else if (dynamics && this.mechanics.regions.some((region, i) => {
      const ve = region.viscoelasticity;
      const flow = this.lastOutput.regionalFlowsLps[i];
      const rate = flow / dynamics.lungCompliance(this.mechanics.volumesL[i], i) +
        (ve?.enabled ? ve.stiffnessCmH2OPerL * flow - dynamics.tissue[i] / ve.relaxationTimeSeconds : 0);
      return Math.abs(rate) > 0.1;
    })) {
      return true;
    }
    return Math.max(...pressure) - Math.min(...pressure) > tolerance;
  }

  regionalChanges(initialPeep: number) {
    const start = this.initialVolumes;
    const dynamics = this.mechanics.dynamics;
    return this.mechanics.regions.map((region, i) => ({
      id: region.id, name: region.name,
      initialAutoPeepCmH2O: (dynamics?.thoracicEnabled ? dynamics.recoil(start[i], i, this.initialAero?.[i].fraction) +
        dynamics.pleural(start) + pleuralOffset(region, dynamics.thorax) : elasticPressure(start[i], region)) - initialPeep,
      finalAutoPeepCmH2O: this.endExpirationRelaxed[i] - this.peepAtExpiration,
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
      thoracicMechanics: this.mechanics.dynamics?.thorax, maximumSeconds: this.forecastHorizon,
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
    const transpulmonary = this.transpulmonary();
    this.loops.record({
      timeSeconds, phase, volumeL: sum(volumes), pressureCmH2O: output.pressureCmH2O, flowLps: output.flowLps,
      sensorVolumeL: this.sensorVolumeL, lungFlowLps: this.faults ? sum(output.regionalFlowsLps) : undefined,
      regions: volumes.map((volumeL, i) => ({ volumeL, pressureCmH2O: pressures[i], flowLps: output.regionalFlowsLps[i],
        ...(transpulmonary ? { transpulmonaryPressureCmH2O: transpulmonary[i] } : {}) })),
    });
  }

  circuitSnapshot(settings: VentilatorSettings): SimulationState['circuit'] {
    const circuit = this.mechanics.dynamics;
    if (!circuit?.compliance) return undefined;
    const patient = this.mechanics.pressureEquilibrium();
    const closedSystem = this.mechanics.pressureEquilibrium(true);
    return {
      pressureCmH2O: circuit.pressure, storedVolumeL: circuit.storage,
      sourceFlowLps: this.lastOutput.sourceFlowLps ?? 0, patientFlowLps: this.lastOutput.flowLps,
      valveFlowLps: this.lastOutput.valveFlowLps ?? 0, patientOnlyEquilibriumCmH2O: patient.pressureCmH2O,
      closedSystemEquilibriumCmH2O: closedSystem.pressureCmH2O,
      ...(circuit.thoracicEnabled ? {
        patientEquilibriumStatus: patient.status === 'circuit-only' ? 'unavailable' : patient.status,
        circuitEquilibriumStatus: closedSystem.status,
        communicatingQuasiStaticComplianceLPerCmH2O: patient.quasiStaticComplianceLPerCmH2O,
      } : {}),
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

  pressureBreakdown(): readonly PressureBreakdownSample[] {
    return this.pressureSamples.slice();
  }

  record(timeSeconds: number, peep: number, proximalPressureCmH2O: number) {
    const pressures = this.mechanics.alveolarPressures();
    const excess = this.displayExcessVolumes(peep);
    const dynamics = this.mechanics.dynamics;
    const thorax = dynamics?.thorax;
    const sharedPleural = thorax?.enabled ? dynamics!.pleural(this.mechanics.volumesL) : undefined;
    const regionalPressure: PressureBreakdownSample['regions'][number][] = [];
    for (let i = 0; i < this.traces.length; i++) {
      const { pressureCmH2O, flowLps, lungVolumeL, unrestrictedExpirationLps, elasticPressureCmH2O, viscoelasticPressureCmH2O } = this.traces[i];
      pressureCmH2O.push({ timeSeconds, value: pressures[i] });
      flowLps.push({ timeSeconds, value: this.lastOutput.regionalFlowsLps[i] });
      lungVolumeL.push({ timeSeconds, value: excess[i] });
      unrestrictedExpirationLps.push({ timeSeconds, value: this.lastOutput.expiration?.[i].unrestrictedFlowLps ?? null });
      const stress = dynamics?.tissue[i] ?? 0;
      const pleuralPressureCmH2O = sharedPleural === undefined ? undefined : sharedPleural + pleuralOffset(this.mechanics.regions[i], thorax);
      const elasticRecoilCmH2O = pressures[i] - stress - (pleuralPressureCmH2O ?? 0);
      regionalPressure.push({
        alveolarPressureCmH2O: pressures[i], elasticRecoilCmH2O, tissueStressCmH2O: stress,
        pleuralPressureCmH2O, isolated: dynamics?.aeration[i].closed ?? false,
      });
      elasticPressureCmH2O?.push({ timeSeconds, value: elasticRecoilCmH2O });
      viscoelasticPressureCmH2O?.push({ timeSeconds, value: stress });
      const recruitment = this.traces[i].recruitmentFraction;
      recruitment?.push({ timeSeconds, value: dynamics!.aeration[i].fraction });
      for (const points of [pressureCmH2O, flowLps, lungVolumeL, unrestrictedExpirationLps, elasticPressureCmH2O, viscoelasticPressureCmH2O, recruitment]) {
        if (!points) continue;
        while (points.length > 1 && points[0].timeSeconds < timeSeconds - WAVEFORM_WINDOW_SECONDS) points.shift();
      }
    }
    const fault = this.currentFaults;
    this.pressureSamples.push({
      timeSeconds, proximalPressureCmH2O, setPeepCmH2O: peep,
      trachealPressureCmH2O: this.lastOutput.trachealPressureCmH2O === undefined
        ? proximalPressureCmH2O : this.lastOutput.trachealPressureCmH2O,
      ettState: fault?.connected === false ? 'disconnected' : tubeClosed(fault) ? 'occluded' : 'patent',
      regions: regionalPressure,
    });
    while (this.pressureSamples.length > 1 && this.pressureSamples[0].timeSeconds < timeSeconds - WAVEFORM_WINDOW_SECONDS) {
      this.pressureSamples.shift();
    }
    const circuit = this.mechanics.dynamics;
    if (circuit?.compliance) {
      this.circuitTrace.sourceFlowLps.push({ timeSeconds, value: this.lastOutput.sourceFlowLps ?? 0 });
      this.circuitTrace.valveFlowLps.push({ timeSeconds, value: this.lastOutput.valveFlowLps ?? 0 });
      this.circuitTrace.storedVolumeL.push({ timeSeconds, value: circuit.storage });
      this.circuitTrace.makeupFlowLps?.push({ timeSeconds, value: this.lastOutput.makeupFlowLps ?? 0 });
      this.circuitTrace.valveOpening?.push({ timeSeconds, value: this.lastOutput.valveOpening ?? 0 });
      this.circuitTrace.trachealPressureCmH2O?.push({ timeSeconds, value: this.lastOutput.trachealPressureCmH2O === undefined
        ? this.lastOutput.pressureCmH2O : this.lastOutput.trachealPressureCmH2O });
      this.circuitTrace.targetPressureCmH2O?.push({ timeSeconds, value: this.lastOutput.targetPressureCmH2O ?? null });
      for (const trace of Object.values(this.circuitTrace)) {
        if (!trace) continue;
        while (trace.length > 1 && trace[0].timeSeconds < timeSeconds - WAVEFORM_WINDOW_SECONDS) trace.shift();
      }
    }
  }

  snapshot(includeTraces: boolean, includeRecruitmentTrends = false): RegionalMechanicsState[] {
    const pressure = this.mechanics.alveolarPressures();
    const co2 = this.gas?.regionalCo2MmHg(this.mechanics.volumesL);
    const expiration = this.lastOutput.expiration ?? this.mechanics.expirationDiagnostics();
    const passiveVolumes = this.mechanics.equilibriumVolumes(this.peepAtExpiration);
    const dynamics = this.mechanics.dynamics;
    const advanced = dynamics?.thoracicEnabled;
    const sharedPleuralCmH2O = advanced ? dynamics.pleural(this.mechanics.volumesL) : 0;
    return this.mechanics.regions.map((region, i) => {
      const volume = this.mechanics.volumesL[i];
      const endInspiration = this.endInspiration?.[i] ?? null;
      const fraction = dynamics?.aeration[i].fraction ?? 1;
      const compliance = advanced ? dynamics.lungCompliance(volume, i) : instantaneousCompliance(volume, region);
      const pressureRise = endInspiration === null ? 0 : advanced
        ? dynamics.recoil(endInspiration, i, this.inspiratoryAeration?.[i].fraction) -
          dynamics.recoil(this.tidalStart[i], i, this.tidalStartAeration?.[i].fraction)
        : elasticPressureDifference(endInspiration, this.tidalStart[i], region);
      const stiffness = advanced ? fraction * region.complianceLPerCmH2O / compliance : stiffnessRatio(volume, region);
      const stress = this.mechanics.dynamics?.tissue[i] ?? 0;
      const pleural = sharedPleuralCmH2O + pleuralOffset(region, dynamics?.thorax);
      return {
        id: region.id, name: region.name,
        volumeL: volume, flowLps: this.lastOutput.regionalFlowsLps[i],
        alveolarPressureCmH2O: pressure[i], alveolarCo2MmHg: co2?.[i] ?? null,
        elasticPressureCmH2O: pressure[i] - stress - pleural, viscoelasticPressureCmH2O: stress,
        endExpiratoryAlveolarPressureCmH2O: this.endExpirationPressure[i],
        endExpiratoryElasticPressureCmH2O: advanced ? dynamics.recoil(this.endExpiration[i], i, this.expiratoryAeration?.[i].fraction) : this.endExpirationRelaxed[i],
        expiratoryTimeConstantSeconds: regionalTauSeconds(region),
        expiration: { ...expiration[i] },
        endInspiratoryVolumeL: endInspiration, endExpiratoryVolumeL: this.endExpiration[i],
        endExpiratoryExcessVolumeL: this.endExpirationExcess[i],
        inspiredVolumeL: this.delivered?.[i] ?? null, expiredVolumeL: this.expired?.[i] ?? null,
        autoPeepCmH2O: this.endExpirationRelaxed[i] - this.peepAtExpiration,
        ...(advanced ? { aeration: {
          sharedPleuralCmH2O, pleuralCmH2O: pleural, transpulmonaryCmH2O: pressure[i] - pleural, fraction,
          airwayClosed: dynamics.aeration[i].closed, recruitedCapacityLPerCmH2O: fraction * region.complianceLPerCmH2O,
          chestWallComplianceLPerCmH2O: dynamics.thorax?.enabled ? dynamics.thorax.chestWallComplianceLPerCmH2O : undefined,
          trappedVolumeL: volume - passiveVolumes[i],
          isolatedGasVolumeL: dynamics.aeration[i].closed ? region.baselineGasVolumeL + volume : 0,
          lastCycle: this.lastAerationCycle?.[i],
        } } : {}),
        elastic: {
          referenceComplianceLPerCmH2O: region.complianceLPerCmH2O,
          instantaneousComplianceLPerCmH2O: compliance,
          endExpiratoryComplianceLPerCmH2O: advanced ? dynamics.lungCompliance(this.endExpiration[i], i, this.expiratoryAeration?.[i].fraction)
            : instantaneousCompliance(this.endExpiration[i], region),
          endInspiratoryComplianceLPerCmH2O: endInspiration === null ? null : advanced
            ? dynamics.lungCompliance(endInspiration, i, this.inspiratoryAeration?.[i].fraction) : instantaneousCompliance(endInspiration, region),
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
          ...(advanced ? {
            recruitmentFraction: includeTraces || (includeRecruitmentTrends && region.recruitment?.enabled)
              ? this.traces[i].recruitmentFraction?.slice() : undefined,
          } : {}),
        },
      };
    });
  }

  get totalTrappedVolumeL(): number {
    return sum(this.endExpirationExcess);
  }

  private forecastKey(settings: VentilatorSettings): string {
    const fault = this.currentFaults;
    const key = settingsKey(settings) + (fault && isFaulted(fault) ? JSON.stringify(fault) : '');
    if (!this.statefulAeration) return key;
    const { aeration, ...dynamics } = this.mechanics.dynamics!.state();
    // A closed branch can retain different gas volumes at identical settings and patency.
    return key + JSON.stringify([this.mechanics.volumesL, dynamics, aeration?.map((
      { fraction, closed, openingExposure, closingExposure }) => [fraction, closed, openingExposure, closingExposure])]);
  }
}

function settingsKey(settings: VentilatorSettings) {
  const { tidalVolumeL, respiratoryRateBpm, peepCmH2O, inspiratoryFlowLps,
    flowPattern, inspiratoryPauseSeconds, inspiratoryRiseTimeSeconds } = settings;
  const rise = flowPattern === 'sine' ? 0 : inspiratoryRiseTimeSeconds ?? 0;
  return [tidalVolumeL, respiratoryRateBpm, peepCmH2O, inspiratoryFlowLps, flowPattern ?? 'square', inspiratoryPauseSeconds, rise,
    JSON.stringify(settings.ventilation ?? { mode: 'VCV' }), settings.inspiratoryPressureCutoffCmH2O].join('|');
}
