import { describe, expect, it } from 'vitest';
import { oxygenationFixtures } from '../scenarios/oxygenationFixtures';
import { severeAsthmaScenario } from '../scenarios/severeAsthma';
import { alarmPairs, supportedAlarmPairs } from './alarmLimits';
import { SimulationEngine } from './simulationEngine';
import { thoracicFixtures } from '../scenarios/thoracicFixtures';

describe('adjustable monitor alarms', () => {
  it('counts elapsed time for both high and low EtCO₂ alarms across valid readings', () => {
    const base = thoracicFixtures.linear;
    const engine = new SimulationEngine({ ...base, initialSettings: { ...base.initialSettings, lowEtCo2AlarmMmHg: 10 },
      ventilatorEquipment: { ...base.ventilatorEquipment!, alarmRules: {
      'high-etco2': { activationThreshold: 25, delaySeconds: 1 }, 'low-etco2': { delaySeconds: 1 },
    } } }, true);
    const alarms = () => engine.getSnapshot(false).activeEquipmentAlarms;
    engine.start();
    engine.advance(4.3);
    expect(engine.getSnapshot(false).measurements.endTidalCo2MmHg).not.toBeNull();
    expect(alarms()).not.toContain('high-etco2');
    engine.advance(1);
    expect(alarms()).toContain('high-etco2');
    engine.updateSettings({ highEtCo2AlarmMmHg: 100, lowEtCo2AlarmMmHg: 70 });
    expect(alarms()).not.toContain('high-etco2');
    expect(alarms()).not.toContain('low-etco2');
    engine.advance(1.1);
    expect(alarms()).toContain('low-etco2');
  });
  it('enables only the alarm pairs backed by the configured model', () => {
    const passive = { ...severeAsthmaScenario, gasExchange: undefined, ventilatorEquipment: undefined };
    expect(supportedAlarmPairs(passive)).toEqual([alarmPairs.vt]);
    expect(supportedAlarmPairs(severeAsthmaScenario)).toEqual([alarmPairs.etCo2, alarmPairs.vt]);
    expect(supportedAlarmPairs(oxygenationFixtures.lowVq)).toEqual([
      alarmPairs.etCo2, alarmPairs.map, alarmPairs.spO2, alarmPairs.vt,
    ]);
  });

  it('uses measured MAP and pulse-ox saturation and clears alarms after a limit edit', () => {
    const engine = new SimulationEngine(oxygenationFixtures.lowVq, true);
    engine.updateSettings({ highMapAlarmMmHg: 70, highSpO2AlarmPercent: 92 });
    const alarms = () => engine.getSnapshot(false).activeEquipmentAlarms;
    expect(alarms()).toEqual([]);
    engine.start();
    engine.advance(1);
    expect(alarms()).toEqual(expect.arrayContaining(['high-map', 'high-spo2']));
    engine.updateSettings({ highMapAlarmMmHg: 200, highSpO2AlarmPercent: 100 });
    expect(alarms()).not.toContain('high-map');
    expect(alarms()).not.toContain('high-spo2');
    engine.updateSettings({ lowMapAlarmMmHg: 150, lowSpO2AlarmPercent: 99 });
    expect(alarms()).toEqual(expect.arrayContaining(['low-map', 'low-spo2']));
    expect(engine.getSnapshot(false).pendingSettings).toBeNull();
    expect(() => engine.updateSettings({ highSpO2AlarmPercent: 98 })).toThrow(/low limit below/);
  });

  it('uses valid end-tidal readings and the measured expired volume, not set Vt', () => {
    const engine = new SimulationEngine(severeAsthmaScenario, true);
    engine.updateSettings({ highEtCo2AlarmMmHg: 30, lowExpiredVtAlarmL: 0.4 });
    engine.start();
    expect(engine.getSnapshot(false).activeEquipmentAlarms).not.toContain('high-etco2');
    engine.advance(5);
    const measured = engine.getSnapshot(false);
    expect(measured.measurements.exhaledTidalVolumeL!.value).toBeLessThan(0.4);
    expect(measured.activeSettings.tidalVolumeL).toBeGreaterThan(0.4);
    expect(measured.activeEquipmentAlarms).toEqual(expect.arrayContaining(['high-etco2', 'low-expired-volume']));
    engine.updateSettings({ highEtCo2AlarmMmHg: 200, lowEtCo2AlarmMmHg: 100,
      lowExpiredVtAlarmL: 0.1, highExpiredVtAlarmL: 0.2 });
    expect(engine.getSnapshot(false).activeEquipmentAlarms).toEqual(expect.arrayContaining(['low-etco2', 'high-expired-volume']));
  });
});
