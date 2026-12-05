import type { GasExchangeConfiguration, GasExchangeState, ScenarioCompletionBlocker, SimulationError, VentilatorSettings, WaveformPoint } from '../domain';

export const CO2_CONVERSION = 0.863;
const EPSILON = 1e-9;
const TREND_WINDOW_SECONDS = 300;

export function estimateAlveolarVentilationLpm(tidalVolumeL: number, rateBpm: number, deadSpaceL: number): number {
  return Math.max(0, tidalVolumeL - deadSpaceL) * rateBpm;
}

export function predictAlveolarCo2MmHg(ventilationLpm: number, productionMlPerMin: number): number | null {
  const predicted = CO2_CONVERSION * productionMlPerMin / ventilationLpm;
  return ventilationLpm > 0 && Number.isFinite(predicted) ? predicted : null;
}

export function requiredAlveolarVentilationLpm(productionMlPerMin: number, targetCo2MmHg: number): number {
  return CO2_CONVERSION * productionMlPerMin / targetCo2MmHg;
}

export function effectiveExpiredVolumeL(totalExpiredL: number, deadSpaceL: number): number {
  return Math.max(0, totalExpiredL - deadSpaceL);
}

/** Exact update with interval-average effective ventilation. Inputs use seconds and litres. */
export function integrateAlveolarCo2(
  currentMmHg: number,
  durationSeconds: number,
  alveolarExpiredL: number,
  productionMlPerMin: number,
  distributionVolumeL: number,
): number {
  const source = CO2_CONVERSION * productionMlPerMin * durationSeconds / (60 * distributionVolumeL);
  const turnover = alveolarExpiredL / distributionVolumeL;
  if (turnover === 0) return currentMmHg + source;
  return currentMmHg * Math.exp(-turnover) + source * (-Math.expm1(-turnover) / turnover);
}

export function validateGasExchangeConfiguration(configuration: GasExchangeConfiguration): void {
  const { safety, completion } = configuration;
  const airway = configuration.airwayTransport;
  if (airway && [airway.regionalDeadSpaceFraction, airway.mixingFraction]
    .some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new RangeError('Airway partition and mixing fractions must be between zero and one.');
  }
  if ([safety.minimumEffectiveVentilationLpm, safety.minimumSensorAlveolarSampleL]
    .some((value) => value !== undefined && (!Number.isFinite(value) || value <= 0))) {
    throw new RangeError('Ventilation credit and sensor sample limits must be finite and positive.');
  }
  const positiveInputs = [
    configuration.co2ProductionMlPerMin, configuration.co2DistributionVolumeL,
    ...Object.values(safety), ...Object.values(completion),
  ];
  if (positiveInputs.some((value) => !Number.isFinite(value) || value <= 0) ||
      [configuration.deadSpaceL, configuration.initialAlveolarCo2MmHg].some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Gas exchange parameters must be finite, with positive volumes, rates and safety limits.');
  }
  if (safety.warningMmHg >= safety.sustainedMmHg || safety.sustainedMmHg >= safety.criticalMmHg ||
      safety.noVentilationWarningSeconds >= safety.noVentilationFailureSeconds ||
      completion.minimumTidalVolumeL > completion.maximumTidalVolumeL ||
      completion.maximumCo2MmHg >= safety.sustainedMmHg) {
    throw new RangeError('Gas exchange warning, failure and completion limits are inconsistent.');
  }
}

type GasExchangeFailure = Extract<SimulationError, { type: 'co2' }>;

export interface RegionalGasSample {
  systemicCo2MmHg: number;
  expiredAlveolarVolumeL: number;
  sensorCo2MmHg: number;
  sensorExpiredAlveolarVolumeL?: number;
  sensorConnected?: boolean;
  sensorInterrupted?: boolean;
  sensorObservedAlveolarVolumeL?: number;
  lastValidSensorCo2MmHg?: number;
  emittedCo2MmHgL?: number;
  reinspiredCo2MmHgL?: number;
  netPulmonaryAdvectiveClearanceMmHgL?: number;
}

const emptyTransport = () => ({ distalAlveolarGasL: 0, sensorAlveolarGasL: 0, emittedCo2MmHgL: 0,
  reinspiredCo2MmHgL: 0, netPulmonaryAdvectiveClearanceMmHgL: 0 });

