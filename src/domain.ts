import type { PeriodicMechanicsCheckpoint, RegionalPrehistory } from './engine/regionalLungModel';
import type { EquipmentFaultConfiguration } from './engine/equipmentFaults';

export type VentilatorMode = 'VC-CMV';
export type FlowPattern = 'square' | 'full-ramp' | 'half-ramp' | 'sine';

/** Internal settings use litres and litres per second; the UI converts from mL and L/min. */
export type MandatoryVentilationMode =
  | { mode: 'VCV' }
  | { mode: 'PCV'; pressureAbovePeepCmH2O: number; inspiratoryTimeSeconds: number; pressureRiseTimeSeconds: number };

export type PatientTrigger =
  | { kind: 'flow'; thresholdLps: number }
  | { kind: 'pressure'; dropCmH2O: number };

export interface PressureSupportSettings {
  mode: 'PSV';
  pressureSupportCmH2O: number;
  pressureRiseTimeSeconds: number;
  trigger: PatientTrigger;
  expiratoryTriggerPercent: number;
  maximumInspiratorySeconds: number;
  apneaDelaySeconds: number;
  backup: MandatoryVentilationMode;
}

export type VentilationModeSettings = MandatoryVentilationMode | PressureSupportSettings;

export interface SpontaneousBreathingSettings {
  respiratoryRateBpm: number;
  inspiratoryEffortCmH2O: number;
  effortDurationSeconds: number;
  cardiacAmplitudeCmH2O: number;
  heartRateBpm: number;
}

export type PressureSupportCycle = 'ets' | 'time-limit' | 'pressure-cutoff';

export type BreathingEvent = { timeSeconds: number } & (
  | { kind: 'heartbeat' | 'effort' | 'backup' }
  | { kind: 'patient-trigger' | 'auto-trigger'; triggerKind: PatientTrigger['kind'] }
  | { kind: 'cycle'; cycle: PressureSupportCycle }
);

export type MissedTriggerReason = 'below-threshold' | 'too-brief' | 'rearming';

export type DyssynchronyEvent = { timeSeconds: number; effortId: number } & (
  | { kind: 'flow-starvation'; peakShortfallLps: number }
  | { kind: 'double-trigger'; firstBreath: number; secondBreath: number; expiratoryGapSeconds: number;
    retainedVolumeL: number; maximumExcursionL: number }
  | { kind: 'ineffective-trigger'; reason: MissedTriggerReason }
);

export interface DyssynchronyState {
  efforts: readonly { id: number; startSeconds: number; endSeconds: number | null }[];
  breaths: readonly { number: number; timeSeconds: number; effortId: number | null; origin: 'trigger' | 'timed' | 'backup' }[];
  events: readonly DyssynchronyEvent[];
  flowDemandLps: readonly { timeSeconds: number; value: number | null }[];
}

export interface DyssynchronyAssessmentRules {
  requiredEfforts: number;
  deliveredTidalVolumeL: readonly [number, number];
  minimumInspiredMinuteVentilationLpm: number;
}

export interface DyssynchronyAssessmentResult {
  window?: { start: number; end: number };
  observedEfforts: number;
  requiredEfforts: number;
  passed: boolean;
  unassistedEfforts: number;
  extraAssists: number;
  autoTriggers: number;
  timedBreaths: number;
  flowStarvedEfforts: number;
  stackedEfforts: number;
  volumeViolations: number;
  pressureCutoffs: number;
  inspiredMinuteVentilationLpm: number | null;
}

export interface SpontaneousBreathingState {
  settings: SpontaneousBreathingSettings;
  heartRateFromCirculation: boolean;
  musclePressureCmH2O: number;
  cardiacPressureCmH2O: number;
  awaitingTrigger: boolean;
  hasBreath: boolean;
  backupActive: boolean;
  apneaRemainingSeconds: number | null;
  lastCycle: PressureSupportCycle | null;
  events: readonly BreathingEvent[];
  dyssynchrony?: DyssynchronyState;
}

export interface ActiveVentilatorEquipment {
  sourceResponseSeconds: number;
  valveResponseSeconds: number;
  makeupResponseSeconds: number;
  maximumSourceFlowLps: number;
  maximumMakeupFlowLps: number;
  pressureGainLpsPerCmH2O: number;
  makeupGainLpsPerCmH2O: number;
  /** Analytical limiting fixture for pressure regulation without circuit storage. */
  idealPressureRegulation?: boolean;
  alarmRules?: Partial<Record<EquipmentAlarmKind, EquipmentAlarmRule>>;
  alarms: { minimumInspiredVtL: number; minimumExpiredVtL: number; minimumMinuteVentilationLpm: number;
    pressureToleranceCmH2O: number; delaySeconds: number; targetDelaySeconds?: number; highPressureDelaySeconds?: number };
}

