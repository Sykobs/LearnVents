import { useEffect, useRef } from 'react';
import type { SimulationState, VentilatorSettings } from '../domain';
import type { SandboxWindows } from './SandboxWindows';
import { useTour } from './tourContext';

// Credit engine-dependent tasks from observed state, including changes that
// wait until a breath boundary and measurements made on release of a hold.
export function useTourActivity(session: SimulationState, windowManager: SandboxWindows, frozen: boolean,
  alarmSettingsInline: boolean, showBreathingMarkers: boolean,
  overlays: { regions: boolean; physics: boolean; pressureBreakdown: boolean }) {
  const report = useTour()?.report;
  const popupWindows = windowManager.windows;
  const alarmWindow = popupWindows.alarms;
  const activeMode = session.activeSettings.ventilation?.mode;
  const assistControl = Boolean(session.activeSettings.assistControlTrigger);
  const breathing = session.spontaneousBreathing;
  const detachedControls = Boolean(popupWindows.controls);
  const controlsOpen = detachedControls || windowManager.settings === 'controls';
  const patientOpen = Boolean(popupWindows.patient) || windowManager.settings === 'patient';
  const priorControls = useRef({ open: false, detached: false });
  const plateau = Boolean(report && session.measurements.plateauPressureCmH2O && session.maneuverEvents.some(e => e.mode === 'inspiratory' && !e.interruptedByEffort));
  const totalPeep = Boolean(report && session.measurements.totalPeepCmH2O && session.maneuverEvents.some(e => e.mode === 'expiratory' && !e.interruptedByEffort));
  const acknowledged = report && session.equipmentAlarmDetails?.some(a => a.acknowledged);
  const initialOxygen = useRef<number | null>(null);
  const referencePeep = useRef<number | null>(null);
  const activeOxygen = session.activeSettings.fio2Percent;
  const activePeep = session.activeSettings.peepCmH2O;
  const oxygenChanged = initialOxygen.current !== null && activeOxygen !== initialOxygen.current;
  const peepChanged = frozen && referencePeep.current !== null && activePeep !== referencePeep.current;
  const backup = Boolean(breathing?.backupActive);
  const repaired = useRef(false);
  useEffect(() => {
    if (!report) return;
    if (oxygenChanged) report('oxygen');
    if (peepChanged) report('peep');
    if (assistControl) report('assist');
    if (activeMode === 'PSV' && backup) report('backup');
    if (patientOpen) report('patient-panel');
    if (controlsOpen) { report('vent-panel'); report('window-open'); }
    if ((priorControls.current.open && !controlsOpen) || (priorControls.current.detached && !detachedControls)) report('window-close');
    priorControls.current = { open: controlsOpen, detached: detachedControls };
    if (plateau) report('inspiration');
    if (totalPeep) report('expiration');
    if (activeMode === 'PCV') report('pcv');
    if (activeMode === 'PSV') report('psv');
    if (frozen) report('freeze');
    if (alarmWindow || alarmSettingsInline) report('alarm-open');
    if (acknowledged) report('ack');
    if (showBreathingMarkers) report('markers');
    if (overlays.regions) report('regions');
    if (overlays.physics) report('physics');
    if (overlays.pressureBreakdown) report('breakdown');
  }, [report, oxygenChanged, peepChanged, assistControl, backup, patientOpen, controlsOpen, detachedControls, plateau, totalPeep, activeMode, frozen, alarmWindow, alarmSettingsInline, acknowledged, showBreathingMarkers, overlays]);

  function settingsChanged(changes: Partial<VentilatorSettings>, alarm: boolean) {
    if (report) {
      if (changes.assistControlTrigger?.kind === 'pressure') report('trigger');
      if (changes.ventilation?.mode === 'PSV' && session.settings.ventilation?.mode === 'PSV'
        && changes.ventilation.apneaDelaySeconds !== session.settings.ventilation.apneaDelaySeconds) report('delay');
      const prior = session.settings.ventilation;
      const next = changes.ventilation;
      if (changes.tidalVolumeL !== undefined && prior?.mode === 'VCV' && changes.tidalVolumeL !== session.settings.tidalVolumeL) report('volume');
      if (changes.flowPattern && changes.flowPattern !== session.settings.flowPattern) report('pattern');
      if (next?.mode === 'PCV' && prior?.mode === 'PCV' && prior.inspiratoryTimeSeconds !== next.inspiratoryTimeSeconds) report('itime');
      if (next?.mode === 'PSV' && prior?.mode === 'PSV' && prior.expiratoryTriggerPercent !== next.expiratoryTriggerPercent) report('ets');
      if (alarm) report(changes.highPressureAlarmCmH2O !== undefined ? 'single' : 'pair');
    }
  }
  return { report, settingsChanged, referencePeep, activePeep, initialOxygen, activeOxygen, oxygenChanged, repaired };
}
