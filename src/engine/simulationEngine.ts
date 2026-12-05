import { ArdsAssessment } from './ardsAssessment';
import { PreloadAssessment } from './preloadAssessment';
import type { PreloadBedsideCheck } from '../domain';
import { calculatePredictedBodyWeightKg } from './tidalVolumeSafety';
import type {
  FlowPattern,
  HoldMode,
  MandatoryVentilationMode,
  PatientTrigger,
  ManeuverEvent,
  MeasurementRecord,
  RespiratoryPhase,
  ScenarioCompletionBlocker,
  SimulationError,
  SimulationErrorType,
  SimulationMeasurements,
  SimulationScenario,
  SimulationState,
  SimulationStatus,
  PressureSupportCycle,
  PressureSupportSettings,
  SpontaneousBreathingSettings,
  VentilatorSettings,
} from '../domain';
import { GasExchangeModel, type RegionalGasSample } from './gasExchange';
import { tubeClosed, type EquipmentAssessmentKind, type EquipmentAssessmentResult, type EquipmentIntervention } from './equipmentFaults';
import { RegionalLungModel } from './regionalLungModel';
import type { RegionalForecastExecutor } from './regionalForecast';
import { alarmPairs, alarmThreshold, highAirwayPressureLimit, pressureCutoffOffsetCmH2O, supportedAlarmPairs, validateAlarmLimits, type AlarmPair } from './alarmLimits';
import { EquipmentAlarmMonitor, nominalSourceVolume, scheduledExpiration, targetPressure } from './ventilatorController';
import { backupSettings, InspiratoryTriggerDetector, PressureSupportController, shouldFlowCycle, supportedBreathSettings } from './pressureSupport';
import { SpontaneousDrive } from './spontaneousDrive';
import { DyssynchronyMonitor } from './dyssynchrony';
import { assessmentHistorySeconds, DyssynchronyAssessment } from './dyssynchronyAssessment';
import { normalizedInspiredVolume, normalizedInspiratoryFlow, peakPressureFraction } from './inspiratoryFlow';
import {
  calculateAutoPeepCmH2O,
  validateAutoPeepSafetyRules,
} from './autoPeepSafety';
import {
  calculateSafetyEquivalentAutoPeepCmH2O,
  predictSteadyStateHyperinflation,
} from './hyperinflationSafety';
import {
  calculateAlveolarPressureCmH2O,
  calculateAirwayPressure,
  calculateTimeConstant,
  integratePassiveExpiration,
  rebaseLungVolumeForPeepChange,
} from './respiratoryMechanics';
import {
  calculateAirwayResistance,
  calculateDynamicCompliance,
  calculateDrivingPressure,
  calculateStaticCompliance,
  createEmptyMeasurements,
  createMeasurementRecord,
} from './measurements';
import {
  cloneWaveformSeries,
  createWaveformSeries,
  pushWaveformSample,
  SIMULATION_SAMPLE_INTERVAL_SECONDS,
  WAVEFORM_WINDOW_SECONDS,
  type WaveformSample,
} from './waveformGenerator';
import {
  calculateBreathTiming,
  calculateInspiratoryExpiratoryRatio,
  type BreathTiming,
  SettingsValidationError,
  validateVentilatorSettings,
} from './volumeControl';

const MAX_HOLD_DURATION_SECONDS = 10;
const HIGH_PEAK_PRESSURE_ABOVE_PEEP_CMH2O = 30;
const EPSILON = 1e-10;
const SAFETY_COMPARISON_EPSILON = 1e-9;

export type SimulationMonitorSnapshot = Pick<SimulationState,
  'simulationTimeSeconds' | 'activeSettings' | 'holdActive' | 'holdRequest' | 'waveforms' | 'measurements' |
  'autoPeepSafety' | 'activeEquipmentAlarms' | 'lastHighPressureAlarmAtSeconds' | 'pressureLimitedBreath' |
  'error' | 'sandboxMode' | 'regions' | 'circuitTraces' | 'pressureBreakdown' | 'cardiovascular' | 'oxygenation' |
  'measurementHistory' | 'spontaneousBreathing'>;

interface OutputSample {
  pressureCmH2O: number;
  flowLps: number;
  regionalFlowsLps?: number[];
}

interface CurrentBreath {
  number: number;
  startVolumeL: number;
  startLungVolumeL: number;
  endInspiratoryVolumeL: number | null;
  peakRecord: MeasurementRecord | null;
  plateauRecord: MeasurementRecord | null;
  totalPeepRecord: MeasurementRecord | null;
  plateauHoldVolumeL?: number;
  totalPeepHoldVolumeL?: number;
  plateauCandidateCmH2O: number | null;
  totalPeepCandidateCmH2O: number | null;
  exhaledVolumeRecord: MeasurementRecord | null;
  endExpiratoryPressureCmH2O?: number;
  inspiratoryFlowLps: number;
  flowPattern: FlowPattern;
  timing: BreathTiming;
  riseFraction: number;
  peakPressureAt: number;
  peakPatientFlowLps: number;
  startTimeSeconds: number;
  actualExpirationSeconds: number;
  supported: boolean;
  psvDeliveryMode?: MandatoryVentilationMode;
  expirationStartedAtSeconds?: number;
}

type BreathStart = PatientTrigger['kind'] | 'backup';

/** Deterministic ventilation with a fixed display clock and refined solver steps. */
export class SimulationEngine {
  private state: Omit<SimulationState,
    'gasExchange' | 'regions' | 'totalTrappedVolumeL' | 'regionalGasInventory' | 'ventilatorLoops' | 'regionalPredictionLimits'>;
  private gasExchange: GasExchangeModel | null;
  private regional: RegionalLungModel | null;
  private forecastExecutor?: RegionalForecastExecutor;
  private pendingForecastRecovery?: VentilatorSettings;
  private accumulatorSeconds = 0;
  private sampleIndex = 0;
  private waveformStepEndTime = 0;
  private currentBreath: CurrentBreath | null = null;
  private holdStartedAtSeconds: number | null = null;
  private pressureAssessment = { currentMaximum: 0, previousMaximum: 0, assessed: false, attempted: false, incomplete: 0, previousIncomplete: 0 };
  private equipmentAlarm: EquipmentAlarmMonitor;
  private lastOutput: OutputSample;
  private drive?: SpontaneousDrive;
  private pressureSupport?: PressureSupportController;
  private assistTrigger?: InspiratoryTriggerDetector;
  private firstAssistDeadline?: number;
  private dyssynchrony?: DyssynchronyMonitor;
  private dyssynchronyAssessment?: DyssynchronyAssessment;
  private holdInvolvedEffort = false;
  private ards?: ArdsAssessment;
  private preload?: PreloadAssessment;
  private ardsBreathTotalPeep: number | null = null;
  private ardsCutoffChangedOnBreath: number | null = null;

  private readonly ticksPerSecond: number;
  private readonly delayedEtCo2Alarm: boolean;

  constructor(private readonly scenario: SimulationScenario, private readonly startInSandbox = false,
    private readonly sampleIntervalSeconds = SIMULATION_SAMPLE_INTERVAL_SECONDS) {
    if (sampleIntervalSeconds !== 0.01 && sampleIntervalSeconds !== 0.005) {
      throw new RangeError('Use a 10 ms or 5 ms simulation step.');
    }
    this.ticksPerSecond = 1 / sampleIntervalSeconds;
    const alarmRules = scenario.ventilatorEquipment?.alarmRules;
    this.delayedEtCo2Alarm = Boolean(alarmRules?.['high-etco2']?.delaySeconds || alarmRules?.['low-etco2']?.delaySeconds);
    if ((scenario.bloodGas && (!scenario.cardiovascular || !scenario.compartments?.length)) ||
        ((scenario.ardsAssessment || scenario.preloadAssessment) && !scenario.bloodGas)) {
      throw new RangeError('Blood gas simulation requires regional circulation, and blood gas assessments require a gas model.');
    }
    if (scenario.cardiovascular && !scenario.compartments?.length) throw new RangeError('Circulation requires regional compartments.');
    const settings = this.withPressureCutoff(copySettings(scenario.initialSettings));
    const settingsError = validateVentilatorSettings(settings) ?? validateAlarmLimits(scenario, settings);
    if (settingsError) throw new SettingsValidationError(settingsError);
    const safetyRulesError = validateAutoPeepSafetyRules(scenario.autoPeepSafetyRules);
    if (safetyRulesError) throw new RangeError(safetyRulesError);
    if ((scenario.expiratoryCircuitResistanceCmH2OPerLps || scenario.circuitComplianceLPerCmH2O ||
        scenario.complianceCompensationMaxFlowLps || scenario.ventilatorEquipment || scenario.endotrachealTube) && !scenario.compartments) {
      throw new RangeError('The expiratory circuit requires a compartment model.');
    }
    this.equipmentAlarm = new EquipmentAlarmMonitor(scenario.ventilatorEquipment?.alarmRules);
    if (scenario.equipmentFaults && !scenario.compartments?.length) {
      throw new RangeError('Equipment faults require the regional mechanics engine.');
    }
    if (scenario.thoracicMechanics?.enabled && !scenario.compartments) {
      throw new RangeError('Thoracic mechanics require regional lung compartments.');
    }
    if (scenario.spontaneousBreathing) {
      if (!scenario.compartments?.length || !scenario.thoracicMechanics?.enabled ||
          !scenario.ventilatorEquipment || !scenario.circuitComplianceLPerCmH2O || scenario.regionalInitialState) {
        throw new RangeError('Spontaneous breathing requires thoracic mechanics, a compliant active circuit and a compatible scenario.');
      }
      this.drive = new SpontaneousDrive(scenario.spontaneousBreathing, scenario.cardiovascular?.heartRateBpm,
        scenario.dyssynchronyAssessment && !startInSandbox ? assessmentHistorySeconds : undefined);
      this.assistTrigger = new InspiratoryTriggerDetector();
      if (scenario.dyssynchronyAssessment && !startInSandbox) {
        this.dyssynchrony = new DyssynchronyMonitor(assessmentHistorySeconds);
        this.dyssynchronyAssessment = new DyssynchronyAssessment(scenario.dyssynchronyAssessment);
      } else if (scenario.dyssynchronyTraining) this.dyssynchrony = new DyssynchronyMonitor();
    }
    if ((settings.ventilation?.mode === 'PSV' || settings.assistControlTrigger) && !this.drive) {
      throw new SettingsValidationError('Patient triggering requires a spontaneous breathing patient model.');
    }
    const regional = scenario.compartments ? new RegionalLungModel({ ...scenario, initialSettings: settings }, this.drive) : null;
    if (scenario.ardsAssessment) {
      const seed = scenario.regionalInitialState;
      if (!seed) throw new RangeError('The ARDS assessment requires a prehistory checkpoint.');
      const baseline = regional!.ardsMeasurements(seed.deliveredVolumeL, seed.plateauCmH2O);
      this.ards = new ArdsAssessment(scenario.ardsAssessment, baseline, calculatePredictedBodyWeightKg(scenario.patientProfile));
    }
    if (scenario.preloadAssessment && !startInSandbox) {
      if (!scenario.regionalInitialState) throw new RangeError('The preload assessment requires a prehistory checkpoint.');
      this.preload = new PreloadAssessment(scenario.preloadAssessment, regional!.preloadSample(0, settings.peepCmH2O));
    }
    if (settings.ventilation?.mode === 'PCV' && !scenario.ventilatorEquipment) {
      throw new SettingsValidationError('Pressure control requires active ventilator equipment.');
    }
    this.regional = regional;
    const gasMonitor = regional?.bloodGas && scenario.gasExchange
      ? { ...scenario.gasExchange, initialAlveolarCo2MmHg: regional.bloodGas.arterialCo2MmHg }
      : scenario.gasExchange;
    this.gasExchange = gasMonitor ? new GasExchangeModel(gasMonitor,
      regional ? (settings) => regional.forecastCo2(settings) : undefined, Boolean(scenario.ventilatorEquipment)) : null;
    const expiratoryTimeConstantSeconds = regional ? null : calculateTimeConstant(scenario.patientMechanics);
    const lungVolumeL = regional?.volumeAbovePeep(settings.peepCmH2O) ?? scenario.initialLungVolumeAbovePeepL ?? 0;
    if (!Number.isFinite(lungVolumeL) || (!regional?.hasAerationPhysics && lungVolumeL < 0)) {
      throw new RangeError('Initial lung volume above set PEEP is outside the supported range.');
    }
    const rcExpRecord = expiratoryTimeConstantSeconds === null ? null : createMeasurementRecord(expiratoryTimeConstantSeconds, 1, 0);
    const initialAutoPeepCmH2O = regional?.initialAutoPeepCmH2O ?? calculateAutoPeepCmH2O(
      lungVolumeL, scenario.patientMechanics.complianceLPerCmH2O);
    const ieRatioRecord = settings.ventilation?.mode === 'PSV'
      ? null : createMeasurementRecord(calculateInspiratoryExpiratoryRatio(settings), 1, 0);
    const measurements = createEmptyMeasurements();
    measurements.expiratoryTimeConstantSeconds = rcExpRecord;
    measurements.inspiratoryExpiratoryRatio = ieRatioRecord;
    if (this.ards?.baseline.deliveredVolumeL != null) {
      measurements.deliveredTidalVolumeL = createMeasurementRecord(this.ards.baseline.deliveredVolumeL, 0, 0);
    }
    this.state = {
      scenarioId: scenario.id,
      status: 'ready',
      phase: 'ready',
      settings,
      activeSettings: { ...settings },
      pendingSettings: null,
      holdRequest: null,
      holdActive: null,
      simulationTimeSeconds: 0,
      breathNumber: 1,
      phaseElapsedSeconds: 0,
      lungVolumeL,
      breathExtendedSeconds: 0,
      waveforms: createWaveformSeries(),
      measurements,
      autoPeepSafety: {
        autoPeepCmH2O: initialAutoPeepCmH2O,
        hyperinflationStatus: initialAutoPeepCmH2O <= scenario.autoPeepSafetyRules.acceptableAutoPeepCmH2O
          ? 'stable'
          : 'persistently-elevated',
        criticalErrorElapsedSeconds: 0,
        criticalErrorActive: false,
        recoveryEvaluationActive: false,
        recoveryEvaluationElapsedSeconds: 0,
        recoveryCycleElapsedSeconds: 0,
        recoveryStartAutoPeepCmH2O: null,
        recoveryLastAutoPeepCmH2O: null,
        recoveryHasConfirmedImprovement: false,
        successConditionElapsedSeconds: 0,
        successConditionActive: false,
        lastEndExpiratoryAutoPeepCmH2O: initialAutoPeepCmH2O,
        lastEndExpiratorySafetyAutoPeepCmH2O: initialAutoPeepCmH2O,
      },
      error: null,
      success: null,
      completionBlockers: null,
      sandboxMode: startInSandbox,
      measurementHistory: [
        ...(rcExpRecord ? [{ metric: 'expiratoryTimeConstantSeconds' as const, record: { ...rcExpRecord } }] : []),
        ...(ieRatioRecord ? [{ metric: 'inspiratoryExpiratoryRatio' as const, record: { ...ieRatioRecord } }] : []),
      ],
      maneuverEvents: [],
      ...(scenario.ventilatorEquipment ? { pressureLimitedBreath: null, minuteVentilationLpm: null } : {}),
    };
    this.lastOutput = { pressureCmH2O: settings.peepCmH2O, flowLps: 0 };
  }

  get status(): SimulationStatus { return this.state.status; }

  get activeHold(): HoldMode | null { return this.state.holdActive; }

  private get usesPassiveSafetyOutcomes(): boolean {
    return !this.state.sandboxMode && !this.scenario.bloodGas && !this.drive;
  }