export interface EndotrachealTube {
  linearCmH2OPerLps: number;
  quadraticCmH2OPerLpsSquared: number;
}

export type EquipmentAlarmKind = 'high-pressure' | 'pressure-limit' | 'low-inspired-volume' |
  'low-expired-volume' | 'high-expired-volume' | 'low-minute-ventilation' | 'low-target-pressure' | 'low-peep' |
  'high-peep' | 'low-airway-pressure' | 'excessive-leak' | 'possible-disconnection' | 'possible-ett-obstruction' |
  'high-etco2' | 'low-etco2' | 'invalid-etco2' | 'high-map' | 'low-map' | 'high-spo2' | 'low-spo2';

export type EquipmentAlarmPriority = 'advisory' | 'warning' | 'urgent';
export interface EquipmentAlarmRule {
  activationThreshold?: number;
  clearingThreshold?: number;
  delaySeconds?: number;
  priority?: EquipmentAlarmPriority;
}

export interface ActiveEquipmentAlarm {
  kind: EquipmentAlarmKind;
  priority: EquipmentAlarmPriority;
  acknowledged: boolean;
  activeSeconds: number;
}

export interface ClearedEquipmentAlarm {
  readonly kind: EquipmentAlarmKind;
  readonly priority: EquipmentAlarmPriority;
  readonly timeSeconds: number;
}

export interface EquipmentAlarmEvent {
  kind: EquipmentAlarmKind;
  breathNumber: number;
  timeSeconds: number;
  actual: number;
  limit: number;
}

export interface VentilatorSettings {
  tidalVolumeL: number;
  respiratoryRateBpm: number;
  peepCmH2O: number;
  fio2Percent: number;
  /** Set peak inspiratory flow, including for variable flow patterns. */
  inspiratoryFlowLps: number;
  flowPattern?: FlowPattern;
  /** Linear rise to peak on square and ramp profiles. The sine profile has its own rise. */
  inspiratoryRiseTimeSeconds?: number;
  inspiratoryPauseSeconds: number;
  ventilation?: VentilationModeSettings;
  assistControlTrigger?: PatientTrigger;
  highPressureAlarmCmH2O?: number;
  inspiratoryPressureCutoffCmH2O?: number;
  highEtCo2AlarmMmHg?: number;
  lowEtCo2AlarmMmHg?: number;
  highMapAlarmMmHg?: number;
  lowMapAlarmMmHg?: number;
  highSpO2AlarmPercent?: number;
  lowSpO2AlarmPercent?: number;
  highExpiredVtAlarmL?: number;
  lowExpiredVtAlarmL?: number;
}

/** Fixed scenario properties for the passive patient model. */
export interface PatientMechanics {
  complianceLPerCmH2O: number;
  /** Inspiratory resistance, also used for expiration unless an override is supplied. */
  airwayResistanceCmH2OPerLps: number;
  expiratoryResistanceCmH2OPerLps?: number;
  notes: string;
}

export interface ThoracicMechanics {
  enabled: boolean;
  chestWallComplianceLPerCmH2O: number;
  referencePleuralPressureCmH2O: number;
  referenceTotalDistendingVolumeL: number;
  regionalPleuralOffsetsCmH2O?: Readonly<Record<string, number>>;
}

export interface RegionalRecruitment {
  enabled: boolean;
  initialFraction: number;
  minimumFraction: number;
  openingPressureCmH2O: number;
  closingPressureCmH2O: number;
  openingTimeSeconds: number;
  closingTimeSeconds: number;
  openReferenceGasVolumeL: number;
  closedReferenceGasVolumeL: number;
}

export interface RegionalAirwayClosure {
  enabled: boolean;
  initiallyClosed?: boolean;
  fixedClosed?: boolean;
  openingPressureCmH2O: number;
  closingPressureCmH2O: number;
  openingExposureSeconds: number;
  closingExposureSeconds: number;
}

