import type { ActiveEquipmentAlarm, ActiveVentilatorEquipment, ClearedEquipmentAlarm, EndotrachealTube, EquipmentAlarmEvent, EquipmentAlarmKind, EquipmentAlarmPriority, VentilatorSettings } from '../domain';
import type { RegionalPhase } from './parallelMechanics';
import { normalizedInspiredVolume } from './inspiratoryFlow';
import type { BreathTiming } from './volumeControl';

export interface ActuatorState { source: number; valve: number; makeup: number }
export const closedActuators: ActuatorState = { source: 0, valve: 0, makeup: 0 };
export const defaultEtCo2AlarmMmHg = 60;

const defaultAlarmPriorities: Partial<Record<EquipmentAlarmKind, EquipmentAlarmPriority>> = {
  'pressure-limit': 'urgent',
  'possible-disconnection': 'urgent',
  'possible-ett-obstruction': 'urgent',
  'invalid-etco2': 'advisory',
};

export const defaultVentilatorEquipment: ActiveVentilatorEquipment = {
  sourceResponseSeconds: 0.01, valveResponseSeconds: 0.02, makeupResponseSeconds: 0.01,
  maximumSourceFlowLps: 3, maximumMakeupFlowLps: 0.5,
  pressureGainLpsPerCmH2O: 0.45, makeupGainLpsPerCmH2O: 0.20,
  alarms: { minimumInspiredVtL: 0.24, minimumExpiredVtL: 0.24, minimumMinuteVentilationLpm: 2,
    pressureToleranceCmH2O: 2, delaySeconds: 1, targetDelaySeconds: 0.25 },
};

export function validateEquipment(equipment: ActiveVentilatorEquipment): void {
  const { alarms, alarmRules, idealPressureRegulation: _ideal, ...parameters } = equipment;
  if ([...Object.values(parameters), ...Object.values(alarms)].some((n) => !Number.isFinite(n) || n < 0) ||
      equipment.maximumSourceFlowLps <= 0 || equipment.pressureGainLpsPerCmH2O <= 0) {
    throw new RangeError('Ventilator actuator settings, capacities and alarm limits must be finite and valid.');
  }
  for (const rule of Object.values(alarmRules ?? {})) {
    if ([rule.activationThreshold, rule.clearingThreshold, rule.delaySeconds]
      .some((value) => value !== undefined && !Number.isFinite(value)) || (rule.delaySeconds ?? 0) < 0) {
      throw new RangeError('Alarm rules require finite thresholds and nonnegative delays.');
    }
  }
}

export function targetPressure(settings: VentilatorSettings, elapsed: number): number | null {
  const mode = settings.ventilation;
  if (mode?.mode !== 'PCV') return null;
  const fraction = mode.pressureRiseTimeSeconds === 0 ? 1 : Math.min(1, Math.max(0, elapsed / mode.pressureRiseTimeSeconds));
  return settings.peepCmH2O + mode.pressureAbovePeepCmH2O * fraction;
}

export function nominalSourceVolume(settings: VentilatorSettings, timing: BreathTiming, elapsed: number): number {
  if (settings.ventilation?.mode === 'PCV') return 0;
  if (elapsed >= timing.inspiratoryTimeSeconds) return settings.tidalVolumeL;
  const ti = timing.inspiratoryTimeSeconds;
  return settings.inspiratoryFlowLps * ti * normalizedInspiredVolume(settings.flowPattern ?? 'square', elapsed / ti,
    timing.inspiratoryRiseTimeSeconds / ti);
}

export function scheduledExpiration(timing: BreathTiming, deliveredInspiration: number, actualPause: number): number {
  return timing.cycleTimeSeconds - deliveredInspiration - actualPause;
}

export function peepValveFlow(opening: number, paw: number, peep: number, resistance: number): number {
  return opening * Math.max(0, paw - peep) / resistance;
}

export function ettPressureDrop(flow: number, tube: EndotrachealTube): number {
  return flow * (tube.linearCmH2OPerLps + tube.quadraticCmH2OPerLpsSquared * Math.abs(flow));
}

export function actuatorResponse(actual: number, command: number, tau: number, seconds: number) {
  if (tau === 0) return { end: command, mean: command };
  const x = seconds / tau;
  const changed = -Math.expm1(-x);
  return { end: actual + (command - actual) * changed, mean: command + (actual - command) * changed / x };
}

