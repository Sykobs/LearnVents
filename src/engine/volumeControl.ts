import type { VentilatorSettings } from '../domain';
import { FLOW_PATTERNS, MEAN_TO_PEAK_RATIO } from './inspiratoryFlow';
import { backupSettings, validatePatientTrigger, validatePressureSupport } from './pressureSupport';

export interface BreathTiming {
  cycleTimeSeconds: number;
  inspiratoryTimeSeconds: number;
  inspiratoryRiseTimeSeconds: number;
  expiratoryTimeSeconds: number;
  meanInspiratoryFlowLps: number;
}

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsValidationError';
  }
}

export const pressureControlTimeBounds = { min: 0.15, max: 4 };

/** Returns a user-readable reason when a settings combination cannot form a breath. */
export function validateVentilatorSettings(settings: VentilatorSettings): string | null {
  const values = [
    settings.tidalVolumeL,
    settings.respiratoryRateBpm,
    settings.peepCmH2O,
    settings.fio2Percent,
    settings.inspiratoryFlowLps,
    settings.inspiratoryPauseSeconds,
    settings.inspiratoryRiseTimeSeconds ?? 0,
  ];
  if (!values.every(Number.isFinite)) return 'All ventilator settings must be finite numbers.';
  if (settings.tidalVolumeL <= 0) return 'Tidal volume must be greater than zero.';
  if (settings.respiratoryRateBpm <= 0) return 'Respiratory rate must be greater than zero.';
  if (settings.peepCmH2O < 0) return 'Set PEEP cannot be negative.';
  if (settings.fio2Percent < 21 || settings.fio2Percent > 100) return 'FiO₂ must be between 21% and 100%.';
  const alarm = settings.highPressureAlarmCmH2O;
  const cutoff = settings.inspiratoryPressureCutoffCmH2O;
  const etCo2Alarm = settings.highEtCo2AlarmMmHg;
  if (etCo2Alarm !== undefined && (!Number.isFinite(etCo2Alarm) || etCo2Alarm <= 0)) {
    return 'Set a positive EtCO₂ alarm limit.';
  }
  if ([alarm, cutoff].some((value) => value !== undefined && (!Number.isFinite(value) || value <= settings.peepCmH2O))) {
    return 'The pressure alarm and cutoff must be above set PEEP.';
  }
  if (settings.assistControlTrigger) {
    if (settings.ventilation?.mode === 'PSV') return 'Use the pressure support trigger in PSV.';
    const error = validatePatientTrigger(settings.assistControlTrigger);
    if (error) return error;
  }
  if (settings.ventilation?.mode === 'PSV') {
    const error = validatePressureSupport(settings, settings.ventilation);
    return error ?? validateVentilatorSettings(backupSettings(settings, settings.ventilation));
  }
  if (settings.ventilation?.mode === 'PCV') {
    const { pressureAbovePeepCmH2O: pressure, inspiratoryTimeSeconds: ti, pressureRiseTimeSeconds: rise } = settings.ventilation;
    const { min, max } = pressureControlTimeBounds;
    if (![pressure, ti, rise].every(Number.isFinite) || pressure <= 0 || ti < min || ti > max || rise < 0 || rise > ti) {
      return `Set a positive control pressure and an inspiratory time from ${min} to ${max} s, with rise time no longer than inspiration.`;
    }
    if (cutoff !== undefined && settings.peepCmH2O + pressure >= cutoff) return 'The inspiratory pressure target must be below the cutoff.';
    if (60 / settings.respiratoryRateBpm <= ti || !Number.isFinite(60 / settings.respiratoryRateBpm)) {
      return 'These settings leave no time for expiration. Shorten inspiration or reduce the rate.';
    }
    return null;
  }
  if (settings.inspiratoryFlowLps <= 0) return 'Inspiratory flow must be greater than zero.';
  if (settings.inspiratoryPauseSeconds < 0) return 'Inspiratory pause cannot be negative.';
  if ((settings.inspiratoryRiseTimeSeconds ?? 0) < 0) return 'Inspiratory rise time cannot be negative.';
  if (!FLOW_PATTERNS.includes(settings.flowPattern ?? 'square')) return 'Select a supported inspiratory flow pattern.';
  if (settings.flowPattern !== 'sine' &&
      (settings.inspiratoryRiseTimeSeconds ?? 0) / 2 >= settings.tidalVolumeL / settings.inspiratoryFlowLps) {
    return 'Reduce rise time or peak flow so the ventilator can reach peak flow within the set tidal volume.';
  }

  const { cycleTimeSeconds, inspiratoryTimeSeconds, expiratoryTimeSeconds, meanInspiratoryFlowLps } = breathTiming(settings);
  if ([cycleTimeSeconds, inspiratoryTimeSeconds, expiratoryTimeSeconds, meanInspiratoryFlowLps]
    .some((value) => !Number.isFinite(value) || value <= 0)) {
    return 'These settings leave no time for expiration. Reduce the rate or tidal volume, increase peak flow, or shorten rise time.';
  }
  return null;
}