export interface LungCompartment {
  id: string;
  name: string;
  /** Reference compliance C0 at and below the stiffening threshold. */
  complianceLPerCmH2O: number;
  nonlinearCompliance?: NonlinearCompliance;
  viscoelasticity?: { enabled: boolean; stiffnessCmH2OPerL: number; relaxationTimeSeconds: number };
  inspiratoryResistanceCmH2OPerLps: number;
  expiratoryResistanceCmH2OPerLps: number;
  nonlinearExpiration?: NonlinearExpiration;
  baselineGasVolumeL: number;
  perfusionWeight: number;
  referenceLungRecoilCmH2O?: number;
  recruitment?: RegionalRecruitment;
  airwayClosure?: RegionalAirwayClosure;
}

export interface NonlinearCompliance {
  enabled: boolean;
  stiffeningThresholdL: number;
  stiffeningScaleL: number;
}

export interface NonlinearExpiration {
  quadraticResistanceCmH2OPerLpsSquared: number;
  referenceGasVolumeL: number;
  resistanceVolumeExponent: number;
  flowLimitationEnabled: boolean;
  referenceMaxFlowLps: number;
  flowLimitVolumeExponent: number;
}

export interface RegionalExpirationState {
  effectiveResistanceCmH2OPerLps: number;
  referenceResistanceCmH2OPerLps: number;
  maximumFlowLps: number | null;
  unrestrictedFlowLps: number | null;
  actualFlowLps: number | null;
  flowLimited: boolean;
}

export interface RegionalMechanicsState {
  id: string;
  name: string;
  volumeL: number;
  flowLps: number;
  alveolarPressureCmH2O: number;
  elasticPressureCmH2O: number;
  viscoelasticPressureCmH2O: number;
  endExpiratoryAlveolarPressureCmH2O: number;
  endExpiratoryElasticPressureCmH2O: number;
  alveolarCo2MmHg: number | null;
  expiratoryTimeConstantSeconds: number;
  expiration: RegionalExpirationState;
  endInspiratoryVolumeL: number | null;
  endExpiratoryVolumeL: number;
  endExpiratoryExcessVolumeL: number;
  inspiredVolumeL: number | null;
  expiredVolumeL: number | null;
  autoPeepCmH2O: number;
  aeration?: {
    sharedPleuralCmH2O: number;
    pleuralCmH2O: number;
    transpulmonaryCmH2O: number;
    fraction: number;
    airwayClosed: boolean;
    recruitedCapacityLPerCmH2O: number;
    chestWallComplianceLPerCmH2O?: number;
    trappedVolumeL: number;
    isolatedGasVolumeL: number;
    lastCycle?: { recruited: number; derecruited: number };
  };
  elastic: {
    referenceComplianceLPerCmH2O: number;
    instantaneousComplianceLPerCmH2O: number;
    endExpiratoryComplianceLPerCmH2O: number;
    endInspiratoryComplianceLPerCmH2O: number | null;
    tidalComplianceLPerCmH2O: number | null;
    stiffnessRatio: number;
    complianceFraction: number;
    tidalStartVolumeL: number;
  };
  traces: Pick<WaveformSeries, 'pressureCmH2O' | 'flowLps' | 'lungVolumeL'> & {
    unrestrictedExpirationLps: { timeSeconds: number; value: number | null }[];
    elasticPressureCmH2O?: WaveformPoint[];
    viscoelasticPressureCmH2O?: WaveformPoint[];
    recruitmentFraction?: WaveformPoint[];
  };
}

export type PBWReferenceEquation = 'male' | 'female';

export interface PatientProfile {
  heightCm: number;
  pbwReferenceEquation: PBWReferenceEquation;
}

export interface AutoPeepSafetyRules {
  acceptableAutoPeepCmH2O: number;
  excessiveAutoPeepCmH2O: number;
  terminalPplatCmH2O: number;
  minimumMeaningfulImprovementCmH2O: number;
  measurementToleranceCmH2O: number;
  maximumUnsafeExposureSeconds: number;
  /** Initial simulated time before sustained AutoPEEP exposure starts accumulating. */
  initialAssessmentSeconds?: number;
  /** Include regional changes from baseline in scenario failure, recovery and completion. */
  enforceRegionalDistension?: boolean;
  /** Use intrinsic PEEP relative to the current set PEEP for failure and recovery. */
  useCurrentPeepForFailure?: boolean;
  maximumRecoveryEvaluationSeconds: number;
  successAutoPeepThresholdCmH2O: number;
  successDurationSeconds: number;
}