  private get psvSettings(): PressureSupportSettings | undefined {
    const mode = this.state.activeSettings.ventilation;
    return mode?.mode === 'PSV' ? mode : undefined;
  }

  private get deliverySettings(): VentilatorSettings {
    const settings = this.state.activeSettings;
    const mode = this.psvSettings;
    return mode ? { ...settings, ventilation: this.currentBreath?.psvDeliveryMode ?? mode.backup } : settings;
  }

  updateSpontaneousBreathing(changes: Partial<SpontaneousBreathingSettings>): void {
    if (!this.drive) throw new SettingsValidationError('This patient does not have a spontaneous breathing model.');
    if (this.dyssynchronyAssessment) throw new SettingsValidationError('Patient effort is fixed for this encounter.');
    this.drive.update(changes, this.state.simulationTimeSeconds);
  }

  private breathingSnapshot(): SimulationState['spontaneousBreathing'] {
    if (!this.drive) return undefined;
    const time = this.state.simulationTimeSeconds;
    const controller = this.pressureSupport;
    const mode = this.psvSettings;
    const waiting = this.state.phase === 'expiration';
    return {
      settings: { ...this.drive.settings },
      heartRateFromCirculation: this.drive.circulationHeartRate !== undefined,
      musclePressureCmH2O: this.drive.musclePressure(time),
      cardiacPressureCmH2O: this.drive.cardiacPressure(time),
      awaitingTrigger: Boolean(controller && waiting && !controller.backupActive),
      hasBreath: this.currentBreath !== null,
      backupActive: controller?.backupActive ?? false,
      apneaRemainingSeconds: controller && mode && !controller.backupActive
        ? Math.max(0, controller.lastTriggerSeconds + mode.apneaDelaySeconds - time) : null,
      lastCycle: this.drive.lastCycle ?? null,
      events: this.drive.events.map((event) => ({ ...event })),
      ...(this.dyssynchrony && { dyssynchrony: this.dyssynchrony.snapshot() }),
    };
  }

  setForecastExecutor(executor?: RegionalForecastExecutor): void {
    this.forecastExecutor = executor;
    this.regional?.setForecastExecutor(this.usesPassiveSafetyOutcomes && this.gasExchange ? executor : undefined);
    if (!executor) this.pendingForecastRecovery = undefined;
  }

  getMonitorSnapshot(includeRegionalTraces = false, includePressureBreakdown = false,
    includeRegions = includeRegionalTraces || includePressureBreakdown, includeRecruitmentTrends = false): SimulationMonitorSnapshot {
    return {
      simulationTimeSeconds: this.state.simulationTimeSeconds,
      ...(this.drive ? { spontaneousBreathing: this.breathingSnapshot() } : {}),
      activeSettings: copySettings(this.state.activeSettings),
      holdActive: this.state.holdActive,
      holdRequest: this.state.holdRequest,
      waveforms: this.captureWaveforms((this.state.waveforms.pressureCmH2O.at(-1)?.timeSeconds ?? 0) - WAVEFORM_WINDOW_SECONDS, Infinity),
      measurements: cloneMeasurements(this.state.measurements),
      autoPeepSafety: { ...this.state.autoPeepSafety },
      activeEquipmentAlarms: [...this.equipmentAlarm.active],
      lastHighPressureAlarmAtSeconds: this.equipmentAlarm.lastHighPressureAlarmAtSeconds,
      ...(this.scenario.ventilatorEquipment ? {
        pressureLimitedBreath: this.state.pressureLimitedBreath ? { ...this.state.pressureLimitedBreath } : null,
      } : {}),
      error: this.state.error ? { ...this.state.error } : null,
      sandboxMode: this.state.sandboxMode,
      regions: includeRegions ? this.regional?.snapshot(includeRegionalTraces, includeRecruitmentTrends) : undefined,
      circuitTraces: includeRegionalTraces ? this.regional?.circuitTraces() : undefined,
      pressureBreakdown: includePressureBreakdown ? this.regional?.pressureBreakdown() : undefined,
      cardiovascular: this.regional?.cardiovascular?.snapshot(),
      oxygenation: this.regional?.bloodGas?.snapshot(this.regional.cardiovascular!.cardiacOutputLpm),
      measurementHistory: includePressureBreakdown
        ? this.measurementsInWindow(this.state.simulationTimeSeconds - WAVEFORM_WINDOW_SECONDS) : [],
    };
  }

  getSnapshot(includeRegionalTraces = true, includeVentilatorLoops = includeRegionalTraces,
    includePressureBreakdown = false, includeRecruitmentTrends = false, includeMeasurementHistory = true): SimulationState {
    const monitor = this.getMonitorSnapshot(includeRegionalTraces, includePressureBreakdown, true, includeRecruitmentTrends);
    return {
      ...this.state,
      ...monitor,
      ...(this.dyssynchronyAssessment && { dyssynchronyAssessment: this.dyssynchronyAssessment.evaluate(
        monitor.spontaneousBreathing!.dyssynchrony!, this.state.pendingSettings !== null) }),
      ardsAssessment: this.ards && !this.state.sandboxMode ? this.ards.snapshot(this.ardsSettingsPending()) : undefined,
      preloadAssessment: !this.state.sandboxMode ? this.preload?.snapshot() : undefined,
      equipmentAlarms: this.equipmentAlarm.events.map((event) => ({ ...event })),
      equipmentAlarmDetails: this.equipmentAlarm.details(this.state.simulationTimeSeconds),
      clearedEquipmentAlarms: this.equipmentAlarm.clearedDetails(),
      settings: copySettings(this.state.settings),
      pendingSettings: this.state.pendingSettings ? copySettings(this.state.pendingSettings) : null,
      completionBlockers: this.state.completionBlockers ? [...this.state.completionBlockers] : null,
      gasExchange: this.gasExchange?.getSnapshot() ?? null,
      totalTrappedVolumeL: this.regional?.totalTrappedVolumeL,
      inflationPeaks: this.regional?.inflationPeaks(),
      lastBreathInflationPeaks: this.regional?.inflationPeaks(true),
      regionalGasInventory: this.regional?.bloodGas ? undefined : this.regional?.gas?.inventory(),
      circuit: this.regional?.circuitSnapshot(this.pressureSupport?.backupActive ? this.deliverySettings : this.state.activeSettings),
      ventilatorLoops: includeVentilatorLoops ? this.regional?.loops.snapshot() : undefined,
      regionalPredictionLimits: this.regional?.predictionLimits(this.state.activeSettings),
      success: this.state.success
        ? {
            ...this.state.success,
            ards: this.state.success.ards ? structuredClone(this.state.success.ards) : undefined,
            preload: this.state.success.preload ? structuredClone(this.state.success.preload) : undefined,
            initialSettings: copySettings(this.state.success.initialSettings),
            settingsAtSuccess: copySettings(this.state.success.settingsAtSuccess),
            gasExchange: this.state.success.gasExchange ? { ...this.state.success.gasExchange } : undefined,
            regionalChanges: this.state.success.regionalChanges?.map((change) => ({ ...change })),
          }
        : null,
      measurementHistory: includeMeasurementHistory
        ? this.state.measurementHistory.map((entry) => ({ metric: entry.metric, record: { ...entry.record } })) : monitor.measurementHistory,
      maneuverEvents: this.state.maneuverEvents.map((event) => ({ ...event })),
    };
  }

  start(): void {
    if (this.state.status === 'running' || this.state.status === 'failed' || this.state.status === 'completed') return;
    if (this.state.phase === 'ready') {
      if (this.preload && !this.state.sandboxMode) {
        this.updateSettings({ peepCmH2O: this.preload.rules.challengePeepCmH2O });
      }
      this.applyPendingSettings(this.state.simulationTimeSeconds);
      if (this.preload && !this.state.sandboxMode) {
        this.preload.settingsApplied(this.regional!.preloadSample(0, this.state.activeSettings.peepCmH2O));
      }
      if (this.psvSettings || this.state.activeSettings.assistControlTrigger) {
        const time = this.state.simulationTimeSeconds;
        if (this.psvSettings) this.lastOutput = this.beginNextBreath(time);
        else {
          this.firstAssistDeadline = time + calculateBreathTiming(this.state.activeSettings).cycleTimeSeconds;
          this.gasExchange?.startBreath(time);
          this.regional?.beginBreath();
          this.lastOutput = this.beginExpiration(time);
          this.recordPhaseBoundarySample(time, { ...this.lastOutput, lungVolumeL: this.state.lungVolumeL });
        }
        this.drive?.sample(time);
        this.dyssynchrony?.observeEffort(time, this.drive!.isEffortActive(time), 'expiration');
        this.state.status = 'running';
        return;
      }
      this.state.phase = 'inspiration';
      this.beginBreath(this.state.breathNumber, this.state.simulationTimeSeconds);
      this.observeEndExpiratoryAutoPeep(this.state.simulationTimeSeconds);
      this.lastOutput = this.expiratoryBoundaryOutput();
      this.regional?.record(this.state.simulationTimeSeconds, this.state.activeSettings.peepCmH2O, this.lastOutput.pressureCmH2O);
      // Keep the pre-inspiratory expiratory-flow sample so residual emptying is visible.
      this.recordWaveform({
        timeSeconds: this.state.simulationTimeSeconds,
        pressureCmH2O: this.lastOutput.pressureCmH2O,
        flowLps: this.lastOutput.flowLps,
        lungVolumeL: this.waveformVolume(this.state.lungVolumeL),
        capnographyMmHg: this.gasExchange?.capnographyMmHg,
      });
      const breath = this.requireCurrentBreath();
      if (breath.riseFraction > 0 || this.regional?.mechanics.dynamics) {
        this.lastOutput = this.inspiratoryOutput(breath, 0, this.state.lungVolumeL);
        this.recordPhaseBoundarySample(this.state.simulationTimeSeconds, {
          ...this.lastOutput, lungVolumeL: this.state.lungVolumeL,
        });
      }
    }
    this.state.status = 'running';
    if (!this.state.sandboxMode && this.regional?.usesBackgroundForecasts) {
      this.regional.prepareForecast(this.state.activeSettings);
    }
  }

  pause(): void {
    if (this.state.status === 'running') this.state.status = 'paused';
  }

  beginDyssynchronyVerification(): void {
    this.dyssynchronyAssessment?.restartVerification(this.state.simulationTimeSeconds);
  }

  freezeLoopReference(): void {
    this.regional?.loops.freeze();
  }

  clearLoopReference(): void {
    this.regional?.loops.clear();
  }

  continueInSandbox(): boolean {
    if (this.state.status !== 'completed' || !this.state.success) return false;
    this.state.sandboxMode = true;
    this.regional?.retainForecasts([]);
    this.pendingForecastRecovery = undefined;
    this.state.success = null;
    this.state.completionBlockers = null;
    this.state.status = 'running';
    this.gasExchange?.clearSafetyTimers();
    this.state.autoPeepSafety = {
      ...this.state.autoPeepSafety,
      hyperinflationStatus: 'stable',
      criticalErrorActive: false,
      criticalErrorElapsedSeconds: 0,
      recoveryEvaluationActive: false,
      recoveryEvaluationElapsedSeconds: 0,
      recoveryCycleElapsedSeconds: 0,
      recoveryStartAutoPeepCmH2O: null,
      recoveryLastAutoPeepCmH2O: null,
      recoveryHasConfirmedImprovement: false,
      successConditionActive: false,
      successConditionElapsedSeconds: 0,
    };
    return true;
  }

  gasConservation() { return this.regional?.bloodGas?.conservation(); }

  /** A sampled ABG is captured from the current arterial reservoir at the engine clock. */
  drawArterialBloodGas() {
    const result = this.regional?.bloodGas?.arterial();
    if (!result) return null;
    if (!this.state.sandboxMode && this.state.phase !== 'ready' && !this.ardsSettingsPending()) this.ards?.recordAbg(result);
    return { timeSeconds: this.state.simulationTimeSeconds, fio2Percent: this.state.activeSettings.fio2Percent,
      peepCmH2O: this.state.activeSettings.peepCmH2O, result };
  }

  private ardsSettingsPending(): boolean {
    return this.ards !== undefined &&
      (this.ardsCutoffChangedOnBreath === this.state.breathNumber ||
        (this.state.pendingSettings !== null && caseVentilationChanged(this.state.activeSettings, this.state.pendingSettings)));
  }

  checkPreloadPatient(check: PreloadBedsideCheck): string | null {
    if (this.state.phase === 'ready' || this.state.sandboxMode || !['running', 'paused'].includes(this.state.status)) return null;
    return this.preload?.check(check) ?? null;
  }

  escalatePreload(): void {
    if (this.state.phase === 'ready' || this.state.sandboxMode || !['running', 'paused'].includes(this.state.status)) return;
    this.preload?.escalate(this.state.simulationTimeSeconds);
  }

  reset(): void {
    this.regional?.retainForecasts([]);
    this.pendingForecastRecovery = undefined;
    this.accumulatorSeconds = 0;
    this.sampleIndex = 0;
    this.waveformStepEndTime = 0;
    this.currentBreath = null;
    this.holdStartedAtSeconds = null;
    const fresh = new SimulationEngine(this.scenario, this.startInSandbox, this.sampleIntervalSeconds);
    this.state = fresh.state;
    this.regional = fresh.regional;
    this.gasExchange = fresh.gasExchange;
    this.drive = fresh.drive;
    this.pressureSupport = undefined;
    this.assistTrigger = fresh.assistTrigger;
    this.firstAssistDeadline = undefined;
    this.dyssynchrony = fresh.dyssynchrony;
    this.dyssynchronyAssessment = fresh.dyssynchronyAssessment;
    this.holdInvolvedEffort = false;
    this.pressureAssessment = fresh.pressureAssessment;
    this.ards = fresh.ards;
    this.preload = fresh.preload;
    this.ardsBreathTotalPeep = null;
    this.ardsCutoffChangedOnBreath = null;
    this.equipmentAlarm = fresh.equipmentAlarm;
    this.lastOutput = { ...fresh.lastOutput };
    this.setForecastExecutor(this.forecastExecutor);
  }