/** Tracks clearance and safety independently of the compartment mechanics. */
export class GasExchangeModel {
  private alveolarCo2: number;
  private peakCo2ThisBreath: number;
  private expiredVolumeL = 0;
  private transport = emptyTransport();
  private lastBreathTransport?: ReturnType<typeof emptyTransport>;
  private nominalCycleSeconds = 0;
  private breathCredited = false;
  private lastAlveolarSensorCo2: number | null = null;
  private eligibleSensorVolumeL = 0;
  private breathStartedAtSeconds = 0;
  private lastBreathVentilation: number | null = null;
  private previousEndExpiratoryCo2: number;
  private secondsWithoutVentilation = 0;
  private invalidExpiration = false;
  private sustainedExposure = 0;
  private criticalExposure = 0;
  private recoveryActive = false;
  private recoverySecondsUsed = 0;
  private recoveryBaselineCo2 = 0;
  private recoveryBreathsObserved = 0;
  private recoveryConfirmed = false;
  private trend: WaveformPoint[];
  capnographyMmHg = 0;

  constructor(
    private readonly configuration: GasExchangeConfiguration,
    private readonly systemicForecast?: (settings: VentilatorSettings) => number | null,
    private readonly observeWhenForecastUnavailable = false,
  ) {
    validateGasExchangeConfiguration(configuration);
    this.alveolarCo2 = configuration.initialAlveolarCo2MmHg;
    this.peakCo2ThisBreath = this.alveolarCo2;
    this.previousEndExpiratoryCo2 = this.alveolarCo2;
    this.trend = [{ timeSeconds: 0, value: this.alveolarCo2 }];
  }

  getSnapshot(): GasExchangeState {
    const safety = this.configuration.safety;
    return {
      alveolarCo2MmHg: this.alveolarCo2,
      ...(this.systemicForecast ? { systemicCo2MmHg: this.alveolarCo2 } : {}),
      lastBreathAlveolarVentilationLpm: this.lastBreathVentilation,
      ...(this.lastBreathTransport ? { lastBreathTransport: { ...this.lastBreathTransport } } : {}),
      trend: this.trend.map((point) => ({ ...point })),
      warningActive: this.alveolarCo2 > safety.warningMmHg,
      noVentilationAlarm: this.invalidExpiration || this.secondsWithoutVentilation >= safety.noVentilationWarningSeconds,
      secondsWithoutEffectiveVentilation: this.secondsWithoutVentilation,
      sustainedExposureSeconds: this.sustainedExposure,
      criticalExposureSeconds: this.criticalExposure,
      recoveryActive: this.recoveryActive,
    };
  }

  startBreath(timeSeconds: number, nominalCycleSeconds = 0): void {
    this.expiredVolumeL = 0;
    this.transport = emptyTransport();
    this.nominalCycleSeconds = nominalCycleSeconds;
    this.breathCredited = false;
    this.lastAlveolarSensorCo2 = null;
    this.eligibleSensorVolumeL = 0;
    this.peakCo2ThisBreath = this.alveolarCo2;
    this.breathStartedAtSeconds = timeSeconds;
  }