export type HyperinflationStatus = 'stable' | 'worsening' | 'persistently-elevated' | 'recovering' | 'critical';

export interface AutoPeepSafetyState {
  autoPeepCmH2O: number;
  hyperinflationStatus: HyperinflationStatus;
  criticalErrorElapsedSeconds: number;
  criticalErrorActive: boolean;
  recoveryEvaluationActive: boolean;
  recoveryEvaluationElapsedSeconds: number;
  recoveryCycleElapsedSeconds: number;
  recoveryStartAutoPeepCmH2O: number | null;
  recoveryLastAutoPeepCmH2O: number | null;
  recoveryHasConfirmedImprovement: boolean;
  successConditionElapsedSeconds: number;
  successConditionActive: boolean;
  regionalTrappingActive?: boolean;
  regionalWorseningCmH2O?: number;
  regionalOverdistensionActive?: boolean;
  regionalOverdistensionCmH2O?: number;
  communicatingPressureAvailable?: boolean;
  lastEndExpiratoryAutoPeepCmH2O: number;
  lastEndExpiratorySafetyAutoPeepCmH2O: number;
}

export type SimulationErrorType = 'critical' | 'terminal';

export type Co2FailureReason = 'sustained-hypercapnia' | 'critical-hypercapnia' | 'no-effective-ventilation';

export interface GasExchangeConfiguration {
  deadSpaceL: number;
  airwayTransport?: {
    /** Fraction of total conducting dead space allocated to regional airways. */
    regionalDeadSpaceFraction: number;
    /** Fraction of each airway represented by a mixed volume. */
    mixingFraction: number;
  };
  co2ProductionMlPerMin: number;
  initialAlveolarCo2MmHg: number;
  co2DistributionVolumeL: number;
  safety: {
    warningMmHg: number;
    sustainedMmHg: number;
    sustainedDurationSeconds: number;
    criticalMmHg: number;
    criticalDurationSeconds: number;
    noVentilationWarningSeconds: number;
    noVentilationFailureSeconds: number;
    minimumEffectiveVentilationLpm?: number;
    minimumSensorAlveolarSampleL?: number;
    maximumRecoveryEvaluationSeconds: number;
    minimumRecoveryDropMmHg: number;
  };
  completion: {
    minimumTidalVolumeL: number;
    maximumTidalVolumeL: number;
    minimumAlveolarVentilationLpm: number;
    maximumCo2MmHg: number;
    observationSeconds: number;
  };
}

export interface GasExchangeState {
  alveolarCo2MmHg: number;
  systemicCo2MmHg?: number;
  lastBreathAlveolarVentilationLpm: number | null;
  lastBreathTransport?: {
    distalAlveolarGasL: number;
    sensorAlveolarGasL: number;
    emittedCo2MmHgL: number;
    reinspiredCo2MmHgL: number;
    netPulmonaryAdvectiveClearanceMmHgL: number;
  };
  trend: WaveformPoint[];
  warningActive: boolean;
  noVentilationAlarm: boolean;
  secondsWithoutEffectiveVentilation: number;
  sustainedExposureSeconds: number;
  criticalExposureSeconds: number;
  recoveryActive: boolean;
}

export type SimulationError =
  | {
      type: 'critical';
      timeSeconds: number;
      autoPeepCmH2O: number;
      durationSeconds: number;
      thresholdCmH2O: number;
      regionalTrapping?: boolean;
      regionalOverdistension?: boolean;
    }
  | {
      type: 'terminal';
      timeSeconds: number;
      plateauPressureCmH2O: number;
      thresholdCmH2O: number;
    }
  | {
      type: 'inflation';
      timeSeconds: number;
      region?: string;
      metric: 'anatomical-gas-volume' | 'transpulmonary-pressure';
      value: number;
      limit: number;
    }
  | {
      type: 'ards';
      cause: ArdsFailureCause;
      timeSeconds: number;
      durationSeconds: number;
      value: number;
      limit: number;
    }
  | {
      type: 'co2';
      reason: Co2FailureReason;
      timeSeconds: number;
      alveolarCo2MmHg: number;
      durationSeconds: number;
      thresholdMmHg: number | null;
    }
  | {
      type: 'failure-to-escalate';
      timeSeconds: number;
      preload: PreloadDebrief;
    }
  | {
      type: 'circulatory-collapse';
      timeSeconds: number;
      durationSeconds: number;
      preload: PreloadDebrief;
    };