/** A proportional pressure controller has no integral to wind up during source saturation. */
export function planActuation(equipment: ActiveVentilatorEquipment, state: ActuatorState, phase: RegionalPhase,
  settings: VentilatorSettings, elapsed: number, dt: number, paw: number, patientFlow: number, nominalL: number) {
  if (phase === 'inspiratory-hold' || phase === 'expiratory-hold') return { end: closedActuators, mean: closedActuators };
  const target = phase === 'inspiration' ? targetPressure(settings, elapsed + dt / 2) : null;
  const sourceRequest = phase === 'inspiration'
    ? target === null ? nominalL / dt : Math.max(0, patientFlow) + equipment.pressureGainLpsPerCmH2O * (target - paw)
    : 0;
  const source = actuatorResponse(state.source, Math.min(equipment.maximumSourceFlowLps, Math.max(0, sourceRequest)),
    equipment.sourceResponseSeconds, dt);
  const valve = actuatorResponse(state.valve, phase === 'expiration' ? 1 : 0, equipment.valveResponseSeconds, dt);
  const makeupRequest = phase === 'expiration'
    ? Math.min(equipment.maximumMakeupFlowLps, Math.max(0, equipment.makeupGainLpsPerCmH2O * (settings.peepCmH2O - paw))) : 0;
  const makeup = actuatorResponse(state.makeup, makeupRequest, equipment.makeupResponseSeconds, dt);
  return { end: { source: source.end, valve: valve.end, makeup: makeup.end },
    mean: { source: source.mean, valve: valve.mean, makeup: makeup.mean } };
}

/** Equipment findings have no authority over scenario failure. */
export class EquipmentAlarmMonitor {
  readonly events: EquipmentAlarmEvent[] = [];
  readonly active = new Set<EquipmentAlarmKind>();
  lastHighPressureAlarmAtSeconds: number | null = null;
  private readonly timers = new Map<EquipmentAlarmKind, number>();
  private readonly activeSince = new Map<EquipmentAlarmKind, number>();
  private readonly acknowledged = new Set<EquipmentAlarmKind>();
  private readonly lastCleared = new Map<EquipmentAlarmKind, ClearedEquipmentAlarm>();

  constructor(private readonly rules: NonNullable<ActiveVentilatorEquipment['alarmRules']> = {}) {}

  acknowledge(kind: EquipmentAlarmKind): void {
    if (this.active.has(kind)) this.acknowledged.add(kind);
  }

  details(time: number): ActiveEquipmentAlarm[] {
    return [...this.active].map((kind) => ({
      kind, priority: this.priorityFor(kind),
      acknowledged: this.acknowledged.has(kind), activeSeconds: Math.max(0, time - this.activeSince.get(kind)!),
    }));
  }

  clearedDetails(): ClearedEquipmentAlarm[] {
    return [...this.lastCleared.values()];
  }

  private priorityFor(kind: EquipmentAlarmKind): EquipmentAlarmPriority {
    return this.rules[kind]?.priority ?? defaultAlarmPriorities[kind] ?? 'warning';
  }

  measure(kind: EquipmentAlarmKind, direction: 'above' | 'below', actual: number, defaultLimit: number,
    duration: number, defaultDelay: number, time: number, breath: number): void {
    const rule = this.rules[kind];
    const activation = rule?.activationThreshold ?? defaultLimit;
    const clearing = rule?.clearingThreshold ?? activation;
    const threshold = this.active.has(kind) ? clearing : activation;
    const violation = direction === 'above' ? actual >= threshold : actual < threshold;
    this.observe(kind, violation, actual, activation, duration, rule?.delaySeconds ?? defaultDelay, time, breath);
  }

  private clear(kind: EquipmentAlarmKind, timeSeconds: number): void {
    this.timers.delete(kind);
    if (this.active.delete(kind)) {
      this.lastCleared.set(kind, { kind, priority: this.priorityFor(kind), timeSeconds });
    }
    this.activeSince.delete(kind);
    this.acknowledged.delete(kind);
  }

  resetHighPressureAlarm(timeSeconds: number): void {
    this.clear('high-pressure', timeSeconds);
    this.lastHighPressureAlarmAtSeconds = null;
  }

  observe(kind: EquipmentAlarmKind, violated: boolean, actual: number, limit: number,
    duration: number, delay: number, timeSeconds: number, breathNumber: number): void {
    if (!violated) {
      this.clear(kind, timeSeconds);
      return;
    }
    const accumulated = (this.timers.get(kind) ?? 0) + duration;
    this.timers.set(kind, accumulated);
    if (accumulated >= delay && !this.active.has(kind)) {
      this.active.add(kind);
      this.activeSince.set(kind, timeSeconds);
      this.events.push({ kind, actual, limit, timeSeconds, breathNumber });
      if (kind === 'high-pressure') this.lastHighPressureAlarmAtSeconds = timeSeconds;
    }
  }
}