  advance(durationSeconds: number, timeSeconds: number, expiredVolumeL?: number, sandbox = false,
    regional?: RegionalGasSample, measurementHold = false): GasExchangeFailure | null {
    const { co2ProductionMlPerMin, co2DistributionVolumeL, deadSpaceL } = this.configuration;
    let alveolarExpiredL = 0;
    if (regional) {
      alveolarExpiredL = regional.expiredAlveolarVolumeL;
      const observed = regional.sensorConnected === false ? 0 : regional.sensorExpiredAlveolarVolumeL ?? alveolarExpiredL;
      this.transport.distalAlveolarGasL += alveolarExpiredL;
      this.transport.sensorAlveolarGasL += regional.sensorObservedAlveolarVolumeL ?? observed;
      this.transport.emittedCo2MmHgL += regional.emittedCo2MmHgL ?? 0;
      this.transport.reinspiredCo2MmHgL += regional.reinspiredCo2MmHgL ?? 0;
      this.transport.netPulmonaryAdvectiveClearanceMmHgL += regional.netPulmonaryAdvectiveClearanceMmHgL ?? 0;
      if (regional.sensorInterrupted || regional.sensorConnected === false) {
        this.lastAlveolarSensorCo2 = null;
        this.eligibleSensorVolumeL = 0;
      }
      if (observed > EPSILON) {
        this.eligibleSensorVolumeL += observed;
        this.lastAlveolarSensorCo2 = regional.lastValidSensorCo2MmHg ?? regional.sensorCo2MmHg;
      }
    } else if (expiredVolumeL !== undefined && expiredVolumeL > this.expiredVolumeL) {
      alveolarExpiredL = effectiveExpiredVolumeL(expiredVolumeL, deadSpaceL) -
        effectiveExpiredVolumeL(this.expiredVolumeL, deadSpaceL);
      this.expiredVolumeL = expiredVolumeL;
    }

    this.alveolarCo2 = regional?.systemicCo2MmHg ?? integrateAlveolarCo2(
      this.alveolarCo2, durationSeconds, alveolarExpiredL, co2ProductionMlPerMin, co2DistributionVolumeL,
    );
    this.peakCo2ThisBreath = Math.max(this.peakCo2ThisBreath, this.alveolarCo2);
    this.capnographyMmHg = regional?.sensorCo2MmHg ?? (alveolarExpiredL > 0 ? this.alveolarCo2 : 0);
    const clearance = regional ? this.transport.distalAlveolarGasL : effectiveExpiredVolumeL(this.expiredVolumeL, deadSpaceL);
    const minimumL = (this.configuration.safety.minimumEffectiveVentilationLpm ?? 0) * (this.nominalCycleSeconds || 1) / 60;
    const meaningful = minimumL > 0 ? !this.breathCredited && clearance >= minimumL : alveolarExpiredL > (regional ? EPSILON : 0);
    if (meaningful) {
      this.breathCredited = true;
      this.secondsWithoutVentilation = 0;
      this.invalidExpiration = false;
    } else if (!measurementHold) {
      this.secondsWithoutVentilation += durationSeconds;
    }

    const failure = sandbox ? null : this.advanceSafety(durationSeconds, timeSeconds);
    if (failure || timeSeconds - this.trend.at(-1)!.timeSeconds + EPSILON >= 1) {
      this.trend.push({ timeSeconds, value: this.alveolarCo2 });
      if (timeSeconds - this.trend[0].timeSeconds > TREND_WINDOW_SECONDS) this.trend.shift();
    }
    return failure;
  }

  finishExpiration(): number | null {
    this.invalidExpiration = this.systemicForecast
      ? this.transport.distalAlveolarGasL <= EPSILON
      : this.expiredVolumeL <= this.configuration.deadSpaceL + EPSILON;
    this.observeRecovery();
    this.previousEndExpiratoryCo2 = this.alveolarCo2;
    if (this.systemicForecast) return this.eligibleSensorVolumeL > (this.configuration.safety.minimumSensorAlveolarSampleL ?? EPSILON)
      ? this.lastAlveolarSensorCo2 : null;
    return this.invalidExpiration ? null : this.alveolarCo2;
  }

  completeBreath(timeSeconds: number): void {
    const { deadSpaceL } = this.configuration;
    const seconds = timeSeconds - this.breathStartedAtSeconds;
    if (this.systemicForecast) this.lastBreathTransport = { ...this.transport };
    const expiredAlveolarL = this.systemicForecast ? this.transport.distalAlveolarGasL : effectiveExpiredVolumeL(this.expiredVolumeL, deadSpaceL);
    this.lastBreathVentilation = seconds > 0 ? expiredAlveolarL * 60 / seconds : 0;
  }

  completionBlockers(settings: VentilatorSettings, deliveredTidalVolumeL: number, mechanicsForecastAvailable: boolean): ScenarioCompletionBlocker[] {
    const { completion } = this.configuration;
    const blockers: ScenarioCompletionBlocker[] = [];
    if (deliveredTidalVolumeL + EPSILON < completion.minimumTidalVolumeL ||
        deliveredTidalVolumeL - EPSILON > completion.maximumTidalVolumeL) blockers.push('tidal-volume');
    const enoughVentilation = (this.lastBreathVentilation ?? 0) >= completion.minimumAlveolarVentilationLpm;
    if (this.invalidExpiration) blockers.push('invalid-expiration');
    else if (!enoughVentilation) blockers.push('alveolar-ventilation');
    if (this.peakCo2ThisBreath > completion.maximumCo2MmHg) {
      blockers.push('current-co2');
    } else if (!this.invalidExpiration && enoughVentilation && mechanicsForecastAvailable) {
      const predicted = this.prediction(settings);
      if (predicted === null || !Number.isFinite(predicted)) blockers.push('co2-forecast-unavailable');
      else if (predicted > completion.maximumCo2MmHg) blockers.push('projected-co2');
    }
    return blockers;
  }