export interface SimulationSuccess {
  ards?: { pbwKg: number; baseline: ArdsCaseMeasurements; final: ArdsCaseMeasurements; drivingPressure: ArdsDrivingPressureFeedback };
  preload?: PreloadDebrief;
  incompletePressureAssessmentCmH2O?: number;
  timeSeconds: number;
  initialAutoPeepCmH2O: number;
  autoPeepCmH2O: number;
  targetAutoPeepCmH2O: number;
  durationSeconds: number;
  initialSettings: VentilatorSettings;
  settingsAtSuccess: VentilatorSettings;
  unassessedPeakPressureAbovePeepCmH2O?: number;
  gasExchange?: {
    initialAlveolarCo2MmHg: number;
    alveolarCo2MmHg: number;
    alveolarVentilationLpm: number;
    systemic?: boolean;
  };
  regionalChanges?: { id: string; name: string; initialAutoPeepCmH2O: number; finalAutoPeepCmH2O: number }[];
}

export interface WaveformPoint {
  timeSeconds: number;
  value: number;
}

export interface CardiovascularConfiguration {
  heartRateBpm: number;
  restingCardiacOutputLpm: number;
  pulmonaryResistanceMmHgPerLpm: number;
  initialVenousVolumeDeficitL?: number;
}

export interface BloodGasConfiguration {
  hemoglobinGdl: number;
  oxygenDemandMlPerMinute: number;
  shuntByRegion: Readonly<Record<string, { fixedFraction: number; recruitmentSensitiveFraction: number }>>;
}

export interface ArterialBloodGas {
  paO2MmHg: number;
  paCo2MmHg: number;
  pH: number;
  bicarbonateMmolPerL: number;
  saO2Percent: number;
}

export interface OxygenationState {
  arterial: ArterialBloodGas | null;
  spO2Percent: number | null;
  oxygenDeliveryMlPerMinute: number;
  trend: readonly { timeSeconds: number; value: number | null }[];
  regions: readonly { id: string; ventilationLpm: number; perfusionLpm: number; shuntLpm: number }[];
}

export interface CardiovascularState {
  cardiacOutputLpm: number;
  meanArterialPressureMmHg: number;
  systolicPressureMmHg: number;
  diastolicPressureMmHg: number;
  venousReturnLpm: number;
  pulmonaryBloodFlowLpm: number;
  pulmonaryResistanceMmHgPerLpm: number;
  totalBloodVolumeL: number;
  regions: readonly { id: string; bloodFlowLpm: number; ventilationFlowLps: number; recruitedFraction: number }[];
  arterialPressure: readonly Readonly<WaveformPoint>[];
  pleth: readonly Readonly<WaveformPoint>[];
  trend: readonly { readonly timeSeconds: number; readonly cardiacOutputLpm: number; readonly meanArterialPressureMmHg: number }[];
}

export interface PressureBreakdownSample {
  readonly timeSeconds: number;
  readonly proximalPressureCmH2O: number;
  readonly setPeepCmH2O: number;
  readonly trachealPressureCmH2O: number | null;
  readonly ettState: 'patent' | 'occluded' | 'disconnected';
  readonly regions: readonly {
    readonly alveolarPressureCmH2O: number;
    readonly elasticRecoilCmH2O: number;
    readonly tissueStressCmH2O: number;
    readonly pleuralPressureCmH2O?: number;
    readonly isolated: boolean;
  }[];
}

export interface VentilatorLoopPosition {
  volumeL: number;
  flowLps: number;
  pressureCmH2O: number;
}

export interface VentilatorLoopSample extends VentilatorLoopPosition {
  sensorVolumeL?: number;
  lungFlowLps?: number;
  timeSeconds: number;
  sequence: number;
  phase: Exclude<RespiratoryPhase, 'ready'>;
  regions: readonly (VentilatorLoopPosition & { transpulmonaryPressureCmH2O?: number })[];
}

export interface VentilatorLoopBreath {
  breathNumber: number;
  startVolumeL: number;
  equilibriumVolumeL: number;
  tidalVolumeL: number;
  peakFlowLps: number;
  pressureScaleHintCmH2O: number;
  /** Actual last expiratory state at the same timestamp as this breath's first sample. */
  entry?: VentilatorLoopSample;
  samples: readonly VentilatorLoopSample[];
}

