import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ClearedEquipmentAlarm, EquipmentAlarmKind, EquipmentAlarmPriority, GasExchangeConfiguration, SimulationState } from '../domain';

export type PressureWaveformAlert = 'alarm' | 'cutoff';

const pressureAlertVisibilitySeconds = 2;

type PressureAlertState = Pick<SimulationState,
  'simulationTimeSeconds' | 'pressureLimitedBreath' | 'lastHighPressureAlarmAtSeconds' | 'activeEquipmentAlarms'>;

function recentPressureAlerts(session: PressureAlertState) {
  const recentSince = session.simulationTimeSeconds - pressureAlertVisibilitySeconds;
  return {
    cutoff: (session.pressureLimitedBreath?.timeSeconds ?? -Infinity) > recentSince,
    high: (session.lastHighPressureAlarmAtSeconds ?? -Infinity) > recentSince,
  };
}

export function getPressureWaveformAlert(session: PressureAlertState): PressureWaveformAlert | undefined {
  const recent = recentPressureAlerts(session);
  const active = session.activeEquipmentAlarms;
  if (recent.cutoff || active?.includes('pressure-limit')) return 'cutoff';
  if (recent.high || active?.includes('high-pressure')) return 'alarm';
  return undefined;
}

const names: Record<EquipmentAlarmKind, string> = {
  'high-pressure': 'High airway pressure',
  'pressure-limit': 'Inspiratory pressure cutoff',
  'low-inspired-volume': 'Low delivered tidal volume',
  'low-expired-volume': 'Low expired tidal volume',
  'low-minute-ventilation': 'Low minute ventilation',
  'low-target-pressure': 'Inspiratory pressure below target',
  'low-peep': 'PEEP below target',
  'high-peep': 'PEEP above target',
  'low-airway-pressure': 'Low airway pressure',
  'high-expired-volume': 'High expired tidal volume',
  'excessive-leak': 'Inspired and expired volumes differ',
  'possible-disconnection': 'Possible circuit disconnection',
  'possible-ett-obstruction': 'Possible ETT obstruction',
  'high-etco2': 'High measured EtCO₂',
  'low-etco2': 'Low measured EtCO₂',
  'high-map': 'High MAP',
  'low-map': 'Low MAP',
  'high-spo2': 'High SpO₂',
  'low-spo2': 'Low SpO₂',
  'invalid-etco2': 'No valid EtCO₂',
};

interface AlarmRow {
  kind: string;
  name: string;
  priority: EquipmentAlarmPriority;
  detail?: string;
}

const priorities = { urgent: 0, warning: 1, advisory: 2 } as const;
const clearedTileDurationMs = 5000;

function gasAlarmRows(session: SimulationState, gasSafety?: GasExchangeConfiguration['safety']): AlarmRow[] {
  const rows: AlarmRow[] = [];
  const gas = session.gasExchange;
  if (gas && gasSafety && !session.sandboxMode && (session.status === 'running' || session.status === 'paused')) {
    if (gas.noVentilationAlarm) {
      rows.push({
        kind: 'no-alveolar-ventilation', name: 'No effective alveolar ventilation', priority: 'urgent',
        detail: `${gas.secondsWithoutEffectiveVentilation.toFixed(0)} / ${gasSafety.noVentilationFailureSeconds} s without effective ventilation`,
      });
    }
    if (gas.criticalExposureSeconds > 0) {
      rows.push({
        kind: 'critical-hypercapnia', name: 'Critical hypercapnia', priority: 'urgent',
        detail: `${gas.criticalExposureSeconds.toFixed(0)} / ${gasSafety.criticalDurationSeconds} s of critical exposure`,
      });
    } else if (gas.warningActive || gas.recoveryActive) {
      rows.push({
        kind: 'elevated-co2', name: gas.systemicCo2MmHg === undefined ? 'Elevated alveolar CO₂' : 'Elevated systemic CO₂',
        priority: 'warning',
        detail: gas.recoveryActive ? 'Evaluating CO₂ recovery' : gas.sustainedExposureSeconds > 0
          ? `${gas.sustainedExposureSeconds.toFixed(0)} / ${gasSafety.sustainedDurationSeconds} s of high CO₂ exposure` : undefined,
      });
    }
  }
  return rows;
}