  get needsRecoveryForecast(): boolean {
    const { safety } = this.configuration;
    return this.alveolarCo2 > safety.sustainedMmHg && this.recoverySecondsUsed < safety.maximumRecoveryEvaluationSeconds;
  }

  evaluateSettings(previous: VentilatorSettings, next: VentilatorSettings): void {
    const { safety } = this.configuration;
    if (!this.needsRecoveryForecast) return;
    const before = this.prediction(previous) ?? Infinity;
    const forecast = this.prediction(next);
    const observedTrial = forecast === null && this.observeWhenForecastUnavailable;
    const after = forecast ?? Infinity;
    const predictsRecovery = after < safety.sustainedMmHg && this.alveolarCo2 - after >= safety.minimumRecoveryDropMmHg;
    if (!predictsRecovery && !observedTrial) {
      this.recoveryActive = false;
    } else if (!this.recoveryActive && (observedTrial || before - after >= safety.minimumRecoveryDropMmHg)) {
      this.recoveryActive = true;
      this.recoveryBaselineCo2 = this.previousEndExpiratoryCo2;
      this.recoveryBreathsObserved = 0;
      this.recoveryConfirmed = false;
    }
  }

  private observeRecovery(): void {
    if (!this.recoveryActive) return;
    this.recoveryBreathsObserved += 1;
    const baseline = this.recoveryConfirmed ? this.previousEndExpiratoryCo2 : this.recoveryBaselineCo2;
    const meaningfulDrop = baseline - this.alveolarCo2 >= this.configuration.safety.minimumRecoveryDropMmHg;
    if (this.invalidExpiration) this.recoveryActive = false;
    else if (meaningfulDrop) this.recoveryConfirmed = true;
    // A revised breath can transiently retain more of its delivered volume.
    // Allow a second expiration to show a net drop before resuming the timer.
    else if (this.recoveryConfirmed || this.recoveryBreathsObserved >= 2) this.recoveryActive = false;
  }

  clearSafetyTimers(): void {
    this.sustainedExposure = 0;
    this.criticalExposure = 0;
    this.recoveryActive = false;
    this.recoverySecondsUsed = 0;
  }

  private prediction(settings: VentilatorSettings): number | null {
    if (this.systemicForecast) return this.systemicForecast(settings);
    const ventilation = estimateAlveolarVentilationLpm(
      settings.tidalVolumeL, settings.respiratoryRateBpm, this.configuration.deadSpaceL,
    );
    return predictAlveolarCo2MmHg(ventilation, this.configuration.co2ProductionMlPerMin);
  }

  private advanceSafety(seconds: number, timeSeconds: number): GasExchangeFailure | null {
    const safety = this.configuration.safety;
    if (this.alveolarCo2 > safety.sustainedMmHg) {
      const pausedSeconds = this.recoveryActive
        ? Math.min(seconds, Math.max(0, safety.maximumRecoveryEvaluationSeconds - this.recoverySecondsUsed))
        : 0;
      this.recoverySecondsUsed += pausedSeconds;
      this.sustainedExposure += seconds - pausedSeconds;
      if (this.recoverySecondsUsed + EPSILON >= safety.maximumRecoveryEvaluationSeconds) this.recoveryActive = false;
    } else {
      this.sustainedExposure = 0;
      this.recoveryActive = false;
      if (this.peakCo2ThisBreath <= safety.warningMmHg) this.recoverySecondsUsed = 0;
    }
    this.criticalExposure = this.alveolarCo2 > safety.criticalMmHg ? this.criticalExposure + seconds : 0;

    const detail = { type: 'co2' as const, timeSeconds, alveolarCo2MmHg: this.alveolarCo2 };
    if (this.criticalExposure + EPSILON >= safety.criticalDurationSeconds) {
      return { ...detail, reason: 'critical-hypercapnia', durationSeconds: this.criticalExposure, thresholdMmHg: safety.criticalMmHg };
    }
    if (this.secondsWithoutVentilation + EPSILON >= safety.noVentilationFailureSeconds) {
      return { ...detail, reason: 'no-effective-ventilation', durationSeconds: this.secondsWithoutVentilation, thresholdMmHg: null };
    }
    if (this.sustainedExposure + EPSILON >= safety.sustainedDurationSeconds) {
      return { ...detail, reason: 'sustained-hypercapnia', durationSeconds: this.sustainedExposure, thresholdMmHg: safety.sustainedMmHg };
    }
    return null;
  }
}