export interface VentilatorLoopHistory {
  current: VentilatorLoopBreath | null;
  previous: VentilatorLoopBreath | null;
  reference: VentilatorLoopBreath | null;
}

export interface WaveformSeries {
  pressureCmH2O: WaveformPoint[];
  flowLps: WaveformPoint[];
  lungVolumeL: WaveformPoint[];
  capnographyMmHg: { timeSeconds: number; value: number | null }[];
}

export interface MeasurementRecord {
  value: number;
  breathNumber: number;
  timestampSeconds: number;
  incompleteEquilibration?: boolean;
}

/** Values generated from model mechanics or completed measurement holds; never scripted observations. */
export interface SimulationMeasurements {
  expiratoryTimeConstantSeconds: MeasurementRecord | null;
  inspiratoryExpiratoryRatio: MeasurementRecord | null;
  autoPeepCmH2O: MeasurementRecord | null;
  deliveredMinusExpiredTidalVolumeL: MeasurementRecord | null;
  endExpiratoryVolumeChangeL?: MeasurementRecord | null;
  deliveredTidalVolumeL: MeasurementRecord | null;
  peakInspiratoryPressureCmH2O: MeasurementRecord | null;
  plateauPressureCmH2O: MeasurementRecord | null;
  peakInspiratoryFlowLps: MeasurementRecord | null;
  totalPeepCmH2O: MeasurementRecord | null;
  exhaledTidalVolumeL: MeasurementRecord | null;
  airwayResistanceCmH2OPerLps: MeasurementRecord | null;
  staticComplianceLPerCmH2O: MeasurementRecord | null;
  dynamicComplianceLPerCmH2O: MeasurementRecord | null;
  drivingPressureCmH2O: MeasurementRecord | null;
  endTidalCo2MmHg: MeasurementRecord | null;
}

export interface MeasurementHistoryEntry {
  metric: keyof SimulationMeasurements;
  record: MeasurementRecord;
}

export interface ScriptedObservation {
  id: string;
  label: string;
  text: string;
}

export interface ArdsAssessmentRules {
  prehistoryBreaths: number;
  tidalVolumeMlPerKg: readonly [number, number];
  plateauLimitCmH2O: number;
  drivingPressureWarningCmH2O: number;
  minimumSpO2Percent: number;
  minimumMapMmHg: number;
  minimumPH: number;
  stabilitySeconds: number;
  assessmentSeconds: number;
  unsafeSeconds: number;
  failureSaO2Percent: number;
  failureMapMmHg: number;
  failurePH: number;
}

export type ArdsFailureCause = 'hypoxaemia' | 'hypotension' | 'acidaemia' | 'plateau-pressure';
export type ArdsObjective = 'volume' | 'plateau' | 'hold' | 'oxygenation' | 'perfusion' | 'ph' | 'abg' | 'cutoff' | 'pending';
export interface ArdsDrivingPressureFeedback {
  latestCmH2O: number | null;
  peakCmH2O: number | null;
  warningThresholdCmH2O: number;
}
export interface ArdsAssessmentState {
  drivingPressureCmH2O: number | null;
  objectives: readonly ArdsObjective[];
  stabilitySeconds: number;
  unsafeSeconds: Readonly<Record<ArdsFailureCause, number>>;
}
export interface ArdsCaseMeasurements {
  deliveredVolumeL: number | null;
  plateauCmH2O: number | null;
  arterial: ArterialBloodGas | null;
  spO2Percent: number | null;
  meanArterialPressureMmHg: number;
  cardiacOutputLpm: number;
  oxygenDeliveryMlPerMinute: number;
}

export interface PreloadAssessmentRules {
  challengePeepCmH2O: number;
  assessmentSeconds: number;
  minimumMapMmHg: number;
  minimumOutputFraction: number;
  minimumSpO2Percent: number;
  minimumPH: number;
  minimumDeliveredVolumeL: number;
  minimumExpiredMinuteVentilationLpm: number;
  failureMapMmHg: number;
  failureOutputFraction: number;
  unsafeSeconds: number;
  stabilitySeconds: number;
}

export type PreloadBedsideCheck = 'patient' | 'arterial-line';

export interface PreloadCaseSample {
  timeSeconds: number;
  peepCmH2O: number;
  pleuralCmH2O: number;
  venousReturnLpm: number;
  cardiacOutputLpm: number;
  mapMmHg: number;
  spO2Percent: number | null;
  arterialPH: number | null;
}

