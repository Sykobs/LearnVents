import type { MandatoryVentilationMode, PatientTrigger, PressureSupportSettings, VentilatorSettings } from '../domain';

export const triggerConfirmationSeconds = 0.02;
export const triggerRearmDelaySeconds = 0.15;
const minimumInspirationSeconds = 0.15;
const epsilon = 1e-9;

export function defaultPressureSupport(settings: VentilatorSettings): PressureSupportSettings {
  return {
    mode: 'PSV', pressureSupportCmH2O: Math.min(10,
      Math.max(0.1, (settings.inspiratoryPressureCutoffCmH2O ?? 45) - settings.peepCmH2O - 0.5)),
    pressureRiseTimeSeconds: 0.15, trigger: { kind: 'flow', thresholdLps: 2 / 60 },
    expiratoryTriggerPercent: 25, maximumInspiratorySeconds: 2, apneaDelaySeconds: 20, backup: { mode: 'VCV' },
  };
}

export function backupSettings(settings: VentilatorSettings, mode: PressureSupportSettings):
  VentilatorSettings & { ventilation: MandatoryVentilationMode } {
  return { ...settings, ventilation: mode.backup };
}

export function supportedBreathSettings(settings: VentilatorSettings, mode: PressureSupportSettings):
  VentilatorSettings & { ventilation: MandatoryVentilationMode } {
  return { ...settings, ventilation: {
    mode: 'PCV', pressureAbovePeepCmH2O: mode.pressureSupportCmH2O,
    pressureRiseTimeSeconds: mode.pressureRiseTimeSeconds, inspiratoryTimeSeconds: mode.maximumInspiratorySeconds,
  } };
}

export function validatePressureSupport(settings: VentilatorSettings, mode: PressureSupportSettings): string | null {
  const { pressureSupportCmH2O: pressure, pressureRiseTimeSeconds: rise, maximumInspiratorySeconds: maximum,
    expiratoryTriggerPercent: ets, apneaDelaySeconds: apnea, trigger, backup } = mode;
  if (![pressure, rise, maximum, ets, apnea].every(Number.isFinite) || pressure <= 0 || pressure > 50 ||
      maximum < minimumInspirationSeconds || maximum > 5 || rise < 0 || rise > maximum ||
      ets < 5 || ets > 90 || apnea < 2 || apnea > 60) {
    return 'Set a valid pressure support, rise time, ETS, maximum inspiratory time and apnoea delay.';
  }
  if (settings.inspiratoryPressureCutoffCmH2O !== undefined &&
      settings.peepCmH2O + pressure >= settings.inspiratoryPressureCutoffCmH2O) {
    return 'The pressure support target must be below the inspiratory cutoff.';
  }
  const threshold = trigger.kind === 'flow' ? trigger.thresholdLps * 60 : trigger.kind === 'pressure' ? trigger.dropCmH2O : NaN;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > (trigger.kind === 'flow' ? 30 : 10)) {
    return 'Set a positive trigger sensitivity within the supported range.';
  }
  if (backup.mode !== 'VCV' && backup.mode !== 'PCV') return 'Select a mandatory backup mode.';
  return null;
}

/** Net flow at the patient connector has already excluded circuit bias flow. */
export function triggerSignal(trigger: PatientTrigger, flowLps: number, pressure: number, peep: number): boolean {
  return trigger.kind === 'flow' ? flowLps >= trigger.thresholdLps : peep - pressure >= trigger.dropCmH2O;
}

export function shouldFlowCycle(mode: PressureSupportSettings, elapsed: number, peak: number, previous: number, flow: number): boolean {
  return elapsed + epsilon >= Math.max(minimumInspirationSeconds, mode.pressureRiseTimeSeconds) &&
    peak > 0 && flow < previous && flow <= peak * mode.expiratoryTriggerPercent / 100;
}

export class PressureSupportController {
  backupActive = false;
  lastTriggerSeconds: number;
  private eligibleAt = 0;
  private armed = false;
  private aboveSince: number | null = null;

  constructor(enteredAt: number) {
    this.lastTriggerSeconds = enteredAt;
    this.beginExpiration(enteredAt);
  }

  beginExpiration(time: number): void {
    this.eligibleAt = time + triggerRearmDelaySeconds;
    this.resetDetector();
  }

  resetDetector(): void {
    this.armed = false;
    this.aboveSince = null;
  }

  postponeApnea(seconds: number): void { this.lastTriggerSeconds += seconds; }

  detect(trigger: PatientTrigger, time: number, flow: number, pressure: number, peep: number, available: boolean): boolean {
    if (!available) {
      this.resetDetector();
      return false;
    }
    if (!triggerSignal(trigger, flow, pressure, peep)) {
      this.armed = true;
      this.aboveSince = null;
      return false;
    }
    if (time + epsilon < this.eligibleAt || !this.armed) return false;
    this.aboveSince ??= time;
    return time - this.aboveSince + epsilon >= triggerConfirmationSeconds;
  }

  accept(time: number): void {
    this.backupActive = false;
    this.lastTriggerSeconds = time;
    this.resetDetector();
  }
}