  /** Adds real elapsed time; state advances only on fixed 100 Hz simulation ticks. */
  advance(durationSeconds: number): number {
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      throw new RangeError('advance(dt) requires a finite, non-negative duration in seconds.');
    }
    if (this.state.status !== 'running' || durationSeconds === 0) return 0;
    this.applyForecastRecovery();
    this.accumulatorSeconds += durationSeconds;
    let samplesAdvanced = 0;
    while (
      this.state.status === 'running' &&
      this.accumulatorSeconds + EPSILON >= this.sampleIntervalSeconds
    ) {
      this.simulateFixedStep();
      samplesAdvanced += 1;
      if (this.state.status !== 'running') {
        this.accumulatorSeconds = 0;
        break;
      }
      this.accumulatorSeconds -= this.sampleIntervalSeconds;
      if (this.accumulatorSeconds < 0 && this.accumulatorSeconds > -EPSILON) this.accumulatorSeconds = 0;
    }
    return samplesAdvanced;
  }

  /** Queues an end-inspiratory measurement hold, capped at ten seconds and released on a second request. */
  requestInspiratoryHold(): boolean {
    return this.requestHold('inspiratory');
  }

  /** Queues an end-expiratory measurement hold, capped at ten seconds and released on a second request. */
  requestExpiratoryHold(): boolean {
    return this.requestHold('expiratory');
  }

  assessEquipment(kind: EquipmentAssessmentKind): EquipmentAssessmentResult | null {
    const fault = this.regional?.currentFaults;
    if (!fault) return null;
    switch (kind) {
      case 'auscultation':
        if (!fault.connected || tubeClosed(fault)) {
          return { finding: 'Little air movement is heard. Inspect the circuit and assess the ETT.' };
        }
        return { finding: fault.secretions > 0.05
          ? 'Coarse airway sounds are heard. Assess the ETT.'
          : 'Bilateral air entry with prolonged expiration.' };
      case 'circuit': {
        const findings: string[] = [];
        const interventions: EquipmentIntervention[] = [];
        if (!fault.connected) {
          findings.push('The circuit is separated at the patient connector.');
          interventions.push('reconnect');
        }
        if (fault.circuitLeakCoefficient > 0) {
          findings.push('Gas can be heard escaping from the circuit.');
          interventions.push('seal-circuit');
        }
        return { finding: findings.join(' ') || 'The circuit appears connected and sealed.', interventions };
      }
      case 'tube': {
        const findings: string[] = [];
        const interventions: EquipmentIntervention[] = [];
        if (fault.kink > 0) {
          findings.push('The tube is visibly bent.');
          interventions.push('correct-kink');
        }
        if (fault.secretions > 0.05) {
          findings.push('Secretions are visible in the tube.');
          interventions.push('suction');
        }
        return { finding: findings.join(' ') || 'The tube appears patent.', interventions };
      }
      case 'cuff':
        return fault.cuffLeakCoefficient > 0
          ? { finding: 'Gas escapes around the cuff.', interventions: ['seal-cuff'] }
          : { finding: 'No escape of gas around the cuff is evident.' };
    }
  }

  interveneOnEquipment(intervention: EquipmentIntervention): void {
    if (this.state.status === 'failed' || this.state.status === 'completed') return;
    this.regional?.intervene(intervention);
  }

  acknowledgeEquipmentAlarms(): void {
    for (const kind of this.equipmentAlarm.active) this.equipmentAlarm.acknowledge(kind);
  }

  private withPressureCutoff(settings: VentilatorSettings): VentilatorSettings {
    if (!this.scenario.ventilatorEquipment) return settings;
    return { ...settings, inspiratoryPressureCutoffCmH2O:
      highAirwayPressureLimit(this.scenario, settings) + pressureCutoffOffsetCmH2O };
  }

  /** Mechanical settings apply at the next breath. Compatible alarm edits apply immediately. */
  updateSettings(changes: Partial<VentilatorSettings>): void {
    if (this.state.status === 'failed' || this.state.status === 'completed') {
      throw new Error('Settings cannot be changed after this scenario has ended. Retry to start again.');
    }
    const settings = this.withPressureCutoff(copySettings({ ...this.state.settings, ...changes }));
    if (this.dyssynchronyAssessment && (settings.ventilation?.mode !== this.scenario.initialSettings.ventilation?.mode ||
        Boolean(settings.assistControlTrigger) !== Boolean(this.scenario.initialSettings.assistControlTrigger))) {
      throw new SettingsValidationError('The ventilation mode is fixed for this encounter.');
    }
    if (settings.ventilation?.mode === 'PCV' && !this.scenario.ventilatorEquipment) {
      throw new SettingsValidationError('Pressure control requires active ventilator equipment.');
    }
    if ((settings.ventilation?.mode === 'PSV' || settings.assistControlTrigger) && !this.drive) {
      throw new SettingsValidationError('Patient triggering requires a spontaneous breathing patient model.');
    }
    const error = validateVentilatorSettings(settings) ?? validateAlarmLimits(this.scenario, settings);
    if (error) throw new SettingsValidationError(error);
    if (this.preload && !this.state.sandboxMode && this.state.status !== 'ready' &&
        settings.peepCmH2O !== this.state.settings.peepCmH2O) {
      const failure = this.preload.checkPeepAdjustment(this.state.simulationTimeSeconds);
      if (failure) {
        this.stopForError(failure);
        return;
      }
    }
    const pendingChallengePeep = !this.state.sandboxMode && this.state.status === 'ready'
      ? this.preload?.rules.challengePeepCmH2O : undefined;
    if (pendingChallengePeep !== undefined) {
      const planned = this.withPressureCutoff({ ...settings, peepCmH2O: pendingChallengePeep });
      const conflict = validateVentilatorSettings(planned) ?? validateAlarmLimits(this.scenario, planned);
      if (conflict) throw new SettingsValidationError(`The planned PEEP increase conflicts with these settings. ${conflict}`);
    }
    this.state.settings = settings;

    const active = { ...this.state.activeSettings };
    const time = this.state.simulationTimeSeconds;
    const monitorKeys = new Set<keyof VentilatorSettings>();
    for (const pair of supportedAlarmPairs(this.scenario)) {
      const { low, high } = pair;
      monitorKeys.add(low.key);
      monitorKeys.add(high.key);
      if (low.key in changes) active[low.key] = settings[low.key];
      if (high.key in changes) active[high.key] = settings[high.key];
    }
    let pressureDeferred = false;
    if (this.scenario.ventilatorEquipment) {
      monitorKeys.add('highPressureAlarmCmH2O');
      monitorKeys.add('inspiratoryPressureCutoffCmH2O');
      const pressure = this.withPressureCutoff({ ...active, highPressureAlarmCmH2O: settings.highPressureAlarmCmH2O });
      pressureDeferred = Boolean(validateVentilatorSettings(pressure) ?? validateAlarmLimits(this.scenario, pressure));
      if (!pressureDeferred) {
        active.highPressureAlarmCmH2O = pressure.highPressureAlarmCmH2O;
        active.inspiratoryPressureCutoffCmH2O = pressure.inspiratoryPressureCutoffCmH2O;
        if (active.highPressureAlarmCmH2O !== this.state.activeSettings.highPressureAlarmCmH2O) {
          this.equipmentAlarm.resetHighPressureAlarm(time);
          this.dyssynchronyAssessment?.restartVerification(time);
        }
      }
    }
    const cutoffChanged = active.inspiratoryPressureCutoffCmH2O !== this.state.activeSettings.inspiratoryPressureCutoffCmH2O;
    this.state.activeSettings = active;
    if (cutoffChanged && this.state.phase !== 'ready' && !this.state.sandboxMode) {
      if (this.ards) {
        this.ards.settingsApplied();
        this.ardsCutoffChangedOnBreath = this.state.breathNumber;
      }
      if (this.preload) this.preload.settingsApplied(this.regional!.preloadSample(time, active.peepCmH2O));
    }
    if ('highEtCo2AlarmMmHg' in changes || 'lowEtCo2AlarmMmHg' in changes) this.observeEtCo2Alarm(time);
    if ('highMapAlarmMmHg' in changes || 'lowMapAlarmMmHg' in changes ||
        'highSpO2AlarmPercent' in changes || 'lowSpO2AlarmPercent' in changes) {
      if (this.state.status !== 'ready') this.observeCirculatoryAlarms(time);
    }
    if ('highExpiredVtAlarmL' in changes || 'lowExpiredVtAlarmL' in changes) {
      const sample = this.state.measurements.exhaledTidalVolumeL;
      if (sample) this.observeAlarmPair(alarmPairs.vt, sample.value, time, sample.breathNumber);
    }
    if (this.state.pendingSettings || pressureDeferred ||
        (Object.keys(changes) as (keyof VentilatorSettings)[]).some((key) => !monitorKeys.has(key))) {
      this.state.pendingSettings = { ...settings };
    }
  }

  private requestHold(mode: HoldMode): boolean {
    if (this.dyssynchronyAssessment) return false;
    if (this.state.status === 'failed' || this.state.status === 'completed') return false;
    if (this.state.holdActive === mode) {
      this.lastOutput = this.finishHold(mode, this.state.simulationTimeSeconds);
      return true;
    }
    if (this.state.holdRequest === mode) {
      this.state.holdRequest = null;
      return true;
    }
    if (this.state.status !== 'running' || this.state.holdActive || this.state.holdRequest || !this.currentBreath) return false;
    this.state.holdRequest = mode;
    return true;
  }

  private simulateFixedStep(): void {
    let remaining = this.sampleIntervalSeconds;
    let cursor = this.state.simulationTimeSeconds;
    this.waveformStepEndTime = (this.sampleIndex + 1) / this.ticksPerSecond;
    let output = { ...this.lastOutput };
    let transitions = 0;

    while (this.state.status === 'running' && remaining > EPSILON && transitions < 32) {
      transitions += 1;
      const phase = this.state.phase;

      if (phase === 'inspiration') {
        const breath = this.requireCurrentBreath();
        const settings = this.deliverySettings;
        const support = breath.supported ? this.psvSettings : undefined;
        const duration = breath.timing.inspiratoryTimeSeconds;
        const elapsed = this.state.phaseElapsedSeconds;
        const timeLeft = duration - elapsed;
        if (timeLeft <= EPSILON) {
          output = this.finishInspiration(cursor, false, support ? 'time-limit' : undefined);
          continue;
        }
        const riseEnd = breath.timing.inspiratoryRiseTimeSeconds;
        const riseRemaining = riseEnd - elapsed;
        const segment = Math.min(remaining, timeLeft, riseRemaining > EPSILON ? riseRemaining : timeLeft);
        const reachedRiseEnd = riseRemaining > EPSILON && riseRemaining <= segment + EPSILON;
        const from = elapsed / duration;
        const to = reachedRiseEnd ? breath.riseFraction : (elapsed + segment) / duration;
        if (elapsed === 0) this.recordInspiratoryPoint(breath, 0);
        if (!this.regional && breath.peakPressureAt > from && breath.peakPressureAt < to && breath.peakPressureAt < 1) {
          this.recordInspiratoryPoint(breath, breath.peakPressureAt);
        }
        const deliveredL = this.inspiredVolume(breath, to) - this.inspiredVolume(breath, from);
        const sourceAt = this.regional?.mechanics.dynamics
          ? (offset: number) => this.inspiredVolume(breath, offset === segment ? to : (elapsed + offset) / duration)
          : undefined;
        const controlled = this.regional?.mechanics.dynamics?.equipment
          ? this.regional.advanceControlled('inspiration', segment, settings, elapsed,
            (offset) => nominalSourceVolume(settings, breath.timing, elapsed + offset))
          : null;
        const regionalGas = controlled ? controlled.gas : this.advanceRegional('inspiration', segment, deliveredL, sourceAt);
        const accepted = controlled?.seconds ?? segment;
        if (controlled) this.state.lungVolumeL = this.regional!.volumeAbovePeep(this.state.activeSettings.peepCmH2O);
        if (!this.regional) this.state.lungVolumeL += deliveredL;
        this.state.phaseElapsedSeconds = reachedRiseEnd && !controlled?.limited ? riseEnd : elapsed + accepted;
        cursor += accepted;
        remaining -= accepted;
        const previousFlow = output.flowLps;
        output = this.inspiratoryOutput(breath, this.state.phaseElapsedSeconds / duration, this.state.lungVolumeL);
        this.recordLoopSample(cursor, output);
        this.observeRegionalPeak(breath, output, cursor);
        if (controlled && (!breath.peakRecord || controlled.peak.pressureCmH2O > breath.peakRecord.value)) {
          breath.peakRecord = createMeasurementRecord(controlled.peak.pressureCmH2O, breath.number,
            cursor - accepted + controlled.peak.seconds);
        }
        if (reachedRiseEnd) {
          this.recordPhaseBoundarySample(cursor, { ...output, lungVolumeL: this.state.lungVolumeL });
        }
        this.observeEquipmentPressure('inspiration', cursor, accepted, output.pressureCmH2O, controlled?.peak.pressureCmH2O);
        if (accepted > 0) {
          this.advanceOutcomeTimers(accepted, cursor, undefined, regionalGas);
          if (this.dyssynchrony) {
            const regional = this.regional!;
            const demand = settings.assistControlTrigger && settings.ventilation?.mode !== 'PCV' &&
              regional.sensorConnected && this.drive!.isEffortActive(cursor)
              ? Math.max(0, regional.mechanics.dynamics!.inspiratoryConnectorFlowAtPressure(
                regional.mechanics.volumesL, settings.peepCmH2O)) : null;
            this.dyssynchrony.observeFlow(this.normalizeEventTime(cursor), accepted, demand, output.flowLps);
          }
        }
        if (this.state.status !== 'running') break;
        const flowCycle = support && shouldFlowCycle(support, this.state.phaseElapsedSeconds,
          breath.peakPatientFlowLps, previousFlow, output.flowLps);
        if (controlled?.limited || flowCycle || duration - this.state.phaseElapsedSeconds <= EPSILON) {
          const reason = !support ? undefined : controlled?.limited ? 'pressure-cutoff' : flowCycle ? 'ets' : 'time-limit';
          output = this.finishInspiration(cursor, controlled?.limited, reason);
        }
        continue;
      }

      if (phase === 'inspiratory-pause') {
        const pauseSeconds = this.state.activeSettings.inspiratoryPauseSeconds;
        const timeLeft = pauseSeconds - this.state.phaseElapsedSeconds;
        if (timeLeft <= EPSILON) {
          output = this.afterInspiratoryPause(cursor);
          continue;
        }
        const segment = Math.min(remaining, timeLeft);
        const regionalGas = this.advanceRegional('inspiratory-hold', segment);
        this.state.phaseElapsedSeconds += segment;
        cursor += segment;
        remaining -= segment;
        output = this.zeroFlowPressure();
        this.recordLoopSample(cursor, output);
        this.observeEquipmentPressure('hold', cursor, segment, output.pressureCmH2O);
        this.advanceOutcomeTimers(segment, cursor, undefined, regionalGas);
        if (this.state.status !== 'running') break;
        if (pauseSeconds - this.state.phaseElapsedSeconds <= EPSILON) output = this.afterInspiratoryPause(cursor);
        continue;
      }

      if (phase === 'inspiratory-hold' || phase === 'expiratory-hold') {
        const timeLeft = MAX_HOLD_DURATION_SECONDS - this.state.phaseElapsedSeconds;
        if (timeLeft <= EPSILON) {
          output = this.finishHold(phase === 'inspiratory-hold' ? 'inspiratory' : 'expiratory', cursor);
          continue;
        }
        const segment = Math.min(remaining, timeLeft);
        // A hold stops external flow while regional gas can redistribute.
        const regionalGas = this.advanceRegional(phase, segment);
        output = this.zeroFlowPressure();
        this.state.phaseElapsedSeconds += segment;
        this.state.breathExtendedSeconds += segment;
        if (this.pressureSupport) this.pressureSupport.postponeApnea(segment);
        if (this.drive?.isEffortActive(cursor + segment / 2)) this.holdInvolvedEffort = true;
        cursor += segment;
        remaining -= segment;
        this.recordLoopSample(cursor, output);
        this.observeEquipmentPressure('hold', cursor, segment, output.pressureCmH2O);
        this.advanceOutcomeTimers(segment, cursor, undefined, regionalGas);
        if (this.state.status !== 'running') break;
        if (MAX_HOLD_DURATION_SECONDS - this.state.phaseElapsedSeconds <= EPSILON) {
          output = this.finishHold(phase === 'inspiratory-hold' ? 'inspiratory' : 'expiratory', cursor);
        }
        continue;
      }

      if (phase === 'expiration') {
        const breath = this.currentBreath;
        const support = this.pressureSupport;
        if (support && this.state.pendingSettings) {
          if (this.state.pendingSettings.ventilation?.mode !== 'PSV') {
            output = breath ? this.finishExpiration(cursor, output) : this.beginNextBreath(cursor);
            continue;
          }
          this.applyPendingSettings(cursor);
        }
        const apneaDeadline = support && !support.backupActive
          ? support.lastTriggerSeconds + this.psvSettings!.apneaDelaySeconds : Infinity;
        const expirationRemaining = breath ? breath.actualExpirationSeconds - this.state.phaseElapsedSeconds
          : (this.firstAssistDeadline ?? Infinity) - cursor;
        const timeLeft = Math.min(expirationRemaining, apneaDeadline - cursor);
        if (timeLeft <= EPSILON) {
          const action = cursor + EPSILON >= apneaDeadline ? 'backup' : undefined;
          output = breath ? this.finishExpiration(cursor, output, action) : this.beginNextBreath(cursor, action);
          continue;
        }
        const segment = Math.min(remaining, timeLeft);
        const regionalGas = this.advanceRegional('expiration', segment);
        const step = this.regional ? null : integratePassiveExpiration(
          this.state.lungVolumeL, segment, this.state.activeSettings.peepCmH2O, this.scenario.patientMechanics,
        );
        if (step) this.state.lungVolumeL = step.lungVolumeL;
        this.state.phaseElapsedSeconds += segment;
        cursor += segment;
        remaining -= segment;
        output = this.expiratoryBoundaryOutput();
        this.recordLoopSample(cursor, output);
        this.observeEquipmentPressure('expiration', cursor, segment, output.pressureCmH2O);
        const currentL = this.state.lungVolumeL;
        this.advanceOutcomeTimers(segment, cursor, (breath?.endInspiratoryVolumeL ?? currentL) - currentL, regionalGas);
        if (this.state.status !== 'running') break;
        const trigger = this.psvSettings?.trigger ?? this.state.activeSettings.assistControlTrigger;
        const detector = support ?? this.assistTrigger;
        const triggered = trigger && detector?.detect(trigger, cursor, output.flowLps, output.pressureCmH2O,
          this.state.activeSettings.peepCmH2O, this.regional!.sensorConnected);
        if (trigger && detector) this.dyssynchrony?.observeTrigger(detector.observation);
        const action = triggered ? trigger.kind : cursor + EPSILON >= apneaDeadline ? 'backup' : undefined;
        if (action || expirationRemaining - segment <= EPSILON) {
          output = breath ? this.finishExpiration(cursor, output, action) : this.beginNextBreath(cursor, action);
        }
        continue;
      }

      // The ready phase has no advancing work; start() moves it to inspiration.
      break;
    }

    if (this.state.status === 'failed') {
      this.lastOutput = output;
      this.regional?.record(this.state.simulationTimeSeconds, this.state.activeSettings.peepCmH2O, output.pressureCmH2O);
      this.recordWaveform({
        timeSeconds: this.state.simulationTimeSeconds,
        pressureCmH2O: output.pressureCmH2O,
        flowLps: output.flowLps,
        lungVolumeL: this.waveformVolume(this.state.lungVolumeL),
        capnographyMmHg: this.capnographyForDisplay(),
      });
      return;
    }

    this.sampleIndex += 1;
    this.state.simulationTimeSeconds = this.sampleIndex / this.ticksPerSecond;
    this.observeCirculatoryAlarms(this.state.simulationTimeSeconds, this.sampleIntervalSeconds);
    this.lastOutput = output;
    this.regional?.record(this.state.simulationTimeSeconds, this.state.activeSettings.peepCmH2O, output.pressureCmH2O);
    this.recordWaveform({
      timeSeconds: this.state.simulationTimeSeconds,
      pressureCmH2O: output.pressureCmH2O,
      flowLps: output.flowLps,
      lungVolumeL: this.waveformVolume(this.state.lungVolumeL),
      capnographyMmHg: this.state.holdActive && !this.regional?.mechanics.dynamics?.compliance && this.gasExchange
        ? 0 : this.capnographyForDisplay(),
    });
  }

  private advanceRegional(phase: Parameters<RegionalLungModel['advance']>[0], seconds: number, deliveredL = 0,
    sourceVolumeAt?: (offset: number) => number) {
    if (!this.regional) return undefined;
    const peep = this.state.activeSettings.peepCmH2O;
    const gas = this.regional.mechanics.dynamics?.equipment
      ? this.regional.advanceControlled(phase, seconds, this.state.activeSettings, this.state.phaseElapsedSeconds).gas
      : this.regional.advance(phase, seconds, peep, deliveredL, sourceVolumeAt);
    this.state.lungVolumeL = this.regional.volumeAbovePeep(peep);
    return gas;
  }

  private observeRegionalPeak(breath: CurrentBreath, output: OutputSample, timeSeconds: number): void {
    breath.peakPatientFlowLps = Math.max(breath.peakPatientFlowLps, output.flowLps);
    if (this.regional && (!breath.peakRecord || output.pressureCmH2O > breath.peakRecord.value)) {
      breath.peakRecord = createMeasurementRecord(output.pressureCmH2O, breath.number, timeSeconds);
    }
  }

  private finishInspiration(timeSeconds: number, limited = false, cycle?: PressureSupportCycle): OutputSample {
    timeSeconds = this.normalizeEventTime(timeSeconds);
    const breath = this.requireCurrentBreath();
    const exactVolume = this.regional ? this.state.lungVolumeL : breath.startVolumeL + this.state.activeSettings.tidalVolumeL;
    this.regional?.finishInspiration();
    this.state.lungVolumeL = exactVolume;
    const deliveredVolumeL = this.regional?.hasAerationPhysics ? this.regional.deliveredVolumeL! : exactVolume - breath.startVolumeL;
    this.dyssynchronyAssessment?.finishInspiration(breath.number, timeSeconds, deliveredVolumeL, limited);
    const active = this.deliverySettings;
    if (cycle) this.drive?.record({ timeSeconds, kind: 'cycle', cycle });
    const pauseSeconds = limited || active.ventilation?.mode === 'PCV' ? 0 : active.inspiratoryPauseSeconds;
    const inspiredSeconds = this.state.phaseElapsedSeconds;
    if (limited) {
      if (!breath.supported) breath.actualExpirationSeconds = scheduledExpiration(breath.timing, inspiredSeconds, 0);
      this.state.pressureLimitedBreath = { breathNumber: breath.number, timeSeconds, patientVolumeL: deliveredVolumeL };
      this.equipmentAlarm.observe('pressure-limit', true, this.regional!.mechanics.dynamics!.pressure,
        active.inspiratoryPressureCutoffCmH2O!, 0, 0, timeSeconds, breath.number);
      if (this.state.holdRequest === 'inspiratory') this.state.holdRequest = null;
    }
    this.recordMeasurement('deliveredTidalVolumeL', createMeasurementRecord(
      this.regional?.sensorInspiredVolumeL ?? deliveredVolumeL,
      breath.number,
      timeSeconds,
    ));
    this.state.phaseElapsedSeconds = 0;
    breath.endInspiratoryVolumeL = exactVolume;
    const endOutput = this.inspiratoryOutput(breath, limited ? inspiredSeconds / breath.timing.inspiratoryTimeSeconds : 1, exactVolume);
    this.recordLoopSample(timeSeconds, endOutput);
    if (this.regional) this.observeRegionalPeak(breath, endOutput, timeSeconds);
    else {
      const peak = breath.peakPressureAt;
      const peakVolume = breath.startVolumeL + this.inspiredVolume(breath, peak);
      const peakOutput = this.inspiratoryOutput(breath, peak, peakVolume);
      breath.peakRecord = createMeasurementRecord(
        peakOutput.pressureCmH2O, breath.number, breath.startTimeSeconds + peak * breath.timing.inspiratoryTimeSeconds,
      );
    }
    // Retain the exact phase endpoint in the trace, even when it falls between 100 Hz ticks.
    this.recordPhaseBoundarySample(timeSeconds, {
      ...endOutput,
      lungVolumeL: exactVolume,
    });
    this.recordMeasurement('peakInspiratoryPressureCmH2O', breath.peakRecord!);
    const peakAbovePeep = breath.peakRecord!.value - this.state.activeSettings.peepCmH2O;
    if (peakAbovePeep > HIGH_PEAK_PRESSURE_ABOVE_PEEP_CMH2O && !this.pressureAssessment.assessed) {
      this.pressureAssessment.currentMaximum = Math.max(this.pressureAssessment.currentMaximum, peakAbovePeep);
    }
    this.recordMeasurement('peakInspiratoryFlowLps', createMeasurementRecord(
      this.regional?.mechanics.dynamics?.compliance ? breath.peakPatientFlowLps : breath.inspiratoryFlowLps,
      breath.number,
      timeSeconds,
    ));
    this.updateAutoPeepState();
    if (this.ards && !this.state.sandboxMode) {
      const plateau = this.regional!.mechanics.pressureEquilibrium().pressureCmH2O;
      this.ards.recordBreathPressures(plateau, this.ardsBreathTotalPeep);
      if (plateau !== null && plateau >= this.scenario.autoPeepSafetyRules.terminalPplatCmH2O) {
        this.triggerError('terminal', timeSeconds, plateau);
      }
    } else this.checkTerminalPressure(timeSeconds);
    if (this.state.status === 'failed') return endOutput;
    if (pauseSeconds > 0) {
      this.state.phase = 'inspiratory-pause';
      if (this.regional?.mechanics.dynamics?.equipment) this.regional.mechanics.dynamics.isolate();
      const pause = this.zeroFlowPressure();
      this.recordLoopSample(timeSeconds, pause);
      return pause;
    }
    if (this.state.holdRequest === 'inspiratory') return this.beginHold('inspiratory', timeSeconds);
    return this.beginExpiration(timeSeconds);
  }

  private inspiredVolume(breath: CurrentBreath, fraction: number): number {
    if (breath.supported) return 0;
    if (fraction >= 1) return this.state.activeSettings.tidalVolumeL;
    return breath.inspiratoryFlowLps * breath.timing.inspiratoryTimeSeconds *
      normalizedInspiredVolume(breath.flowPattern, fraction, breath.riseFraction);
  }

  private inspiratoryOutput(breath: CurrentBreath, fraction: number, lungVolumeL: number): OutputSample {
    const flowLps = breath.inspiratoryFlowLps * normalizedInspiratoryFlow(breath.flowPattern, fraction, breath.riseFraction);
    if (this.regional) return this.regional.output('inspiration', this.state.activeSettings.peepCmH2O, flowLps,
      targetPressure(this.deliverySettings, fraction * breath.timing.inspiratoryTimeSeconds));
    const mechanics = this.scenario.patientMechanics;
    return {
      flowLps,
      pressureCmH2O: calculateAirwayPressure(
        this.state.activeSettings.peepCmH2O, lungVolumeL, mechanics.complianceLPerCmH2O,
        mechanics.airwayResistanceCmH2OPerLps, flowLps,
      ),
    };
  }

  private recordInspiratoryPoint(breath: CurrentBreath, fraction: number): void {
    const timeSeconds = breath.startTimeSeconds + fraction * breath.timing.inspiratoryTimeSeconds;
    const lungVolumeL = breath.startVolumeL + this.inspiredVolume(breath, fraction);
    const output = this.inspiratoryOutput(breath, fraction, lungVolumeL);
    this.observeRegionalPeak(breath, output, timeSeconds);
    this.recordPhaseBoundarySample(timeSeconds, {
      ...output,
      lungVolumeL,
      // At breath onset the sensor may still see expiratory gas until flow reverses.
      capnographyMmHg: fraction === 0 ? this.capnographyForDisplay() : this.gasExchange ? 0 : undefined,
    });
  }

  private afterInspiratoryPause(timeSeconds: number): OutputSample {
    this.state.phaseElapsedSeconds = 0;
    if (this.state.holdRequest === 'inspiratory') return this.beginHold('inspiratory', timeSeconds);
    return this.beginExpiration(timeSeconds);
  }

  private beginExpiration(timeSeconds: number): OutputSample {
    this.state.phase = 'expiration';
    this.state.phaseElapsedSeconds = 0;
    if (this.currentBreath) this.currentBreath.expirationStartedAtSeconds = timeSeconds;
    this.pressureSupport?.beginExpiration(timeSeconds);
    this.assistTrigger?.beginExpiration(timeSeconds);
    this.dyssynchrony?.beginExpiration(timeSeconds);
    this.regional?.beginExpiration();
    const output = this.expiratoryBoundaryOutput();
    this.recordLoopSample(timeSeconds, output);
    return output;
  }

  private expiratoryBoundaryOutput(): OutputSample {
    if (this.regional) return this.regional.output('expiration', this.state.activeSettings.peepCmH2O);
    const tau = calculateTimeConstant(this.scenario.patientMechanics);
    const flowLps = -this.state.lungVolumeL / tau;
    return {
      flowLps,
      pressureCmH2O: this.state.activeSettings.peepCmH2O,
    };
  }

  private finishExpiration(timeSeconds: number, endingOutput: OutputSample, action?: BreathStart): OutputSample {
    timeSeconds = this.normalizeEventTime(timeSeconds);
    const breath = this.requireCurrentBreath();
    const endInspiratoryVolume = breath.endInspiratoryVolumeL ?? this.state.lungVolumeL;
    breath.endExpiratoryPressureCmH2O = endingOutput.pressureCmH2O;
    this.recordLoopSample(timeSeconds, endingOutput);
    const regionalExpired = this.regional?.finishExpiration(this.state.activeSettings.peepCmH2O);
    const compliant = Boolean(this.regional?.mechanics.dynamics?.compliance || this.regional?.hasAerationPhysics);
    const expiredVolume = compliant ? regionalExpired! : endInspiratoryVolume - this.state.lungVolumeL;
    this.recordPhaseBoundarySample(timeSeconds, {
      pressureCmH2O: endingOutput.pressureCmH2O,
      flowLps: endingOutput.flowLps,
      lungVolumeL: this.state.lungVolumeL,
    });
    breath.exhaledVolumeRecord = createMeasurementRecord(expiredVolume, breath.number, timeSeconds);
    this.recordMeasurement('exhaledTidalVolumeL', breath.exhaledVolumeRecord);
    if (this.gasExchange) {
      const endTidalCo2 = this.gasExchange.finishExpiration();
      if (endTidalCo2 === null) this.state.measurements.endTidalCo2MmHg = null;
      else this.recordMeasurement('endTidalCo2MmHg', createMeasurementRecord(endTidalCo2, breath.number, timeSeconds));
      this.observeEtCo2Alarm(timeSeconds);
    }
    this.recordMeasurement('deliveredMinusExpiredTidalVolumeL', createMeasurementRecord(
      (this.regional?.sensorInspiredVolumeL ??
        (this.regional?.hasAerationPhysics ? this.regional.deliveredVolumeL! :
          compliant ? endInspiratoryVolume - breath.startVolumeL : this.state.activeSettings.tidalVolumeL)) - expiredVolume,
      breath.number,
      timeSeconds,
    ));
    const endLungVolumeL = this.regional?.totalDistendingVolumeL ?? this.state.lungVolumeL;
    this.recordMeasurement('endExpiratoryVolumeChangeL', createMeasurementRecord(
      endLungVolumeL - breath.startLungVolumeL, breath.number, timeSeconds,
    ));
    if (breath.peakRecord && this.regional?.sensorConnected !== false) {
      const dynamicCompliance = calculateDynamicCompliance(
        expiredVolume,
        breath.peakRecord.value,
        this.state.activeSettings.peepCmH2O,
      );
      if (dynamicCompliance !== null) {
        this.recordMeasurement('dynamicComplianceLPerCmH2O', createMeasurementRecord(
          dynamicCompliance,
          breath.number,
          timeSeconds,
        ));
      }
    }
    this.observeEndExpiratoryAutoPeep(timeSeconds);
    if (this.psvSettings && breath.expirationStartedAtSeconds !== undefined) {
      const inspiratoryTime = breath.expirationStartedAtSeconds - breath.startTimeSeconds;
      if (inspiratoryTime > EPSILON) this.recordMeasurement('inspiratoryExpiratoryRatio', createMeasurementRecord(
        (timeSeconds - breath.expirationStartedAtSeconds) / inspiratoryTime, breath.number, timeSeconds));
    }
    this.state.phaseElapsedSeconds = 0;
    if (this.state.holdRequest === 'expiratory') return this.beginHold('expiratory', timeSeconds);
    return this.completeBreath(timeSeconds, action);
  }

  private beginHold(mode: HoldMode, timeSeconds: number): OutputSample {
    timeSeconds = this.normalizeEventTime(timeSeconds);
    this.state.holdRequest = null;
    this.state.holdActive = mode;
    this.state.phase = mode === 'inspiratory' ? 'inspiratory-hold' : 'expiratory-hold';
    if (this.regional?.mechanics.dynamics?.equipment) this.regional.mechanics.dynamics.isolate();
    this.regional?.beginHold();
    this.state.phaseElapsedSeconds = 0;
    this.holdStartedAtSeconds = timeSeconds;
    this.holdInvolvedEffort = this.drive?.isEffortActive(timeSeconds) ?? false;
    this.dyssynchrony?.markHold();
    const holdOutput = this.zeroFlowPressure();
    this.recordLoopSample(timeSeconds, holdOutput);
    const pressure = holdOutput.pressureCmH2O;
    const breath = this.requireCurrentBreath();
    if (mode === 'inspiratory') {
      breath.plateauCandidateCmH2O = pressure;
    } else {
      breath.totalPeepCandidateCmH2O = pressure;
    }
    this.recordPhaseBoundarySample(timeSeconds, {
      pressureCmH2O: pressure,
      flowLps: holdOutput.flowLps,
      lungVolumeL: this.state.lungVolumeL,
      capnographyMmHg: this.regional?.sensorConnected === false && this.gasExchange ? null : this.gasExchange ? 0 : undefined,
    });
    return holdOutput;
  }

  private finishHold(mode: HoldMode, timeSeconds: number): OutputSample {
    timeSeconds = this.normalizeEventTime(timeSeconds);
    const breath = this.requireCurrentBreath();
    const holdOutput = this.regional ? this.zeroFlowPressure() : undefined;
    if (holdOutput) this.recordLoopSample(timeSeconds, holdOutput);
    const sampledPressure = holdOutput?.pressureCmH2O;
    const incomplete = this.regional?.incompleteEquilibration(this.scenario.autoPeepSafetyRules.measurementToleranceCmH2O);
    this.holdInvolvedEffort ||= this.drive?.isEffortActive(timeSeconds) ?? false;
    const validSensor = this.regional?.sensorConnected !== false && this.regional?.holdSensorConnected !== false && !this.holdInvolvedEffort;
    const holdVolumeL = this.regional?.totalDistendingVolumeL ?? this.state.lungVolumeL;
    const peakAbovePeep = (breath.peakRecord?.value ?? 0) - this.state.activeSettings.peepCmH2O;
    if (mode === 'inspiratory' && peakAbovePeep > HIGH_PEAK_PRESSURE_ABOVE_PEEP_CMH2O) {
      const assessment = this.pressureAssessment;
      assessment.attempted = true;
      if (validSensor && !incomplete) {
        assessment.assessed = true;
        assessment.incomplete = 0;
      } else if (!assessment.assessed) {
        assessment.incomplete = Math.max(assessment.incomplete, peakAbovePeep);
      }
    }
    if (!validSensor) {
      const keys = mode === 'inspiratory' ? ['plateauPressureCmH2O'] as const : ['totalPeepCmH2O', 'autoPeepCmH2O'] as const;
      for (const key of [...keys, 'drivingPressureCmH2O', 'staticComplianceLPerCmH2O'] as const) this.state.measurements[key] = null;
      if (mode === 'inspiratory') breath.plateauRecord = null;
      else breath.totalPeepRecord = null;
    } else if (mode === 'inspiratory' && breath.plateauCandidateCmH2O !== null) {
      breath.plateauRecord = createMeasurementRecord(
        sampledPressure ?? breath.plateauCandidateCmH2O,
        breath.number,
        timeSeconds,
      );
      if (incomplete) breath.plateauRecord.incompleteEquilibration = true;
      breath.plateauHoldVolumeL = holdVolumeL;
      this.recordMeasurement('plateauPressureCmH2O', breath.plateauRecord);
      this.updateDerivedPressureMeasurements(breath);
    } else if (mode === 'expiratory' && breath.totalPeepCandidateCmH2O !== null) {
      const totalPeepCmH2O = sampledPressure ?? breath.totalPeepCandidateCmH2O;
      const intrinsicPeep = totalPeepCmH2O - this.state.activeSettings.peepCmH2O;
      const autoPeepCmH2O = this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure ? intrinsicPeep : Math.max(0, intrinsicPeep);
      breath.totalPeepRecord = createMeasurementRecord(
        totalPeepCmH2O,
        breath.number,
        timeSeconds,
      );
      if (incomplete) breath.totalPeepRecord.incompleteEquilibration = true;
      breath.totalPeepHoldVolumeL = holdVolumeL;
      this.recordMeasurement('totalPeepCmH2O', breath.totalPeepRecord);
      const autoPeepRecord = createMeasurementRecord(autoPeepCmH2O, breath.number, timeSeconds);
      if (incomplete) autoPeepRecord.incompleteEquilibration = true;
      this.recordMeasurement('autoPeepCmH2O', autoPeepRecord);
      this.updateDerivedVolumeMeasurements(breath, timeSeconds);
    }
    if (mode === 'inspiratory' && !this.ardsSettingsPending()) this.ards?.recordHold(breath.plateauRecord);
    const startedAt = this.holdStartedAtSeconds ?? timeSeconds - MAX_HOLD_DURATION_SECONDS;
    const event: ManeuverEvent = {
      mode,
      breathNumber: this.state.breathNumber,
      startedAtSeconds: startedAt,
      endedAtSeconds: timeSeconds,
      durationSeconds: timeSeconds - startedAt,
      extendedBreath: true,
      ...(this.holdInvolvedEffort ? { interruptedByEffort: true as const } : {}),
    };
    this.holdInvolvedEffort = false;
    this.state.maneuverEvents.push(event);
    this.holdStartedAtSeconds = null;
    this.state.holdActive = null;
    this.state.phaseElapsedSeconds = 0;
    if (mode === 'inspiratory') return this.beginExpiration(timeSeconds);
    return this.completeBreath(timeSeconds);
  }

  private completeBreath(timeSeconds: number, action?: BreathStart): OutputSample {
    const completed = this.requireCurrentBreath();
    this.observeEquipmentVolumes(completed, timeSeconds);
    this.regional?.loops.complete();
    this.regional?.finishAerationCycle();
    if (this.gasExchange) {
      this.gasExchange.completeBreath(timeSeconds);
      if (this.ards && !this.state.sandboxMode) {
        const delivered = this.state.measurements.deliveredTidalVolumeL?.value ?? null;
        if (this.ards.finishBreath(delivered,
          this.state.pressureLimitedBreath?.breathNumber === completed.number, this.ardsSettingsPending())) {
          this.triggerSuccess(timeSeconds);
        }
      } else if (this.preload && !this.state.sandboxMode) {
        const pending = this.state.pendingSettings !== null && caseVentilationChanged(this.state.activeSettings, this.state.pendingSettings);
        if (this.preload.finishBreath(this.regional!.deliveredVolumeL ?? null, this.state.minuteVentilationLpm ?? null,
          this.state.pressureLimitedBreath?.breathNumber === completed.number, pending)) {
          this.triggerSuccess(timeSeconds);
          return this.lastOutput;
        }
      } else if (this.usesPassiveSafetyOutcomes) {
        const breath = this.requireCurrentBreath();
        const delivered = this.regional?.hasAerationPhysics ? this.regional.deliveredVolumeL ?? 0 :
          (breath.endInspiratoryVolumeL ?? breath.startVolumeL) - breath.startVolumeL;
        const mechanics = this.mechanicalCompletionBlockers();
        const forecastAvailable = !mechanics.includes('mechanics-forecast-unavailable') && !mechanics.includes('forecast-pending');
        const gas = this.gasExchange.completionBlockers(this.state.activeSettings, delivered, forecastAvailable);
        this.evaluateCombinedCompletion([...mechanics, ...gas], timeSeconds - breath.startTimeSeconds, timeSeconds);
      }
    }
    this.state.breathNumber += 1;
    this.state.breathExtendedSeconds = 0;
    return this.beginNextBreath(timeSeconds, action);
  }

  private beginNextBreath(timeSeconds: number, action?: BreathStart): OutputSample {
    this.applyPendingSettings(timeSeconds);
    const mode = this.psvSettings;
    this.firstAssistDeadline = undefined;
    const triggerKind = action === 'flow' || action === 'pressure' ? action : undefined;
    if (triggerKind) {
      const drive = this.drive!;
      drive.record({
        timeSeconds: this.normalizeEventTime(timeSeconds),
        kind: drive.isEffortActive(timeSeconds) ? 'patient-trigger' : 'auto-trigger',
        triggerKind,
      });
    }
    if (mode) {
      const controller = this.pressureSupport ??= new PressureSupportController(timeSeconds);
      if (triggerKind) {
        controller.accept(timeSeconds);
      } else if (action === 'backup') {
        controller.backupActive = true;
        this.drive!.record({ timeSeconds, kind: 'backup' });
      } else if (!controller.backupActive) {
        this.currentBreath = null;
        this.gasExchange?.startBreath(timeSeconds);
        this.regional?.beginBreath();
        const output = this.beginExpiration(timeSeconds);
        this.recordPhaseBoundarySample(timeSeconds, { ...output, lungVolumeL: this.state.lungVolumeL });
        return output;
      }
    } else this.pressureSupport = undefined;
    this.state.phase = 'inspiration';
    this.state.phaseElapsedSeconds = 0;
    this.beginBreath(this.state.breathNumber, timeSeconds, Boolean(mode && triggerKind),
      triggerKind ? 'trigger' : this.pressureSupport?.backupActive ? 'backup' : 'timed');
    const breath = this.requireCurrentBreath();
    if (breath.riseFraction > 0 || this.regional?.mechanics.dynamics) {
      const onset = this.inspiratoryOutput(breath, 0, this.state.lungVolumeL);
      this.recordPhaseBoundarySample(timeSeconds, { ...onset, lungVolumeL: this.state.lungVolumeL });
      return onset;
    }
    if (this.regional && this.regional.mechanics.circuitResistanceCmH2OPerLps > 0) {
      return this.inspiratoryOutput(breath, 0, this.state.lungVolumeL);
    }
    // Preserve the legacy zero-circuit waveform boundary convention.
    return this.expiratoryBoundaryOutput();
  }

  private observeEquipmentPressure(phase: 'inspiration' | 'expiration' | 'hold', time: number, seconds: number, pressure: number,
    peakPressure = pressure): void {
    const equipment = this.scenario.ventilatorEquipment;
    if (!equipment) return;
    const breath = this.currentBreath;
    const breathNumber = breath?.number ?? this.state.breathNumber;
    const settings = this.deliverySettings;
    const threshold = highAirwayPressureLimit(this.scenario, settings);
    const monitor = this.equipmentAlarm;
    const tolerance = equipment.alarms.pressureToleranceCmH2O;
    const highPressureDelay = equipment.alarmRules?.['high-pressure']?.delaySeconds ?? equipment.alarms.highPressureDelaySeconds ?? 0;
    const alarmPressure = highPressureDelay === 0 ? peakPressure : pressure;
    if (settings.highPressureAlarmCmH2O === undefined) {
      monitor.measure('high-pressure', 'above', alarmPressure, threshold, seconds, highPressureDelay, time, breathNumber);
    } else {
      monitor.observe('high-pressure', alarmPressure >= threshold, alarmPressure, threshold, seconds, highPressureDelay, time, breathNumber);
    }
    const elapsed = this.state.phaseElapsedSeconds;
    const target = targetPressure(settings, elapsed);
    const pressureReady = phase === 'inspiration' && target !== null && breath && elapsed >= breath.timing.inspiratoryRiseTimeSeconds;
    if (pressureReady) monitor.measure('low-target-pressure', 'below', pressure, target! - tolerance,
      seconds, equipment.alarms.targetDelaySeconds ?? equipment.alarms.delaySeconds, time, breathNumber);
    if (phase === 'expiration') {
      monitor.measure('low-peep', 'below', pressure, settings.peepCmH2O - tolerance,
        seconds, equipment.alarms.delaySeconds, time, breathNumber);
    }
  }

  private observeEquipmentVolumes(breath: CurrentBreath, time: number): void {
    const alarms = this.scenario.ventilatorEquipment?.alarms;
    if (!breath.exhaledVolumeRecord) return;
    const seconds = time - breath.startTimeSeconds;
    const expired = breath.exhaledVolumeRecord.value;
    this.observeAlarmPair(alarmPairs.vt, expired, time, breath.number, seconds, alarms?.delaySeconds);
    if (!alarms || breath.endInspiratoryVolumeL === null) return;
    const inspired = this.regional?.sensorInspiredVolumeL ?? (this.regional?.hasAerationPhysics ? this.regional.deliveredVolumeL ?? 0 :
      breath.endInspiratoryVolumeL - breath.startVolumeL);
    const minute = seconds > 0 ? 60 * expired / seconds : 0;
    this.state.minuteVentilationLpm = minute;
    for (const [kind, actual, limit] of [
      ['low-inspired-volume', inspired, alarms.minimumInspiredVtL],
      ['low-minute-ventilation', minute, alarms.minimumMinuteVentilationLpm],
      ['low-airway-pressure', breath.peakRecord?.value ?? 0, this.state.activeSettings.peepCmH2O + 5],
    ] as const) this.equipmentAlarm.measure(kind, 'below', actual, limit, seconds, alarms.delaySeconds, time, breath.number);
    for (const [kind, actual, limit] of [
      ['excessive-leak', Math.max(inspired - expired, this.regional?.estimatedCircuitLossL ?? 0), 0.12],
      ['high-peep', breath.endExpiratoryPressureCmH2O ?? this.lastOutput.pressureCmH2O,
        this.state.activeSettings.peepCmH2O + alarms.pressureToleranceCmH2O],
    ] as const) this.equipmentAlarm.measure(kind, 'above', actual, limit, seconds, alarms.delaySeconds, time, breath.number);
    // Low peak pressure plus absent returned gas is a measured pattern, not a hidden fault flag.
    const settings = this.deliverySettings;
    const peak = breath.peakRecord?.value;
    const disconnectionSignal = (peak ?? Infinity) < settings.peepCmH2O + 7
      ? Math.max(0, expired) : Infinity;
    this.equipmentAlarm.measure('possible-disconnection', 'below', disconnectionSignal, 0.06,
      seconds, alarms.delaySeconds, time, breath.number);
    // Pressure builds but little gas crosses the patient connector in either direction.
    const peakAbovePeep = (peak ?? -Infinity) - settings.peepCmH2O;
    const pressureMode = settings.ventilation?.mode === 'PCV' ? settings.ventilation : null;
    const limited = this.state.pressureLimitedBreath?.breathNumber === breath.number;
    const pressureBuilt = peakAbovePeep >= 7 && (limited || peakAbovePeep >= 20 ||
      (pressureMode !== null && peakAbovePeep >= pressureMode.pressureAbovePeepCmH2O - alarms.pressureToleranceCmH2O));
    const obstructionSignal = pressureBuilt ? Math.max(0, inspired, expired) : Infinity;
    this.equipmentAlarm.measure('possible-ett-obstruction', 'below', obstructionSignal, 0.12,
      seconds, alarms.delaySeconds, time, breath.number);
    if (this.gasExchange) {
      const etCo2 = this.state.measurements.endTidalCo2MmHg?.value;
      this.equipmentAlarm.measure('invalid-etco2', 'below', etCo2 === undefined ? 0 : 1, 0.5, seconds, alarms.delaySeconds, time, breath.number);
    }
  }

  private observeAlarmPair(pair: AlarmPair, reading: number | null, time: number, breath: number,
    seconds = 0, defaultDelay = 0): void {
    const settings = this.state.activeSettings;
    for (const direction of ['high', 'low'] as const) {
      const limit = pair[direction];
      const threshold = alarmThreshold(limit, this.scenario, settings);
      const rule = this.scenario.ventilatorEquipment?.alarmRules?.[limit.kind];
      const boundary = limit.kind !== 'high-etco2' && this.equipmentAlarm.active.has(limit.kind) && settings[limit.key] === undefined
        ? rule?.clearingThreshold ?? threshold : threshold;
      const violated = reading !== null && (direction === 'high' ? reading > boundary : reading < boundary);
      this.equipmentAlarm.observe(limit.kind, violated, reading ?? 0, threshold, seconds, rule?.delaySeconds ?? defaultDelay,
        time, breath);
    }
  }

  private observeEtCo2Alarm(time: number, seconds = 0): void {
    if (!this.gasExchange) return;
    const reading = this.state.measurements.endTidalCo2MmHg?.value;
    this.observeAlarmPair(alarmPairs.etCo2, reading === undefined ? null : Number(reading.toFixed(1)), time, this.state.breathNumber, seconds);
  }

  private observeCirculatoryAlarms(time: number, seconds = 0): void {
    const breath = this.state.breathNumber;
    const circulation = this.regional?.cardiovascular;
    const bloodGas = this.regional?.bloodGas;
    if (circulation) this.observeAlarmPair(alarmPairs.map, circulation.meanArterialPressureMmHg, time, breath, seconds);
    if (bloodGas) this.observeAlarmPair(alarmPairs.spO2, bloodGas.spO2Percent, time, breath, seconds);
  }

  private beginBreath(number: number, timeSeconds: number, supported = false, origin: 'trigger' | 'timed' | 'backup' = 'timed'): void {
    if (this.dyssynchrony) {
      this.dyssynchrony.observeEffort(timeSeconds, this.drive!.isEffortActive(timeSeconds), 'expiration');
      this.dyssynchrony.beginBreath(number, this.normalizeEventTime(timeSeconds), origin, this.regional!.totalDistendingVolumeL);
    }
    if (this.ards && !this.state.sandboxMode) {
      this.ardsBreathTotalPeep = this.regional!.mechanics.pressureEquilibrium().pressureCmH2O;
    }
    const mode = this.psvSettings;
    const psvDelivery = mode ? (supported ? supportedBreathSettings : backupSettings)(this.state.activeSettings, mode) : undefined;
    const settings = psvDelivery ?? this.state.activeSettings;
    const timing: BreathTiming = mode && supported ? {
      cycleTimeSeconds: 0, inspiratoryTimeSeconds: mode.maximumInspiratorySeconds,
      inspiratoryRiseTimeSeconds: mode.pressureRiseTimeSeconds, expiratoryTimeSeconds: Infinity, meanInspiratoryFlowLps: 0,
    } : calculateBreathTiming(settings);
    this.equipmentAlarm.observe('pressure-limit', false, 0, 0, 0, 0, timeSeconds, number);
    const flowPattern = this.state.activeSettings.flowPattern ?? 'square';
    const riseFraction = timing.inspiratoryRiseTimeSeconds / timing.inspiratoryTimeSeconds;
    const { airwayResistanceCmH2OPerLps, complianceLPerCmH2O } = this.scenario.patientMechanics;
    this.currentBreath = {
      number,
      startVolumeL: this.state.lungVolumeL,
      startLungVolumeL: this.regional?.totalDistendingVolumeL ?? this.state.lungVolumeL,
      endInspiratoryVolumeL: null,
      peakRecord: null,
      plateauRecord: null,
      totalPeepRecord: null,
      plateauCandidateCmH2O: null,
      totalPeepCandidateCmH2O: null,
      exhaledVolumeRecord: null,
      inspiratoryFlowLps: this.state.activeSettings.inspiratoryFlowLps,
      timing,
      flowPattern,
      riseFraction,
      peakPatientFlowLps: 0,
      peakPressureAt: this.regional ? 0 : peakPressureFraction(
        flowPattern, timing.inspiratoryTimeSeconds, airwayResistanceCmH2OPerLps * complianceLPerCmH2O, riseFraction,
      ),
      startTimeSeconds: timeSeconds,
      actualExpirationSeconds: timing.expiratoryTimeSeconds,
      supported,
      ...(psvDelivery ? { psvDeliveryMode: psvDelivery.ventilation } : {}),
    };
    this.gasExchange?.startBreath(timeSeconds, timing.cycleTimeSeconds);
    this.regional?.beginBreath();
    if (this.regional) {
      this.regional.beginLoop(number, settings);
      const onset = this.regional.mechanics.output('inspiration', settings.peepCmH2O,
        settings.inspiratoryFlowLps * normalizedInspiratoryFlow(flowPattern, 0, riseFraction), targetPressure(settings, 0));
      this.recordLoopSample(timeSeconds, onset);
    }
    this.updateAutoPeepState();
  }

  private updateAutoPeepState(): void {
    const breathStartVolume = this.currentBreath?.startVolumeL ?? this.state.lungVolumeL;
    const endExpiratoryVolumeL = this.state.phase === 'expiration' || this.state.phase === 'expiratory-hold'
      ? this.state.lungVolumeL
      : breathStartVolume;
    const autoPeepCmH2O = this.regional
      ? this.state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O
      : calculateAutoPeepCmH2O(endExpiratoryVolumeL, this.scenario.patientMechanics.complianceLPerCmH2O);
    this.state.autoPeepSafety = {
      ...this.state.autoPeepSafety,
      autoPeepCmH2O,
    };
  }

  private advanceOutcomeTimers(durationSeconds: number, timeSeconds: number, expiredVolumeL?: number, regionalGas?: RegionalGasSample): void {
    this.drive?.sample(this.normalizeEventTime(timeSeconds));
    if (this.dyssynchrony) {
      this.dyssynchrony.observeEffort(this.normalizeEventTime(timeSeconds), this.drive!.isEffortActive(timeSeconds), this.state.phase);
      this.dyssynchrony.observeVolume(this.regional!.totalDistendingVolumeL);
    }
    if (this.regional?.sensorConnected === false) {
      for (const key of ['endTidalCo2MmHg', 'plateauPressureCmH2O', 'totalPeepCmH2O', 'autoPeepCmH2O',
        'drivingPressureCmH2O', 'staticComplianceLPerCmH2O', 'dynamicComplianceLPerCmH2O',
        'airwayResistanceCmH2OPerLps'] as const) this.state.measurements[key] = null;
      this.observeEtCo2Alarm(timeSeconds);
    } else if (this.delayedEtCo2Alarm) this.observeEtCo2Alarm(timeSeconds, durationSeconds);
    this.updateAutoPeepState();
    const measurementHold = this.state.holdActive !== null && (this.regional?.intactMeasurementHold ?? true);
    if (!this.state.sandboxMode && this.regional?.inflationViolation) {
      this.stopForError({ ...this.regional.inflationViolation, timeSeconds });
      return;
    }
    if (this.regional?.hasAerationPhysics && !this.ards) {
      this.checkTerminalPressure(timeSeconds);
      if (this.state.status === 'failed') return;
    }
    const co2Failure = this.gasExchange?.advance(durationSeconds, timeSeconds, expiredVolumeL,
      !this.usesPassiveSafetyOutcomes, regionalGas, measurementHold);
    if (this.preload) {
      if (!this.state.sandboxMode) {
        const sample = this.regional!.preloadSample(timeSeconds, this.state.activeSettings.peepCmH2O);
        const error = this.preload.observe(sample, durationSeconds, this.state.holdActive !== null);
        if (error) this.stopForError(error);
      }
      return;
    }
    if (this.ards) {
      if (!this.state.sandboxMode) {
        const error = this.ards.observe(this.regional!.ardsMeasurements(null, null), timeSeconds, durationSeconds,
          this.state.holdActive !== null);
        if (error) this.stopForError(error);
      }
      return;
    }
    if (co2Failure) {
      this.stopForError(co2Failure);
      return;
    }
    const safety = this.state.autoPeepSafety;
    if (!this.usesPassiveSafetyOutcomes || durationSeconds <= 0) return;

    const rules = this.scenario.autoPeepSafetyRules;
    const assessmentEndsAt = rules.initialAssessmentSeconds ?? 0;
    const globalPressure = this.failureAutoPeep(safety.lastEndExpiratoryAutoPeepCmH2O, safety.lastEndExpiratorySafetyAutoPeepCmH2O);
    const regionalRisk = safety.regionalTrappingActive || safety.regionalOverdistensionActive;
    let recoveryDuration = 0;
    let recoveryEvaluationActive = safety.recoveryEvaluationActive;
    let recoveryEvaluationElapsedSeconds = safety.recoveryEvaluationElapsedSeconds;
    let recoveryCycleElapsedSeconds = safety.recoveryCycleElapsedSeconds;
    let recoveryStartAutoPeepCmH2O = safety.recoveryStartAutoPeepCmH2O;
    let recoveryLastAutoPeepCmH2O = safety.recoveryLastAutoPeepCmH2O;
    let recoveryHasConfirmedImprovement = safety.recoveryHasConfirmedImprovement;
    let hyperinflationStatus = safety.hyperinflationStatus;
    if (recoveryEvaluationActive) {
      const budgetRemaining = Math.max(
        0,
        rules.maximumRecoveryEvaluationSeconds - recoveryEvaluationElapsedSeconds,
      );
      recoveryDuration = Math.min(durationSeconds, budgetRemaining);
      recoveryEvaluationElapsedSeconds += recoveryDuration;
      recoveryCycleElapsedSeconds += recoveryDuration;
      if (recoveryEvaluationElapsedSeconds + SAFETY_COMPARISON_EPSILON >= rules.maximumRecoveryEvaluationSeconds) {
        recoveryEvaluationActive = false;
        recoveryCycleElapsedSeconds = 0;
        recoveryStartAutoPeepCmH2O = null;
        recoveryLastAutoPeepCmH2O = null;
        recoveryHasConfirmedImprovement = false;
        hyperinflationStatus = !regionalRisk && globalPressure <= rules.acceptableAutoPeepCmH2O
          ? 'stable'
          : 'persistently-elevated';
      }
    }

    // Both protections cover the beginning of this segment, so count only time after both.
    const unsafeDuration = Math.min(durationSeconds - recoveryDuration, Math.max(0, timeSeconds - assessmentEndsAt));
    const criticalErrorActive = !recoveryEvaluationActive && timeSeconds >= assessmentEndsAt &&
      (regionalRisk || globalPressure > rules.excessiveAutoPeepCmH2O);
    const criticalErrorElapsedSeconds = criticalErrorActive
      ? safety.criticalErrorElapsedSeconds + unsafeDuration
      : safety.criticalErrorElapsedSeconds;
    const successConditionElapsedSeconds = this.gasExchange
      ? safety.successConditionElapsedSeconds
      : safety.successConditionActive ? safety.successConditionElapsedSeconds + durationSeconds : 0;
    this.state.autoPeepSafety = {
      ...safety,
      hyperinflationStatus,
      criticalErrorActive,
      criticalErrorElapsedSeconds,
      recoveryEvaluationActive,
      recoveryEvaluationElapsedSeconds,
      recoveryCycleElapsedSeconds,
      recoveryStartAutoPeepCmH2O,
      recoveryLastAutoPeepCmH2O,
      recoveryHasConfirmedImprovement,
      successConditionElapsedSeconds,
    };
    if (
      criticalErrorActive &&
      criticalErrorElapsedSeconds + SAFETY_COMPARISON_EPSILON >= rules.maximumUnsafeExposureSeconds
    ) {
      this.triggerError('critical', timeSeconds);
    } else if (
      !this.gasExchange && safety.successConditionActive &&
      successConditionElapsedSeconds + SAFETY_COMPARISON_EPSILON >= rules.successDurationSeconds
    ) {
      this.triggerSuccess(timeSeconds);
    }
  }

  private observeEndExpiratoryAutoPeep(timeSeconds: number): void {
    this.updateAutoPeepState();
    const safety = this.state.autoPeepSafety;
    const activePeep = this.state.activeSettings.peepCmH2O;
    const peer = this.regional?.mechanics.pressureEquilibrium();
    const effort = this.drive?.pleuralPressure(this.regional!.mechanics.dynamics!.elapsedSeconds) ?? 0;
    const totalPeep = peer ? peer.pressureCmH2O === null ? activePeep : peer.pressureCmH2O - effort : undefined;
    if (this.ards || this.preload) {
      const intrinsic = (totalPeep ?? activePeep) - activePeep;
      this.state.autoPeepSafety = { ...safety, autoPeepCmH2O: intrinsic, lastEndExpiratoryAutoPeepCmH2O: intrinsic,
        lastEndExpiratorySafetyAutoPeepCmH2O: intrinsic };
      return;
    }
    const initialPeep = this.scenario.initialSettings.peepCmH2O;
    const compliance = this.scenario.patientMechanics.complianceLPerCmH2O;
    const currentAutoPeepCmH2O = totalPeep === undefined
      ? calculateAutoPeepCmH2O(this.state.lungVolumeL, compliance) : totalPeep - activePeep;
    const currentSafetyAutoPeepCmH2O = totalPeep === undefined
      ? calculateSafetyEquivalentAutoPeepCmH2O(this.state.lungVolumeL, activePeep, initialPeep, compliance) : totalPeep - initialPeep;
    const globalPressure = this.failureAutoPeep(currentAutoPeepCmH2O, currentSafetyAutoPeepCmH2O);
    const rules = this.scenario.autoPeepSafetyRules;
    const regionalWorseningCmH2O = this.regional?.regionalWorsening();
    const regionalOverdistensionCmH2O = this.regional?.regionalOverdistension();
    const enforceRegionalDistension = rules.enforceRegionalDistension !== false;
    const regionalTrappingActive = enforceRegionalDistension && (regionalWorseningCmH2O ?? 0) > rules.measurementToleranceCmH2O;
    const regionalOverdistensionActive = enforceRegionalDistension && (regionalOverdistensionCmH2O ?? 0) > rules.measurementToleranceCmH2O;
    const regionalRisk = regionalTrappingActive || regionalOverdistensionActive;
    const acceptable = !regionalRisk && globalPressure <= rules.acceptableAutoPeepCmH2O;
    const excessive = regionalRisk || globalPressure > rules.excessiveAutoPeepCmH2O;
    const severity = this.safetySeverity(globalPressure, regionalWorseningCmH2O, regionalOverdistensionCmH2O);
    let recoveryEvaluationActive = safety.recoveryEvaluationActive;
    let recoveryEvaluationElapsedSeconds = safety.recoveryEvaluationElapsedSeconds;
    let recoveryCycleElapsedSeconds = safety.recoveryCycleElapsedSeconds;
    let recoveryStartAutoPeepCmH2O = safety.recoveryStartAutoPeepCmH2O;
    let recoveryLastAutoPeepCmH2O = safety.recoveryLastAutoPeepCmH2O;
    let recoveryHasConfirmedImprovement = safety.recoveryHasConfirmedImprovement;

    if (acceptable) {
      recoveryEvaluationActive = false;
      recoveryEvaluationElapsedSeconds = 0;
      recoveryCycleElapsedSeconds = 0;
      recoveryStartAutoPeepCmH2O = null;
      recoveryLastAutoPeepCmH2O = null;
      recoveryHasConfirmedImprovement = false;
    } else if (recoveryEvaluationActive) {
      const cycleTimeSeconds = calculateBreathTiming(this.state.activeSettings).cycleTimeSeconds;
      if (recoveryCycleElapsedSeconds + SAFETY_COMPARISON_EPSILON >= cycleTimeSeconds) {
        if (!recoveryHasConfirmedImprovement) {
          const recoveryStart = recoveryStartAutoPeepCmH2O ?? severity;
          const improvement = recoveryStart - severity;
          if (improvement + rules.measurementToleranceCmH2O >= rules.minimumMeaningfulImprovementCmH2O) {
            recoveryHasConfirmedImprovement = true;
            recoveryLastAutoPeepCmH2O = severity;
          } else {
            recoveryEvaluationActive = false;
          }
        } else {
          const previousRecoveryValue = recoveryLastAutoPeepCmH2O ?? severity;
          const improvement = previousRecoveryValue - severity;
          if (improvement > rules.measurementToleranceCmH2O) {
            recoveryLastAutoPeepCmH2O = severity;
          } else {
            recoveryEvaluationActive = false;
          }
        }
      }
    }

    if (!recoveryEvaluationActive) {
      recoveryCycleElapsedSeconds = 0;
      recoveryStartAutoPeepCmH2O = null;
      recoveryLastAutoPeepCmH2O = null;
      recoveryHasConfirmedImprovement = false;
    }
    const criticalErrorActive = !this.state.sandboxMode && !recoveryEvaluationActive &&
      timeSeconds >= (rules.initialAssessmentSeconds ?? 0) &&
      excessive;
    const successConditionActive = !this.state.sandboxMode && !regionalRisk &&
      this.globalHyperinflation(currentAutoPeepCmH2O, currentSafetyAutoPeepCmH2O) <= rules.successAutoPeepThresholdCmH2O + SAFETY_COMPARISON_EPSILON &&
      (!this.gasExchange || safety.successConditionActive);
    const previousGlobal = this.failureAutoPeep(safety.lastEndExpiratoryAutoPeepCmH2O, safety.lastEndExpiratorySafetyAutoPeepCmH2O);
    const increased = severity > this.safetySeverity(previousGlobal, safety.regionalWorseningCmH2O, safety.regionalOverdistensionCmH2O) + rules.measurementToleranceCmH2O;
    const hyperinflationStatus = recoveryEvaluationActive
      ? 'recovering'
      : acceptable
        ? 'stable'
        : increased
          ? 'worsening'
          : 'persistently-elevated';
    this.state.autoPeepSafety = {
      ...safety,
      autoPeepCmH2O: currentAutoPeepCmH2O,
      hyperinflationStatus,
      criticalErrorActive,
      regionalTrappingActive,
      regionalWorseningCmH2O,
      regionalOverdistensionActive,
      regionalOverdistensionCmH2O,
      communicatingPressureAvailable: peer ? peer.status === 'valid' : undefined,
      criticalErrorElapsedSeconds: acceptable
        ? 0
        : safety.criticalErrorElapsedSeconds,
      recoveryEvaluationActive,
      recoveryEvaluationElapsedSeconds,
      recoveryCycleElapsedSeconds,
      recoveryStartAutoPeepCmH2O,
      recoveryLastAutoPeepCmH2O,
      recoveryHasConfirmedImprovement,
      successConditionActive,
      successConditionElapsedSeconds: successConditionActive && safety.successConditionActive
        ? safety.successConditionElapsedSeconds
        : 0,
      lastEndExpiratoryAutoPeepCmH2O: currentAutoPeepCmH2O,
      lastEndExpiratorySafetyAutoPeepCmH2O: currentSafetyAutoPeepCmH2O,
    };
  }

  private evaluateCombinedCompletion(blockers: ScenarioCompletionBlocker[], breathDuration: number, timeSeconds: number): void {
    const { gasExchange } = this.scenario;
    if (!gasExchange) return;
    const safety = this.state.autoPeepSafety;
    const acceptable = blockers.length === 0;
    const elapsed = acceptable && safety.successConditionActive
      ? safety.successConditionElapsedSeconds + breathDuration
      : 0;
    this.state.completionBlockers = blockers;
    safety.successConditionActive = acceptable;
    safety.successConditionElapsedSeconds = elapsed;
    if (acceptable && elapsed + SAFETY_COMPARISON_EPSILON >= gasExchange.completion.observationSeconds) {
      this.triggerSuccess(timeSeconds);
    }
  }

  private mechanicalCompletionBlockers(): ScenarioCompletionBlocker[] {
    const safety = this.state.autoPeepSafety;
    const rules = this.scenario.autoPeepSafetyRules;
    const target = rules.successAutoPeepThresholdCmH2O + SAFETY_COMPARISON_EPSILON;
    const blockers: ScenarioCompletionBlocker[] = [];
    if (safety.lastEndExpiratoryAutoPeepCmH2O > target) blockers.push('end-expiratory-autopeep');
    else if (safety.lastEndExpiratorySafetyAutoPeepCmH2O > target) blockers.push('absolute-distension');
    if (safety.regionalTrappingActive) blockers.push('regional-trapping');
    if (safety.regionalOverdistensionActive) blockers.push('regional-overdistension');
    const globalPressureMet = this.globalHyperinflation(safety.lastEndExpiratoryAutoPeepCmH2O, safety.lastEndExpiratorySafetyAutoPeepCmH2O) <= target;
    if (!this.regional) {
      if (globalPressureMet && this.predictedSafetyAutoPeep() > target) blockers.push('projected-autopeep');
      return blockers;
    }
    if (this.regional.usesBackgroundForecasts && !this.pendingForecastRecovery) {
      this.regional.retainForecasts([this.state.activeSettings]);
    }
    const forecast = this.regional.prepareForecast(this.state.activeSettings);
    if (forecast !== 'ready') {
      blockers.push(forecast === 'pending' ? 'forecast-pending' : 'mechanics-forecast-unavailable');
      return blockers;
    }
    const prediction = this.regional.forecastMechanics(this.state.activeSettings);
    if (!prediction.converged) {
      blockers.push('mechanics-forecast-unavailable');
      return blockers;
    }
    if (globalPressureMet && (prediction.autoPeepCmH2O > target ||
        prediction.totalPeepCmH2O - this.scenario.initialSettings.peepCmH2O > target)) blockers.push('projected-autopeep');
    if (prediction.plateauCmH2O >= rules.terminalPplatCmH2O) blockers.push('projected-plateau');
    if (rules.enforceRegionalDistension !== false && !safety.regionalTrappingActive &&
        this.regional.regionalWorsening(prediction.endExpiratoryVolumesL, prediction.dynamicState?.aeration,
          prediction.regionalAutoPeepCmH2O.map((p) => p + this.state.activeSettings.peepCmH2O),
          prediction.totalPeepCmH2O) > rules.measurementToleranceCmH2O) blockers.push('projected-regional-trapping');
    if (rules.enforceRegionalDistension !== false && !safety.regionalOverdistensionActive &&
        this.regional.regionalOverdistension(prediction.endInspiratoryVolumesL, prediction.inspiratoryAeration,
          prediction.regionalEndInspiratoryTranspulmonaryCmH2O) > rules.measurementToleranceCmH2O) blockers.push('projected-regional-overdistension');
    return blockers;
  }

  private safetySeverity(global: number, regionalTrapping = 0, regionalOverdistension = 0): number {
    const rules = this.scenario.autoPeepSafetyRules;
    if (rules.enforceRegionalDistension === false) return global;
    const regionalWorsening = Math.max(regionalTrapping, regionalOverdistension);
    return regionalWorsening > rules.measurementToleranceCmH2O ? Math.max(global, rules.excessiveAutoPeepCmH2O + regionalWorsening) : global;
  }

  private globalHyperinflation(intrinsic: number, initialPeepReferenced: number): number {
    return this.regional ? Math.max(intrinsic, initialPeepReferenced) : initialPeepReferenced;
  }

  private failureAutoPeep(intrinsic: number, initialPeepReferenced: number): number {
    return this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure
      ? intrinsic
      : this.globalHyperinflation(intrinsic, initialPeepReferenced);
  }

  private checkTerminalPressure(timeSeconds: number): void {
    if (this.state.sandboxMode) return;
    const mechanics = this.regional?.mechanics;
    if (mechanics?.dynamics?.thoracicEnabled && Math.max(...mechanics.relaxedPressures()) < this.scenario.autoPeepSafetyRules.terminalPplatCmH2O - SAFETY_COMPARISON_EPSILON) return;
    const plateauPressureCmH2O = mechanics ? mechanics.pressureEquilibrium().pressureCmH2O : calculateAlveolarPressureCmH2O(
      this.state.activeSettings.peepCmH2O,
      this.state.lungVolumeL,
      this.scenario.patientMechanics.complianceLPerCmH2O,
    );
    if (plateauPressureCmH2O !== null && plateauPressureCmH2O + SAFETY_COMPARISON_EPSILON >= this.scenario.autoPeepSafetyRules.terminalPplatCmH2O) {
      this.triggerError('terminal', timeSeconds, plateauPressureCmH2O);
    }
  }

  private triggerSuccess(timeSeconds: number): void {
    if (this.state.status !== 'running' || this.state.sandboxMode) return;
    const gas = this.gasExchange?.getSnapshot();
    const configuration = this.scenario.gasExchange;
    const { currentMaximum, previousMaximum, attempted } = this.pressureAssessment;
    this.state.success = {
      preload: this.preload?.debrief(),
      ards: this.ards ? { pbwKg: calculatePredictedBodyWeightKg(this.scenario.patientProfile), baseline: this.ards.baseline,
        drivingPressure: this.ards.drivingPressureFeedback(), final: this.regional!.ardsMeasurements(
        this.state.measurements.deliveredTidalVolumeL?.value ?? null, this.ards.plateau) } : undefined,
      timeSeconds,
      initialAutoPeepCmH2O: this.regional?.initialAutoPeepCmH2O ?? calculateAutoPeepCmH2O(
        this.scenario.initialLungVolumeAbovePeepL ?? 0, this.scenario.patientMechanics.complianceLPerCmH2O),
      autoPeepCmH2O: this.state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O,
      targetAutoPeepCmH2O: this.scenario.autoPeepSafetyRules.successAutoPeepThresholdCmH2O,
      durationSeconds: this.preload?.rules.stabilitySeconds ?? this.ards?.rules.stabilitySeconds ??
        configuration?.completion.observationSeconds ?? this.scenario.autoPeepSafetyRules.successDurationSeconds,
      initialSettings: copySettings(this.scenario.initialSettings),
      settingsAtSuccess: copySettings(this.state.activeSettings),
      unassessedPeakPressureAbovePeepCmH2O: Math.max(attempted ? 0 : currentMaximum, previousMaximum) || undefined,
      incompletePressureAssessmentCmH2O: Math.max(this.pressureAssessment.incomplete, this.pressureAssessment.previousIncomplete) || undefined,
      gasExchange: gas && configuration && gas.lastBreathAlveolarVentilationLpm !== null ? {
        initialAlveolarCo2MmHg: configuration.initialAlveolarCo2MmHg,
        alveolarCo2MmHg: gas.alveolarCo2MmHg,
        alveolarVentilationLpm: gas.lastBreathAlveolarVentilationLpm,
        systemic: Boolean(this.regional),
      } : undefined,
      regionalChanges: this.regional?.regionalChanges(this.scenario.initialSettings.peepCmH2O),
    };
    this.state.status = 'completed';
    this.regional?.retainForecasts([]);
    this.pendingForecastRecovery = undefined;
    this.state.simulationTimeSeconds = timeSeconds;
    this.state.autoPeepSafety = {
      ...this.state.autoPeepSafety,
      criticalErrorActive: false,
      criticalErrorElapsedSeconds: 0,
      successConditionActive: false,
    };
  }

  private triggerError(type: SimulationErrorType, timeSeconds: number, plateauPressureCmH2O?: number): void {
    this.stopForError(type === 'critical'
      ? {
          type,
          timeSeconds,
          autoPeepCmH2O: this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure
            ? this.state.autoPeepSafety.lastEndExpiratoryAutoPeepCmH2O
            : this.state.autoPeepSafety.lastEndExpiratorySafetyAutoPeepCmH2O,
          durationSeconds: this.state.autoPeepSafety.criticalErrorElapsedSeconds,
          thresholdCmH2O: this.scenario.autoPeepSafetyRules.excessiveAutoPeepCmH2O,
          regionalTrapping: this.state.autoPeepSafety.regionalTrappingActive,
          regionalOverdistension: this.state.autoPeepSafety.regionalOverdistensionActive,
        }
      : {
          type,
          timeSeconds,
          plateauPressureCmH2O: plateauPressureCmH2O ?? 0,
          thresholdCmH2O: this.scenario.autoPeepSafetyRules.terminalPplatCmH2O,
        });
  }

  private stopForError(error: SimulationError): void {
    if (this.state.sandboxMode ||
        (this.state.status !== 'running' && !(this.state.status === 'paused' && error.type === 'failure-to-escalate'))) return;
    this.state.error = error;
    this.state.status = 'failed';
    this.regional?.retainForecasts([]);
    this.pendingForecastRecovery = undefined;
    this.state.completionBlockers = null;
    this.state.simulationTimeSeconds = error.timeSeconds;
    this.state.autoPeepSafety = {
      ...this.state.autoPeepSafety,
      hyperinflationStatus: error.type === 'co2' || error.type === 'circulatory-collapse' || error.type === 'failure-to-escalate'
        ? this.state.autoPeepSafety.hyperinflationStatus : 'critical',
      criticalErrorActive: false,
      recoveryEvaluationActive: false,
      successConditionActive: false,
    };
  }

  private updateDerivedPressureMeasurements(breath: CurrentBreath): void {
    if (this.regional && (this.regional.mechanics.regions.length > 1 || this.regional.mechanics.dynamics)) return;
    if (breath.flowPattern !== 'square' || !breath.peakRecord || !breath.plateauRecord || breath.plateauRecord.incompleteEquilibration) return;
    const resistance = calculateAirwayResistance(
      breath.peakRecord.value,
      breath.plateauRecord.value,
      breath.inspiratoryFlowLps,
    );
    if (resistance !== null) {
      this.recordMeasurement('airwayResistanceCmH2OPerLps', createMeasurementRecord(
        resistance,
        breath.number,
        breath.plateauRecord.timestampSeconds,
      ));
    }
  }

  private updateDerivedVolumeMeasurements(breath: CurrentBreath, timeSeconds: number): void {
    if (!breath.plateauRecord || !breath.totalPeepRecord) return;
    const plateau = breath.plateauRecord.value;
    const totalPeep = breath.totalPeepRecord.value;
    const drivingPressure = calculateDrivingPressure(plateau, totalPeep);
    const drivingRecord = createMeasurementRecord(drivingPressure, breath.number, timeSeconds);
    if (breath.plateauRecord.incompleteEquilibration || breath.totalPeepRecord.incompleteEquilibration) {
      drivingRecord.incompleteEquilibration = true;
    }
    this.recordMeasurement('drivingPressureCmH2O', drivingRecord);
    this.state.measurements.staticComplianceLPerCmH2O = null;
    if (drivingRecord.incompleteEquilibration || breath.plateauHoldVolumeL === undefined || breath.totalPeepHoldVolumeL === undefined) return;
    const compliance = calculateStaticCompliance(breath.plateauHoldVolumeL - breath.totalPeepHoldVolumeL, plateau, totalPeep);
    if (compliance !== null) {
      const record = createMeasurementRecord(compliance, breath.number, timeSeconds);
      this.recordMeasurement('staticComplianceLPerCmH2O', record);
    }
  }

  private measurementsInWindow(start: number): SimulationState['measurementHistory'] {
    const history = this.state.measurementHistory;
    let index = history.length;
    while (index > 0 && history[index - 1].record.timestampSeconds >= start) index--;
    return history.slice(index).map(({ metric, record }) => ({ metric, record: { ...record } }));
  }

  private recordMeasurement<K extends keyof SimulationMeasurements>(metric: K, record: MeasurementRecord): void {
    this.state.measurements[metric] = record;
    this.state.measurementHistory.push({ metric, record: { ...record } });
  }

  private zeroFlowPressure(): OutputSample {
    if (this.regional) {
      const phase = this.state.phase === 'expiratory-hold' ? 'expiratory-hold' : 'inspiratory-hold';
      return this.regional.output(phase, this.state.activeSettings.peepCmH2O);
    }
    return {
      flowLps: 0,
      pressureCmH2O:
        this.state.activeSettings.peepCmH2O +
        this.state.lungVolumeL / this.scenario.patientMechanics.complianceLPerCmH2O,
    };
  }

  private recordWaveform(sample: WaveformSample): void {
    pushWaveformSample(this.state.waveforms, sample, this.dyssynchronyAssessment ? assessmentHistorySeconds : WAVEFORM_WINDOW_SECONDS);
  }

  captureWaveforms(start: number, end: number) {
    return cloneWaveformSeries(this.state.waveforms, start, end);
  }

  private recordPhaseBoundarySample(timeSeconds: number, sample: {
    pressureCmH2O: number;
    flowLps: number;
    lungVolumeL: number;
    capnographyMmHg?: number | null;
  }): void {
    const lastPoint = this.state.waveforms.pressureCmH2O.at(-1);
    const boundedTime = Math.max(
      lastPoint?.timeSeconds ?? 0,
      Math.min(this.waveformStepEndTime, timeSeconds),
    );
    this.recordWaveform({
      ...sample,
      lungVolumeL: this.waveformVolume(sample.lungVolumeL),
      timeSeconds: boundedTime,
      capnographyMmHg: sample.capnographyMmHg === undefined ? this.capnographyForDisplay() : sample.capnographyMmHg,
    });
  }

  private waveformVolume(volumeAboveSetPeep: number): number {
    if (this.dyssynchrony) return this.regional!.volumeAbovePeep(this.scenario.initialSettings.peepCmH2O);
    return this.regional?.sensorVolumeL ?? (this.regional?.mechanics.dynamics
      ? this.regional.volumeAbovePeep(this.scenario.initialSettings.peepCmH2O) : volumeAboveSetPeep);
  }

  private capnographyForDisplay(): number | null | undefined {
    return this.gasExchange ? this.regional?.sensorConnected === false ? null : this.gasExchange.capnographyMmHg : undefined;
  }

  private normalizeEventTime(timeSeconds: number): number {
    return Math.abs(timeSeconds - this.waveformStepEndTime) <= 1e-9
      ? this.waveformStepEndTime
      : timeSeconds;
  }

  private recordLoopSample(timeSeconds: number, output: OutputSample): void {
    if (this.state.phase === 'ready' || !this.regional || !output.regionalFlowsLps) return;
    this.regional.recordLoop(this.normalizeEventTime(timeSeconds), this.state.phase, {
      pressureCmH2O: output.pressureCmH2O, flowLps: output.flowLps, regionalFlowsLps: output.regionalFlowsLps,
    });
  }

  private applyPendingSettings(timeSeconds: number): void {
    if (!this.state.pendingSettings) return;
    const previousSettings = this.state.activeSettings;
    const previousPeepCmH2O = this.state.activeSettings.peepCmH2O;
    this.state.activeSettings = { ...this.state.pendingSettings };
    this.state.pendingSettings = null;
    if (this.regional && this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure &&
        previousPeepCmH2O !== this.state.activeSettings.peepCmH2O) {
      // The new setting changes the reference immediately. The sampled total PEEP stays fixed.
      const safety = this.state.autoPeepSafety;
      safety.lastEndExpiratoryAutoPeepCmH2O += previousPeepCmH2O - this.state.activeSettings.peepCmH2O;
      if (!safety.regionalTrappingActive && !safety.regionalOverdistensionActive &&
          safety.lastEndExpiratoryAutoPeepCmH2O <= this.scenario.autoPeepSafetyRules.acceptableAutoPeepCmH2O) {
        safety.criticalErrorActive = false;
        safety.criticalErrorElapsedSeconds = 0;
      }
    }
    if (this.state.activeSettings.highPressureAlarmCmH2O !== previousSettings.highPressureAlarmCmH2O) {
      this.equipmentAlarm.resetHighPressureAlarm(timeSeconds);
    }
    this.state.lungVolumeL = this.regional?.volumeAbovePeep(this.state.activeSettings.peepCmH2O) ?? rebaseLungVolumeForPeepChange(
      this.state.lungVolumeL,
      previousPeepCmH2O,
      this.state.activeSettings.peepCmH2O,
      this.scenario.patientMechanics.complianceLPerCmH2O,
    );
    if (this.psvSettings) {
      const previous = previousSettings.ventilation;
      if (previous?.mode !== 'PSV') this.state.measurements.inspiratoryExpiratoryRatio = null;
      if (previous?.mode === 'PSV' && (JSON.stringify(previous.trigger) !== JSON.stringify(this.psvSettings.trigger) ||
          previousPeepCmH2O !== this.state.activeSettings.peepCmH2O)) this.pressureSupport?.resetDetector();
    } else {
      this.recordMeasurement('inspiratoryExpiratoryRatio', createMeasurementRecord(
        calculateInspiratoryExpiratoryRatio(this.state.activeSettings), this.state.breathNumber, timeSeconds,
      ));
    }
    const changedKeys = (Object.keys(this.state.activeSettings) as (keyof VentilatorSettings)[]).filter((key) => {
      if (key === 'ventilation') return JSON.stringify(this.state.activeSettings.ventilation ?? { mode: 'VCV' }) !==
        JSON.stringify(previousSettings.ventilation ?? { mode: 'VCV' });
      if (key === 'flowPattern') return (this.state.activeSettings.flowPattern ?? 'square') !== (previousSettings.flowPattern ?? 'square');
      return this.state.activeSettings[key] !== previousSettings[key];
    });
    const settingsChanged = changedKeys.some((key) => key !== 'highPressureAlarmCmH2O');
    const pressureSettingsChanged = changedKeys.some((key) => key !== 'fio2Percent' && key !== 'highPressureAlarmCmH2O');
    if (pressureSettingsChanged) {
      const { currentMaximum, previousMaximum, incomplete, previousIncomplete, attempted } = this.pressureAssessment;
      this.pressureAssessment = { currentMaximum: 0, previousMaximum: Math.max(attempted ? 0 : currentMaximum, previousMaximum), assessed: false, attempted: false,
        incomplete: 0, previousIncomplete: Math.max(incomplete, previousIncomplete) };
    }
    if (this.state.activeSettings.flowPattern && this.state.activeSettings.flowPattern !== 'square') {
      this.state.measurements.airwayResistanceCmH2OPerLps = null;
    }
    if (this.ards) {
      if (caseVentilationChanged(previousSettings, this.state.activeSettings)) this.ards.settingsApplied();
      return;
    }
    if (this.preload) {
      if (!this.state.sandboxMode && this.state.phase !== 'ready' && caseVentilationChanged(previousSettings, this.state.activeSettings)) {
        this.preload.settingsApplied(this.regional!.preloadSample(timeSeconds, this.state.activeSettings.peepCmH2O));
      }
      return;
    }
    if (this.dyssynchronyAssessment) {
      if (changedKeys.length > 0) this.dyssynchronyAssessment.restartVerification(timeSeconds);
      return;
    }
    if (!settingsChanged || this.state.status === 'completed') return;
    if (this.gasExchange && this.usesPassiveSafetyOutcomes) {
      this.state.completionBlockers = null;
      this.state.autoPeepSafety.successConditionActive = false;
      this.state.autoPeepSafety.successConditionElapsedSeconds = 0;
      if (this.regional?.usesBackgroundForecasts) {
        this.pendingForecastRecovery = previousSettings;
        this.applyForecastRecovery(timeSeconds);
        return;
      }
      this.gasExchange.evaluateSettings(previousSettings, this.state.activeSettings);
    }
    if (this.usesPassiveSafetyOutcomes) this.evaluateSettingsForRecovery(timeSeconds);
  }

  private applyForecastRecovery(timeSeconds = this.state.simulationTimeSeconds): void {
    const previous = this.pendingForecastRecovery;
    if (!previous || !this.regional || !this.gasExchange) return;
    const active = this.state.activeSettings;
    const compareCo2 = this.gasExchange.needsRecoveryForecast;
    this.regional.retainForecasts(compareCo2 ? [active, previous] : [active]);
    const currentForecast = this.regional.prepareForecast(active);
    const previousForecast = compareCo2 ? this.regional.prepareForecast(previous) : 'ready';
    if (currentForecast === 'pending' || previousForecast === 'pending') return;
    this.pendingForecastRecovery = undefined;
    this.gasExchange.evaluateSettings(previous, active);
    this.evaluateSettingsForRecovery(timeSeconds, currentForecast === 'unavailable');
  }

  private predictedSafetyAutoPeep(forFailure = false): number {
    if (this.regional) {
      const prediction = this.regional.forecastMechanics(this.state.activeSettings);
      if (forFailure && this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure) {
        return prediction.converged ? prediction.autoPeepCmH2O : Infinity;
      }
      return prediction.converged
        ? this.globalHyperinflation(prediction.autoPeepCmH2O, prediction.totalPeepCmH2O - this.scenario.initialSettings.peepCmH2O)
        : Infinity;
    }
    const prediction = predictSteadyStateHyperinflation(
      this.state.activeSettings,
      this.scenario.patientMechanics,
    );
    if (forFailure && this.scenario.autoPeepSafetyRules.useCurrentPeepForFailure) return prediction.autoPeepCmH2O;
    return calculateSafetyEquivalentAutoPeepCmH2O(
      prediction.trappedVolumeL,
      this.state.activeSettings.peepCmH2O,
      this.scenario.initialSettings.peepCmH2O,
      this.scenario.patientMechanics.complianceLPerCmH2O,
    );
  }

  private evaluateSettingsForRecovery(timeSeconds: number, forecastFailed = false): void {
    if (this.state.sandboxMode) return;
    const rules = this.scenario.autoPeepSafetyRules;
    const safety = this.state.autoPeepSafety;
    const globalPressure = this.failureAutoPeep(safety.lastEndExpiratoryAutoPeepCmH2O, safety.lastEndExpiratorySafetyAutoPeepCmH2O);
    const currentAutoPeepCmH2O = this.safetySeverity(globalPressure, safety.regionalWorseningCmH2O, safety.regionalOverdistensionCmH2O);
    if (currentAutoPeepCmH2O <= rules.excessiveAutoPeepCmH2O) return;

    const predictedSafetyAutoPeepCmH2O = forecastFailed ? Infinity : this.predictedSafetyAutoPeep(true);
    let regionalRecoveryEligible = !forecastFailed;
    let forecastUnavailable = forecastFailed;
    if (this.regional && !forecastFailed) {
      const prediction = this.regional.forecastMechanics(this.state.activeSettings);
      forecastUnavailable = !prediction.converged;
      regionalRecoveryEligible = prediction.converged && prediction.plateauCmH2O < rules.terminalPplatCmH2O &&
        (rules.enforceRegionalDistension === false ||
          (this.regional.regionalWorsening(prediction.endExpiratoryVolumesL, prediction.dynamicState?.aeration,
            prediction.regionalAutoPeepCmH2O.map((p) => p + this.state.activeSettings.peepCmH2O),
            prediction.totalPeepCmH2O) <= rules.measurementToleranceCmH2O &&
          this.regional.regionalOverdistension(prediction.endInspiratoryVolumesL, prediction.inspiratoryAeration,
            prediction.regionalEndInspiratoryTranspulmonaryCmH2O) <= rules.measurementToleranceCmH2O));
      const completion = this.scenario.gasExchange?.completion;
      if (regionalRecoveryEligible && this.regional.mechanics.nonlinearElasticity && completion &&
          predictedSafetyAutoPeepCmH2O <= rules.excessiveAutoPeepCmH2O + rules.measurementToleranceCmH2O) {
        const gas = this.regional.forecastVentilation(this.state.activeSettings);
        forecastUnavailable = !gas?.converged;
        regionalRecoveryEligible = !!gas?.converged && gas.maxSystemicCo2MmHg <= completion.maximumCo2MmHg &&
          gas.effectiveVentilationLpm >= completion.minimumAlveolarVentilationLpm;
      }
    }
    const predictedRecovery = (this.scenario.ventilatorEquipment && forecastUnavailable) ||
      (regionalRecoveryEligible && predictedSafetyAutoPeepCmH2O <= rules.excessiveAutoPeepCmH2O + rules.measurementToleranceCmH2O &&
      currentAutoPeepCmH2O - predictedSafetyAutoPeepCmH2O + rules.measurementToleranceCmH2O >=
        rules.minimumMeaningfulImprovementCmH2O);
    if (!predictedRecovery) {
      if (safety.recoveryEvaluationActive) {
        this.state.autoPeepSafety = {
          ...safety,
          recoveryEvaluationActive: false,
          recoveryCycleElapsedSeconds: 0,
          recoveryStartAutoPeepCmH2O: null,
          recoveryLastAutoPeepCmH2O: null,
          recoveryHasConfirmedImprovement: false,
          criticalErrorActive: timeSeconds >= (rules.initialAssessmentSeconds ?? 0),
          hyperinflationStatus: 'persistently-elevated',
        };
      }
      return;
    }

    if (!safety.recoveryEvaluationActive &&
      safety.recoveryEvaluationElapsedSeconds >= rules.maximumRecoveryEvaluationSeconds) return;

    this.state.autoPeepSafety = {
      ...safety,
      hyperinflationStatus: 'recovering',
      criticalErrorActive: false,
      recoveryEvaluationActive: true,
      recoveryCycleElapsedSeconds: 0,
      recoveryStartAutoPeepCmH2O: currentAutoPeepCmH2O,
      recoveryLastAutoPeepCmH2O: currentAutoPeepCmH2O,
      recoveryHasConfirmedImprovement: false,
    };
  }

  private requireCurrentBreath(): CurrentBreath {
    if (!this.currentBreath) throw new Error('Breath state was not initialized before advancing the engine.');
    return this.currentBreath;
  }
}