export interface PreloadAssessmentState {
  baseline: PreloadCaseSample;
  stabilitySeconds: number;
  unsafeSeconds: number;
  patientChecked: boolean;
  deteriorationAssessed: boolean;
  lineChecked: boolean;
  escalationAt: number | null;
  perfusionAdequate: boolean;
  gasExchangeAdequate: boolean;
}

export interface PreloadDebrief {
  baseline: PreloadCaseSample;
  lowestMap: PreloadCaseSample;
  final: PreloadCaseSample;
  escalationAt: number | null;
  deteriorationAt: number | null;
  patientChecked: boolean;
  lineChecked: boolean;
  checks?: readonly { kind: PreloadBedsideCheck; atSeconds: number; finding: string }[];
  timeline: readonly PreloadCaseSample[];
}

export interface SimulationScenario {
  id: string;
  title: string;
  subtitle: string;
  level: string;
  durationLabel: string;
  mode: VentilatorMode;
  initialSettings: VentilatorSettings;
  /** Initial volume above the passive equilibrium at initial set PEEP. Defaults to zero. */
  initialLungVolumeAbovePeepL?: number;
  patientMechanics: PatientMechanics;
  patientProfile: PatientProfile;
  autoPeepSafetyRules: AutoPeepSafetyRules;
  gasExchange?: GasExchangeConfiguration;
  compartments?: readonly LungCompartment[];
  thoracicMechanics?: ThoracicMechanics;
  spontaneousBreathing?: SpontaneousBreathingSettings;
  dyssynchronyTraining?: boolean;
  dyssynchronyAssessment?: DyssynchronyAssessmentRules;
  initialRegionalDistendingVolumesL?: readonly number[];
  regionalForecastHorizonSeconds?: number;
  cardiovascular?: CardiovascularConfiguration;
  bloodGas?: BloodGasConfiguration;
  ardsAssessment?: ArdsAssessmentRules;
  preloadAssessment?: PreloadAssessmentRules;
  regionalInitialState?: RegionalPrehistory;
  periodicMechanicsCheckpoint?: PeriodicMechanicsCheckpoint;
  /** Optional absolute limits for a scenario with regional compartments. */
  inflationLimits?: {
    maximumTotalAnatomicalGasVolumeL?: number;
    regions?: Readonly<Record<string, { maximumAnatomicalGasVolumeL?: number; maximumTranspulmonaryPressureCmH2O?: number }>>;
  };
  /** Common patient-side to pressure-regulator resistance during open expiration. */
  expiratoryCircuitResistanceCmH2OPerLps?: number;
  circuitComplianceLPerCmH2O?: number;
  ventilatorEquipment?: ActiveVentilatorEquipment;
  equipmentFaults?: EquipmentFaultConfiguration;
  endotrachealTube?: EndotrachealTube;
  /** Optional maximum additional source flow above the nominal profile. */
  complianceCompensationMaxFlowLps?: number;
  regionalExchangeConductanceLpm?: number;
  learningObjectives: string[];
  scriptedObservations: ScriptedObservation[];
}

export type SimulationStatus = 'ready' | 'running' | 'paused' | 'failed' | 'completed';
export type ScenarioCompletionBlocker =
  | 'end-expiratory-autopeep'
  | 'absolute-distension'
  | 'regional-trapping'
  | 'regional-overdistension'
  | 'forecast-pending'
  | 'mechanics-forecast-unavailable'
  | 'projected-autopeep'
  | 'projected-regional-trapping'
  | 'projected-regional-overdistension'
  | 'projected-plateau'
  | 'invalid-expiration'
  | 'tidal-volume'
  | 'alveolar-ventilation'
  | 'current-co2'
  | 'co2-forecast-unavailable'
  | 'projected-co2';

export type HoldMode = 'inspiratory' | 'expiratory';
export type RespiratoryPhase =
  | 'ready'
  | 'inspiration'
  | 'inspiratory-pause'
  | 'inspiratory-hold'
  | 'expiration'
  | 'expiratory-hold';

export interface ManeuverEvent {
  mode: HoldMode;
  breathNumber: number;
  startedAtSeconds: number;
  endedAtSeconds: number;
  durationSeconds: number;
  extendedBreath: true;
  interruptedByEffort?: true;
}

