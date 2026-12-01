import type { EquipmentAlarmKind, SimulationScenario, VentilatorSettings } from '../domain';
import { defaultEtCo2AlarmMmHg } from './ventilatorController';

type LimitKey = 'highEtCo2AlarmMmHg' | 'lowEtCo2AlarmMmHg' | 'highMapAlarmMmHg' | 'lowMapAlarmMmHg' |
  'highSpO2AlarmPercent' | 'lowSpO2AlarmPercent' | 'highExpiredVtAlarmL' | 'lowExpiredVtAlarmL';

interface AlarmLimit {
  key: LimitKey;
  kind: EquipmentAlarmKind;
  fallback: number;
}

export interface AlarmPair {
  label: string;
  unit: string;
  scale: number;
  max?: number;
  high: AlarmLimit;
  low: AlarmLimit;
}

export const alarmPairs = {
  etCo2: { label: 'EtCO₂', unit: 'mmHg', scale: 1,
    high: { key: 'highEtCo2AlarmMmHg', kind: 'high-etco2', fallback: defaultEtCo2AlarmMmHg },
    low: { key: 'lowEtCo2AlarmMmHg', kind: 'low-etco2', fallback: 25 } },
  map: { label: 'MAP', unit: 'mmHg', scale: 1,
    high: { key: 'highMapAlarmMmHg', kind: 'high-map', fallback: 110 },
    low: { key: 'lowMapAlarmMmHg', kind: 'low-map', fallback: 65 } },
  spO2: { label: 'SpO₂', unit: '%', scale: 1, max: 100,
    high: { key: 'highSpO2AlarmPercent', kind: 'high-spo2', fallback: 100 },
    low: { key: 'lowSpO2AlarmPercent', kind: 'low-spo2', fallback: 90 } },
  vt: { label: 'Expired Vt', unit: 'mL', scale: 1000,
    high: { key: 'highExpiredVtAlarmL', kind: 'high-expired-volume', fallback: 0.65 },
    low: { key: 'lowExpiredVtAlarmL', kind: 'low-expired-volume', fallback: 0.24 } },
} satisfies Record<string, AlarmPair>;

export function supportedAlarmPairs(scenario: SimulationScenario): AlarmPair[] {
  return [
    ...(scenario.gasExchange ? [alarmPairs.etCo2] : []),
    ...(scenario.cardiovascular ? [alarmPairs.map] : []),
    ...(scenario.bloodGas ? [alarmPairs.spO2] : []),
    alarmPairs.vt,
  ];
}

export function alarmThreshold(limit: AlarmLimit, scenario: SimulationScenario, settings: VentilatorSettings): number {
  const equipment = scenario.ventilatorEquipment;
  return settings[limit.key] ?? equipment?.alarmRules?.[limit.kind]?.activationThreshold ??
    (limit.kind === 'low-expired-volume' ? equipment?.alarms.minimumExpiredVtL : undefined) ?? limit.fallback;
}

export function validateAlarmLimits(scenario: SimulationScenario, settings: VentilatorSettings): string | null {
  if (scenario.ventilatorEquipment) {
    const pressure = highAirwayPressureLimit(scenario, settings);
    if (!Number.isFinite(pressure) || pressure <= settings.peepCmH2O || pressure > 70) {
      return 'Set the high airway pressure alarm above set PEEP and at or below 70 cmH₂O.';
    }
  }
  for (const pair of supportedAlarmPairs(scenario)) {
    const low = alarmThreshold(pair.low, scenario, settings);
    const high = alarmThreshold(pair.high, scenario, settings);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high > (pair.max ?? Infinity) || low >= high) {
      return 'Set valid ' + pair.label + ' limits, with the low limit below the high limit.';
    }
  }
  return null;
}

export const pressureCutoffOffsetCmH2O = 10;

export function highAirwayPressureLimit(scenario: SimulationScenario, settings: VentilatorSettings): number {
  return settings.highPressureAlarmCmH2O ?? scenario.ventilatorEquipment?.alarmRules?.['high-pressure']?.activationThreshold ?? 35;
}