function copySettings(settings: VentilatorSettings): VentilatorSettings {
  const mode = settings.ventilation;
  return { ...settings, ...(settings.assistControlTrigger && { assistControlTrigger: { ...settings.assistControlTrigger } }),
    ...(mode && { ventilation: mode.mode === 'PSV'
    ? { ...mode, trigger: { ...mode.trigger }, backup: { ...mode.backup } } : { ...mode } }) };
}

function cloneMeasurements(measurements: SimulationMeasurements): SimulationMeasurements {
  return Object.fromEntries(
    Object.entries(measurements).map(([key, record]) => [key, record ? { ...record } : null]),
  ) as unknown as SimulationMeasurements;
}

export type { RespiratoryPhase };


function caseVentilationChanged(a: VentilatorSettings, b: VentilatorSettings): boolean {
  return a.tidalVolumeL !== b.tidalVolumeL || a.respiratoryRateBpm !== b.respiratoryRateBpm ||
    a.peepCmH2O !== b.peepCmH2O || a.fio2Percent !== b.fio2Percent || a.inspiratoryFlowLps !== b.inspiratoryFlowLps ||
    a.inspiratoryPressureCutoffCmH2O !== b.inspiratoryPressureCutoffCmH2O ||
    a.inspiratoryPauseSeconds !== b.inspiratoryPauseSeconds || (a.flowPattern ?? 'square') !== (b.flowPattern ?? 'square') ||
    (a.inspiratoryRiseTimeSeconds ?? 0) !== (b.inspiratoryRiseTimeSeconds ?? 0) ||
    JSON.stringify(a.ventilation ?? { mode: 'VCV' }) !== JSON.stringify(b.ventilation ?? { mode: 'VCV' });
}