export interface SimulationState {
  ardsAssessment?: ArdsAssessmentState;
  preloadAssessment?: PreloadAssessmentState;
  spontaneousBreathing?: SpontaneousBreathingState;
  scenarioId: string;
  status: SimulationStatus;
  phase: RespiratoryPhase;
  settings: VentilatorSettings;
  activeSettings: VentilatorSettings;
  pendingSettings: VentilatorSettings | null;
  holdRequest: HoldMode | null;
  holdActive: HoldMode | null;
  simulationTimeSeconds: number;
  breathNumber: number;
  phaseElapsedSeconds: number;
  /** Persistent volume above the passive equilibrium at active set PEEP. */
  lungVolumeL: number;
  breathExtendedSeconds: number;
  waveforms: WaveformSeries;
  measurements: SimulationMeasurements;
  autoPeepSafety: AutoPeepSafetyState;
  gasExchange: GasExchangeState | null;
  regions?: RegionalMechanicsState[];
  totalTrappedVolumeL?: number;
  cardiovascular?: CardiovascularState;
  oxygenation?: OxygenationState;
  inflationPeaks?: {
    totalAnatomicalGasVolumeL: number;
    regions: { id: string; anatomicalGasVolumeL: number; transpulmonaryPressureCmH2O: number }[];
  };
  lastBreathInflationPeaks?: SimulationState['inflationPeaks'];
  regionalGasInventory?: { systemic: number; regional: number[]; deadSpace: number; circuit: number; eliminated: number; produced: number;
    emittedByPath?: { valve: number; circuitLeak: number; cuff: number; ventilatorOutlet: number; patientOutlet: number } };
  circuit?: {
    pressureCmH2O: number;
    storedVolumeL: number;
    sourceFlowLps: number;
    patientFlowLps: number;
    valveFlowLps: number;
    patientOnlyEquilibriumCmH2O: number | null;
    closedSystemEquilibriumCmH2O: number | null;
    communicatingQuasiStaticComplianceLPerCmH2O?: number;
    patientEquilibriumStatus?: 'valid' | 'domain-constrained' | 'unavailable';
    circuitEquilibriumStatus?: 'valid' | 'domain-constrained' | 'unavailable' | 'circuit-only';
    commandedTidalVolumeL: number | null;
    sourceTidalVolumeL: number | null;
    patientTidalVolumeL: number | null;
    grossPatientInspiredVolumeL?: number | null;
    storageChangeL?: number | null;
    postInspiratorySourceL?: number;
    trachealPressureCmH2O?: number | null;
    targetPressureCmH2O?: number | null;
    makeupFlowLps?: number;
    valveOpening?: number;
    patientConnected?: boolean;
    lungFlowLps?: number;
    ettFlowLps?: number;
    circuitLeakFlowLps?: number;
    cuffLeakFlowLps?: number;
    outletFlowLps?: number;
    ettInspiredVolumeL?: number | null;
    ettExpiredVolumeL?: number | null;
    lungExpiredVolumeL?: number | null;
  };
  circuitTraces?: {
    sourceFlowLps: WaveformPoint[]; valveFlowLps: WaveformPoint[]; storedVolumeL: WaveformPoint[];
    makeupFlowLps?: WaveformPoint[]; valveOpening?: WaveformPoint[]; trachealPressureCmH2O?: { timeSeconds: number; value: number | null }[];
    targetPressureCmH2O?: { timeSeconds: number; value: number | null }[];
  };
  pressureBreakdown?: readonly PressureBreakdownSample[];
  ventilatorLoops?: VentilatorLoopHistory;
  regionalPredictionLimits?: { mechanicsSeconds?: number; co2Seconds?: number; reason?: string };
  equipmentAlarms?: EquipmentAlarmEvent[];
  activeEquipmentAlarms?: EquipmentAlarmKind[];
  equipmentAlarmDetails?: ActiveEquipmentAlarm[];
  clearedEquipmentAlarms?: ClearedEquipmentAlarm[];
  lastHighPressureAlarmAtSeconds?: number | null;
  pressureLimitedBreath?: { breathNumber: number; timeSeconds: number; patientVolumeL: number } | null;
  minuteVentilationLpm?: number | null;
  error: SimulationError | null;
  success: SimulationSuccess | null;
  /** Null until the first breath under the active settings has been assessed. */
  completionBlockers: ScenarioCompletionBlocker[] | null;
  dyssynchronyAssessment?: DyssynchronyAssessmentResult;
  sandboxMode: boolean;
  measurementHistory: MeasurementHistoryEntry[];
  maneuverEvents: ManeuverEvent[];
}