export function calculateBreathTiming(settings: VentilatorSettings): BreathTiming {
  const error = validateVentilatorSettings(settings);
  if (error) throw new SettingsValidationError(error);
  return breathTiming(settings);
}

function breathTiming(settings: VentilatorSettings): BreathTiming {
  if (settings.ventilation?.mode === 'PSV') return breathTiming(backupSettings(settings, settings.ventilation));
  const cycleTimeSeconds = 60 / settings.respiratoryRateBpm;
  if (settings.ventilation?.mode === 'PCV') {
    const { inspiratoryTimeSeconds, pressureRiseTimeSeconds } = settings.ventilation;
    return { cycleTimeSeconds, inspiratoryTimeSeconds, inspiratoryRiseTimeSeconds: pressureRiseTimeSeconds,
      expiratoryTimeSeconds: cycleTimeSeconds - inspiratoryTimeSeconds, meanInspiratoryFlowLps: 0 };
  }
  const pattern = settings.flowPattern ?? 'square';
  const inspiratoryRiseTimeSeconds = pattern === 'sine' ? 0 : settings.inspiratoryRiseTimeSeconds ?? 0;
  const peakFlow = settings.inspiratoryFlowLps;
  const ratio = MEAN_TO_PEAK_RATIO[pattern];
  const baseMeanFlowLps = peakFlow * ratio;
  const inspiratoryTimeSeconds = inspiratoryRiseTimeSeconds > 0
    ? inspiratoryRiseTimeSeconds + (settings.tidalVolumeL / peakFlow - inspiratoryRiseTimeSeconds / 2) / ratio
    : settings.tidalVolumeL / baseMeanFlowLps;
  return {
    cycleTimeSeconds,
    inspiratoryTimeSeconds,
    inspiratoryRiseTimeSeconds,
    meanInspiratoryFlowLps: inspiratoryRiseTimeSeconds > 0 ? settings.tidalVolumeL / inspiratoryTimeSeconds : baseMeanFlowLps,
    expiratoryTimeSeconds: cycleTimeSeconds - inspiratoryTimeSeconds - settings.inspiratoryPauseSeconds,
  };
}

/** Returns the expiratory part of the I:E ratio using the complete set inspiratory time. */
export function calculateInspiratoryExpiratoryRatio(settings: VentilatorSettings): number {
  if (settings.ventilation?.mode === 'PSV') return calculateInspiratoryExpiratoryRatio(backupSettings(settings, settings.ventilation));
  const timing = calculateBreathTiming(settings);
  const completeInspiratoryTime = timing.inspiratoryTimeSeconds + (settings.ventilation?.mode === 'PCV' ? 0 : settings.inspiratoryPauseSeconds);
  return timing.expiratoryTimeSeconds / completeInspiratoryTime;
}

export function volumeAfterConstantFlow(volumeL: number, flowLps: number, durationSeconds: number): number {
  return volumeL + flowLps * durationSeconds;
}