function useClearedAlarms(gasRows: AlarmRow[], equipmentClears?: ClearedEquipmentAlarm[]) {
  const previousGas = useRef<AlarmRow[]>([]);
  const seenEquipmentClears = useRef(new Map<EquipmentAlarmKind, ClearedEquipmentAlarm>());
  const [cleared, setCleared] = useState(() => new Map<string, { row: AlarmRow; expiresAt: number }>());

  useLayoutEffect(() => {
    const newlyCleared = previousGas.current.filter((row) => !gasRows.some(({ kind }) => kind === row.kind));
    previousGas.current = gasRows;
    // A short hardware alarm can start and clear between two rendered snapshots.
    for (const alarm of equipmentClears ?? []) {
      if (seenEquipmentClears.current.get(alarm.kind) === alarm) continue;
      seenEquipmentClears.current.set(alarm.kind, alarm);
      newlyCleared.push({ kind: alarm.kind, name: names[alarm.kind], priority: alarm.priority });
    }
    if (!newlyCleared.length) return;
    const expiresAt = performance.now() + clearedTileDurationMs;
    setCleared((previous) => {
      const next = new Map(previous);
      for (const row of newlyCleared) next.set(row.kind, { row: { ...row, detail: 'Cleared' }, expiresAt });
      return next;
    });
  }, [gasRows, equipmentClears]);

  useEffect(() => {
    if (!cleared.size) return;
    const nextExpiry = Math.min(...[...cleared.values()].map(({ expiresAt }) => expiresAt));
    const timer = window.setTimeout(() => {
      const now = performance.now();
      setCleared((previous) => new Map([...previous].filter(([, alarm]) => alarm.expiresAt > now)));
    }, Math.max(1, nextExpiry - performance.now()));
    return () => window.clearTimeout(timer);
  }, [cleared]);

  return cleared;
}

export function EquipmentAlarmPanel({ session, gasSafety, onAcknowledge, settingsAction }: {
  session: SimulationState;
  gasSafety?: GasExchangeConfiguration['safety'];
  onAcknowledge?: () => void;
  settingsAction?: ReactNode;
}) {
  const equipment = session.equipmentAlarmDetails ?? [];
  const gasRows = gasAlarmRows(session, gasSafety);
  const cleared = useClearedAlarms(gasRows, session.clearedEquipmentAlarms);
  const active = equipment.map<AlarmRow>(({ kind, priority, activeSeconds, acknowledged }) => ({
    kind, name: names[kind], priority,
    detail: `${Math.floor(activeSeconds)} s active${acknowledged ? ' · Acknowledged' : ''}`,
  })).concat(gasRows);
  const rows = [
    ...active.map((row) => ({ ...row, cleared: false })),
    ...[...cleared.values()].filter(({ row }) => !active.some(({ kind }) => kind === row.kind))
      .map(({ row }) => ({ ...row, cleared: true })),
  ];
  rows.sort((a, b) => priorities[a.priority] - priorities[b.priority]);
  return <section className="equipment-alarm-panel" aria-labelledby="alarms-title">
    <div className="equipment-alarm-heading">
      <h2 id="alarms-title">Alarms</h2>
      <div className="equipment-alarm-actions">
        {onAcknowledge && equipment.some((alarm) => !alarm.acknowledged) ? (
          <button type="button" className="button button-secondary" onClick={onAcknowledge}>Acknowledge alarms</button>
        ) : null}
        {settingsAction}
      </div>
    </div>
    {rows.length ? (
      <ul className="equipment-alarm-list">{rows.map(({ kind, name, priority, detail, cleared }) => (
        <li key={kind} className={`equipment-alarm-row equipment-alarm-row--${priority}${cleared ? ' equipment-alarm-row--cleared' : ''}`}>
          <span className="equipment-alarm-priority">{priority}</span>
          <div><strong>{name}</strong>{detail ? <small>{detail}</small> : null}</div>
        </li>
      ))}</ul>
    ) : <p className="equipment-alarm-empty">No active alarms</p>}
  </section>;
}
