import { useTourActivity } from './useTourActivity';
import { useTour } from './tourContext';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import brandIcon from '../assets/learnvents.svg';
import type { SimulationScenario, SimulationState, SpontaneousBreathingSettings, VentilatorSettings } from '../domain';
import { SimulationEngine, type SimulationMonitorSnapshot } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { CircuitMechanicsPanel } from './CircuitMechanicsPanel';
import { CirculationPanel } from './CirculationPanel';
import { BloodGasDialog, formatSampleTime, OxygenationPanel, type BloodGasSample } from './OxygenationPanels';
import { Co2Trend } from './Co2Panel';
import { FlowPatternControl } from './FlowPatternControl';
import { EquipmentAlarmPanel, getPressureWaveformAlert } from './EquipmentAlarmPanel';
import { AlarmSettingsPanel } from './AlarmSettingsPanel';
import { EquipmentAssessment } from './EquipmentAssessment';
import { PreloadBedsidePanel } from './PreloadPanels';
import { assessmentObservationSeconds, DyssynchronyBriefing, DyssynchronyEncounterPanel,
  type DyssynchronyAttempt, type DyssynchronyAssessmentRecord } from './DyssynchronyAssessmentPanels';
import type { DyssynchronyPattern, DyssynchronyEncounter, WaveformClue } from '../scenarios/dyssynchronyAssessment';
import { MeasurementsPanel } from './MeasurementsPanel';
import { RegionalMechanicsPanel } from './RegionalMechanicsPanel';
import { ScenarioBriefingModal, SimulationErrorModal, SimulationSuccessModal } from './ScenarioDialogs';
import { SettingControl } from './SettingControl';
import { SimulationStatusPanel } from './SimulationStatusPanel';
import { SimulationToolbar } from './SimulationToolbar';
import { VentilatorLoops } from './VentilatorLoops';
import { SpontaneousBreathingControls, VentilationModeSelect, VentilatorControllerControls } from './VentilatorControllerControls';
import { WaveformPanel } from './WaveformPanel';
import { runForecastInWorker } from './runForecastInWorker';
import { SimulationFrameClock } from './simulationFrameClock';
import { SandboxPanels, useSandboxWindows, type SandboxWindows } from './SandboxWindows';

interface Props {
  scenario: SimulationScenario;
  onBack: () => void;
  hasNextScenario: boolean;
  onNextScenario: () => void;
  teachingMode?: boolean;
  assessed?: boolean;
  demonstrator?: {
    engine: SimulationEngine;
    windows: SandboxWindows;
    renderPatientControls: (props: { session: SimulationState; effort: ReactNode }) => ReactNode;
  };
  assessedDyssynchrony?: {
    encounter: DyssynchronyEncounter;
    onFinish: (attempt: DyssynchronyAttempt) => void;
  };
}

type Overlays = { regions: boolean; physics: boolean; pressureBreakdown: boolean };

const defaultOverlays: Overlays = { regions: false, physics: false, pressureBreakdown: false };
const monitorIntervalMs = 1000 / 30;
const dashboardIntervalMs = 100;
const cycleNames = { ets: 'by ETS', 'time-limit': 'at the inspiratory time limit', 'pressure-cutoff': 'at pressure cutoff' };
const MemoMeasurements = memo(MeasurementsPanel);
const MemoLoops = memo(VentilatorLoops);
const MemoRegionalMechanics = memo(RegionalMechanicsPanel);
const MemoCo2Trend = memo(Co2Trend);

function createMonitorStore(initial: SimulationMonitorSnapshot) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    publish(next: SimulationMonitorSnapshot) {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

export function SimulationWorkspace({ scenario, onBack, hasNextScenario, onNextScenario, teachingMode = false, assessed = false, assessedDyssynchrony, demonstrator }: Props) {
  const [engine] = useState(() => demonstrator?.engine ?? new SimulationEngine(scenario, teachingMode));
  const [session, setSession] = useState<SimulationState>(() => engine.getSnapshot(false, true, false, true, false));
  const [monitor] = useState(() => createMonitorStore(session));
  const [showBreathingMarkers, setShowBreathingMarkers] = useState(false);
  const [panelDetails, setPanelDetails] = useState(() => ({
    ventilatorLoops: session.ventilatorLoops, regions: session.regions, totalTrappedVolumeL: session.totalTrappedVolumeL,
    perfusion: session.cardiovascular?.regions, oxygenation: session.oxygenation?.regions,
  }));
  const [overlays, setOverlays] = useState(defaultOverlays);
  const overlayRef = useRef(defaultOverlays);
  const [effortError, setEffortError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [alarmSettingsError, setAlarmSettingsError] = useState<string | null>(null);
  const [alarmSettingsInline, setAlarmSettingsInline] = useState(false);
  const [reducedPace, setReducedPace] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(!teachingMode);
  const [assessment, setAssessment] = useState<DyssynchronyAssessmentRecord | null>(null);
  const openingObservation = useRef<SimulationState | null>(null);
  const recordInitialObservation = assessedDyssynchrony?.encounter.recordInitialObservation;
  const [bloodGases, setBloodGases] = useState<readonly BloodGasSample[]>([]);
  const [openBloodGas, setOpenBloodGas] = useState<BloodGasSample | null>(null);
  const plannedTiming = useMemo(() => calculateBreathTiming(session.settings), [session.settings]);
  const pressureMode = session.settings.ventilation?.mode === 'PCV';
  const psv = session.settings.ventilation?.mode === 'PSV';
  const modeLocked = Boolean(scenario.dyssynchronyAssessment) || session.status === 'failed' || session.status === 'completed';
  const activeMode = session.activeSettings.ventilation?.mode ?? 'VCV';
  const assistControl = Boolean(session.activeSettings.assistControlTrigger);
  const breathing = session.spontaneousBreathing;
  const loopPanel = useRef<HTMLDivElement>(null);
  const regionalPanel = useRef<HTMLDivElement>(null);
  const focusPauseAfterBriefing = useRef(false);
  const pauseButton = useRef<HTMLButtonElement>(null);
  const standaloneWindows = useSandboxWindows();
  const windowManager = demonstrator?.windows ?? standaloneWindows;
  const popupWindows = windowManager.windows;
  const alarmWindow = popupWindows.alarms;
  const { report, settingsChanged, referencePeep, activePeep, initialOxygen, activeOxygen, oxygenChanged, repaired } =
    useTourActivity(session, windowManager, Boolean(panelDetails.ventilatorLoops?.reference), alarmSettingsInline, showBreathingMarkers, overlays);
  const visible = useRef({ loops: true, regions: true });

  const refreshMonitor = useCallback(() => {
    const { regions, physics, pressureBreakdown } = overlayRef.current;
    monitor.publish(engine.getMonitorSnapshot(regions || physics, pressureBreakdown));
  }, [engine, monitor]);

  const refreshSession = useCallback((forceDetails = false) => {
    const { loops, regions } = visible.current;
    const { regions: regionalTrace, physics, pressureBreakdown } = overlayRef.current;
    const next = engine.getSnapshot(regionalTrace || physics, forceDetails || loops, pressureBreakdown, forceDetails || regions, false);
    if (recordInitialObservation && !openingObservation.current && next.simulationTimeSeconds >= assessmentObservationSeconds) {
      openingObservation.current = { ...next, simulationTimeSeconds: assessmentObservationSeconds,
        waveforms: engine.captureWaveforms(0, assessmentObservationSeconds) };
    }
    setSession(next);
    monitor.publish(next);
    if (forceDetails || loops || regions) setPanelDetails((current) => ({
      ...current,
      ...(forceDetails || loops ? { ventilatorLoops: next.ventilatorLoops } : {}),
      ...(forceDetails || regions ? {
        regions: next.regions, totalTrappedVolumeL: next.totalTrappedVolumeL,
        perfusion: next.cardiovascular?.regions, oxygenation: next.oxygenation?.regions,
      } : {}),
    }));
  }, [engine, monitor, recordInitialObservation]);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    engine.setForecastExecutor(runForecastInWorker);
    return () => engine.setForecastExecutor();
  }, [engine]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      let entered = false;
      for (const { target, isIntersecting } of entries) {
        const kind = target === loopPanel.current ? 'loops' : 'regions';
        entered ||= isIntersecting && !visible.current[kind];
        visible.current[kind] = isIntersecting;
      }
      if (entered && engine.status !== 'running') refreshSession();
    });
    if (loopPanel.current) observer.observe(loopPanel.current);
    if (regionalPanel.current) observer.observe(regionalPanel.current);
    return () => observer.disconnect();
  }, [engine, refreshSession]);

  useEffect(() => {
    if (session.status !== 'running') return;
    if (focusPauseAfterBriefing.current) {
      pauseButton.current?.focus({ preventScroll: true });
      focusPauseAfterBriefing.current = false;
    }
    const clock = new SimulationFrameClock();
    let nextMonitor = 0;
    let nextDashboard = 0;
    let frameId = 0;
    let paceStarted: number | undefined;
    let simulatedSeconds = 0;
    const hosts = [window, ...Object.values(popupWindows ?? {}).map((panel) => panel.window)];
    let frameHost: Window | undefined;
    const canRender = (host: Window) => !host.closed && !host.document.hidden;
    const selectFrameHost = () => {
      const nextHost = hosts.find((host) => canRender(host) && host.document.hasFocus()) ?? hosts.find(canRender);
      if (nextHost === frameHost) return;
      frameHost?.cancelAnimationFrame(frameId);
      frameHost = nextHost;
      clock.reset();
      paceStarted = undefined;
      simulatedSeconds = 0;
      setReducedPace(false);
      if (frameHost) frameId = frameHost.requestAnimationFrame(tick);
    };
    const tick = () => {
      if (frameHost && canRender(frameHost)) {
        try {
          const timestamp = performance.now();
          paceStarted ??= timestamp;
          const elapsed = clock.takeElapsedSeconds(timestamp);
          const samples = engine.advance(elapsed);
          simulatedSeconds += elapsed;
          if (timestamp - paceStarted >= 1200) {
            setReducedPace(simulatedSeconds * 1000 < (timestamp - paceStarted) * 0.9);
            paceStarted = timestamp;
            simulatedSeconds = 0;
          }
          if (engine.status !== 'running') {
            refreshSession(true);
            return;
          }
          if (samples > 0) {
            if (timestamp + 0.5 >= nextDashboard) {
              refreshSession();
              nextDashboard = timestamp + dashboardIntervalMs;
              nextMonitor = timestamp + monitorIntervalMs;
            } else if (timestamp + 0.5 >= nextMonitor) {
              refreshMonitor();
              nextMonitor = timestamp + monitorIntervalMs;
            }
          }
        } catch (error) {
          engine.pause();
          refreshSession();
          setSettingsError(error instanceof Error ? error.message : 'The mechanics solver could not continue.');
          return;
        }
      }
      if (frameHost && canRender(frameHost)) frameId = frameHost.requestAnimationFrame(tick);
      else selectFrameHost();
    };
    const documents = hosts.filter((host) => !host.closed).map((host) => host.document);
    for (const doc of documents) doc.addEventListener('visibilitychange', selectFrameHost);
    for (const host of hosts) host.addEventListener('focus', selectFrameHost);
    selectFrameHost();
    return () => {
      frameHost?.cancelAnimationFrame(frameId);
      for (const doc of documents) doc.removeEventListener('visibilitychange', selectFrameHost);
      for (const host of hosts) host.removeEventListener('focus', selectFrameHost);
    };
  }, [engine, popupWindows, refreshMonitor, refreshSession, session.status]);

  const changeOverlay = useCallback((key: keyof Overlays, enabled: boolean) => {
    const next = { ...overlayRef.current, [key]: enabled };
    overlayRef.current = next;
    setOverlays(next);
    refreshMonitor();
  }, [refreshMonitor]);

  const freezeLoop = useCallback(() => { referencePeep.current = activePeep; engine.freezeLoopReference(); refreshSession(true); }, [engine, activePeep, refreshSession]);
  const clearLoop = useCallback(() => { engine.clearLoopReference(); report?.('clear'); refreshSession(true); }, [engine, refreshSession, report]);

  const updateSetting = (changes: Partial<VentilatorSettings>, setError = setSettingsError) => {
    try {
      engine.updateSettings(changes);
      settingsChanged(changes, setError === setAlarmSettingsError);
      refreshSession();
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Those settings cannot form a valid breath.');
    }
  };

  const updateEffort = (changes: Partial<SpontaneousBreathingSettings>) => {
    const setError = demonstrator ? setEffortError : setSettingsError;
    try {
      engine.updateSpontaneousBreathing(changes);
      if ((changes.inspiratoryEffortCmH2O ?? 0) > 0) report?.('effort');
      refreshSession();
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Invalid patient effort settings.');
    }
  };

  const start = () => {
    if (briefingOpen) return;
    setReducedPace(false);
    engine.start();
    if (engine.status === 'running') report?.(session.status === 'paused' ? 'resume' : 'start');
    refreshSession();
  };
  const beginSimulation = () => {
    report?.('brief-start');
    if (session.status === 'paused') report?.('brief-resume');
    focusPauseAfterBriefing.current = true;
    setBriefingOpen(false);
    setReducedPace(false);
    engine.start();
    refreshSession();
  };
  const pause = () => { engine.pause(); if (engine.status === 'paused') report?.('pause'); refreshSession(); };
  const drawBloodGas = () => {
    const result = engine.drawArterialBloodGas();
    if (!result) return;
    report?.('abg');
    if (!bloodGases.length) initialOxygen.current = activeOxygen;
    if (oxygenChanged && bloodGases.length && result.timeSeconds > bloodGases[0].timeSeconds) report?.('abg-two');
    const sample = { id: bloodGases.length + 1, ...result };
    setBloodGases((previous) => [...previous, sample]);
    setOpenBloodGas(sample);
    refreshSession();
  };
  const reset = () => {
    engine.reset();
    repaired.current = false;
    initialOxygen.current = null;
    referencePeep.current = null;
    if (session.status !== 'ready') report?.('reset');
    setAssessment(null);
    openingObservation.current = null;
    setEffortError(null);
    setShowBreathingMarkers(false);
    setBloodGases([]);
    setOpenBloodGas(null);
    const next = { ...overlayRef.current, regions: false, physics: false };
    overlayRef.current = next;
    setOverlays(next);
    refreshSession(true);
    setSettingsError(null);
    setAlarmSettingsError(null);
    setBriefingOpen(!teachingMode);
  };
  const submitAssessment = (patterns: readonly DyssynchronyPattern[], clues: readonly WaveformClue[]) => {
    const before = openingObservation.current ?? engine.getSnapshot(false, false);
    if (assessment || before.simulationTimeSeconds < assessmentObservationSeconds) return;
    setAssessment({ patterns, clues, before });
    engine.beginDyssynchronyVerification();
    refreshSession();
  };
  const finishEncounter = () => {
    if (!assessedDyssynchrony || !assessment) return;
    const after = engine.getSnapshot(false, false, false, false, false);
    const result = after.dyssynchronyAssessment!;
    if (!result.window || result.observedEfforts < result.requiredEfforts) return;
    after.waveforms = engine.captureWaveforms(result.window.start, result.window.end);
    engine.pause();
    assessedDyssynchrony.onFinish({ ...assessment, encounter: assessedDyssynchrony.encounter, after });
  };
  const requestInspiratoryHold = () => { engine.requestInspiratoryHold(); refreshSession(); };
  const requestExpiratoryHold = () => { engine.requestExpiratoryHold(); refreshSession(); };
  const continueSandbox = () => {
    engine.continueInSandbox();
    refreshSession();
  };

  const effortControls = breathing && !assessedDyssynchrony
    ? <SpontaneousBreathingControls state={breathing} onChange={updateEffort} /> : null;
  const arterialBloodGases = (
    session.oxygenation ? <section className="abg-controls" aria-label="Arterial blood gases">
      <button type="button" className="button button-secondary" disabled={!session.oxygenation.arterial} onClick={drawBloodGas}>Draw ABG</button>
      <ul className="abg-history" aria-label="Past ABGs">
        {bloodGases.slice().reverse().map((sample) => <li key={sample.id}>
          <button type="button" className="button button-secondary" onClick={() => { setOpenBloodGas(sample); if (sample.timeSeconds < bloodGases[bloodGases.length - 1].timeSeconds) report?.('history'); }}>
            <span>ABG {sample.id}</span><span>{formatSampleTime(sample.timeSeconds)}</span>
          </button>
        </li>)}
      </ul>
    </section> : null
  );
  const ventilatorControls = (
    <aside className="settings-panel" aria-labelledby="ventilator-settings-title">
      <div className="section-heading settings-heading"><h2 id="ventilator-settings-title">{demonstrator ? 'Ventilator controls' : 'Ventilator settings'}</h2></div>
      {assessedDyssynchrony && !assessment ? <p className="dyssynchrony-settings-lock">Record your assessment to unlock the settings.</p> : null}
      <fieldset className="workspace-settings-fields" aria-label="Adjust ventilator settings" disabled={Boolean(assessedDyssynchrony && !assessment)}>
        {scenario.ventilatorEquipment ? <label className="ventilator-number ventilation-mode-setting">
          <span>Ventilation mode</span>
          <VentilationModeSelect scenario={scenario} settings={session.settings} onChange={updateSetting} disabled={modeLocked} />
        </label> : null}
        <div className="settings-list">
          {!pressureMode && !psv ? <SettingControl label="Tidal volume" value={Number((session.settings.tidalVolumeL * 1000).toPrecision(12))}
            unit="mL" min={250} max={800} step={10} accent="blue" onChange={(value) => updateSetting({ tidalVolumeL: value / 1000 })} /> : null}
          {!psv ? <SettingControl label="Respiratory rate" value={session.settings.respiratoryRateBpm}
            unit="/min" min={6} max={35} step={1} onChange={(respiratoryRateBpm) => updateSetting({ respiratoryRateBpm })} /> : null}
          <SettingControl label="PEEP" value={session.settings.peepCmH2O} unit="cmH₂O"
            min={0} max={20} step={1} onChange={(peepCmH2O) => updateSetting({ peepCmH2O })} />
          {demonstrator || session.oxygenation ? <SettingControl label="FiO₂" value={session.settings.fio2Percent} unit="%"
            min={21} max={100} step={1} accent="blue" onChange={(fio2Percent) => updateSetting({ fio2Percent })} /> : null}
          {!pressureMode && !psv ? <>
            <SettingControl label="Peak inspiratory flow" value={Number((session.settings.inspiratoryFlowLps * 60).toPrecision(12))}
              unit="L/min" min={20} max={120} step={demonstrator || scenario.dyssynchronyTraining ? 1 : 5}
              accent="blue" onChange={(value) => updateSetting({ inspiratoryFlowLps: value / 60 })} />
            {session.settings.flowPattern !== 'sine' ? <SettingControl label="P-ramp"
              value={Number(((session.settings.inspiratoryRiseTimeSeconds ?? 0) * 1000).toPrecision(12))} unit="ms" min={0} max={200} step={25}
              onChange={(value) => updateSetting({ inspiratoryRiseTimeSeconds: value / 1000 })} /> : null}
            {demonstrator ? <SettingControl label="Inspiratory pause" value={session.settings.inspiratoryPauseSeconds}
              unit="s" min={0} max={2} step={0.05} onChange={(inspiratoryPauseSeconds) => updateSetting({ inspiratoryPauseSeconds })} /> : null}
          </> : null}
        </div>
        <VentilatorControllerControls settings={session.settings} onChange={updateSetting} />
        {!pressureMode && !psv ? <FlowPatternControl
          selected={session.settings.flowPattern ?? 'square'}
          active={session.activeSettings.flowPattern ?? 'square'}
          onChange={(flowPattern) => updateSetting({ flowPattern })}
        /> : null}
        {!demonstrator ? effortControls : null}
      </fieldset>
      {session.pendingSettings ? <div className="pending-settings-note">{activeMode === 'PSV'
        ? 'Changes apply during expiration.' : 'These changes take effect at the next breath boundary.'}</div> : null}
      {settingsError ? <div className="settings-error" role="alert">{settingsError}</div> : null}
      {!demonstrator ? arterialBloodGases : null}
    </aside>
  );
  const alarmSettings = alarmWindow || alarmSettingsInline ? <AlarmSettingsPanel scenario={scenario}
    settings={session.settings} error={alarmSettingsError}
    disabled={session.status === 'failed' || session.status === 'completed' || Boolean(assessedDyssynchrony && !assessment)}
    onChange={(changes) => updateSetting(changes, setAlarmSettingsError)} /> : null;
  const ventilatorView = (
    <div className="monitor-stack" id={demonstrator ? 'demonstrator-ventilator' : undefined}>
      {demonstrator ? null
        : assessedDyssynchrony ? session.status === 'ready' ? null :
        <DyssynchronyEncounterPanel encounter={assessedDyssynchrony.encounter} session={session} recorded={Boolean(assessment)}
          submit={submitAssessment} finish={finishEncounter} />
        : <SimulationStatusPanel session={session} scenario={scenario} />}
      {activeMode === 'PSV' && breathing && session.status !== 'ready' ? (
        <div className={breathing.backupActive ? 'psv-status psv-status-backup' : 'psv-status'}>
          <strong role="status">{breathing.backupActive ? 'Apnoea backup active'
            : breathing.awaitingTrigger ? 'Waiting for inspiratory trigger' : session.holdActive ? 'Measurement hold' : 'Pressure support breath'}</strong>
          {breathing.backupActive && session.activeSettings.ventilation?.mode === 'PSV'
            ? <span>{session.activeSettings.ventilation.backup.mode === 'VCV' ? 'Volume control' : 'Pressure control'}</span> : null}
          {breathing.apneaRemainingSeconds !== null ? <span>Time to backup {Math.ceil(breathing.apneaRemainingSeconds)} s</span> : null}
          {breathing.lastCycle && !breathing.backupActive ? <span>Last cycle {cycleNames[breathing.lastCycle]}</span> : null}
        </div>
      ) : null}
      <EquipmentAlarmPanel key={session.status === 'ready' ? 'alarms-ready' : 'alarms-started'} session={session}
        gasSafety={scenario.gasExchange?.safety} settingsAction={
          <button type="button" className="button button-secondary"
            aria-label={alarmWindow ? 'Focus alarm settings' : alarmSettingsInline ? 'Hide alarm settings' : report ? 'Open alarm settings' : 'Pop out alarm settings'}
            onClick={(event) => {
              if (alarmSettingsInline) setAlarmSettingsInline(false);
              else if (report || !windowManager.open('alarms', event.currentTarget.ownerDocument.defaultView ?? window)) {
                setAlarmSettingsInline(true);
              }
            }}>
            {alarmWindow ? 'Focus alarm settings' : alarmSettingsInline ? 'Hide alarm settings' : 'Alarm settings ↗'}
          </button>}
        onAcknowledge={() => { engine.acknowledgeEquipmentAlarms(); refreshSession(); }} />
      {alarmSettingsInline && !alarmWindow ? <section className="equipment-alarm-panel" aria-labelledby="inline-alarm-settings">
        <h2 id="inline-alarm-settings">Alarm settings</h2>
        <p role="status">{report ? "The tour keeps alarm limits here so you can follow the instructions." : "The pop-out was blocked. Adjust alarm limits here."}</p>
        {alarmSettings}
      </section> : null}
      {scenario.equipmentFaults ? (
        <EquipmentAssessment key={session.status === 'ready' ? 'equipment-ready' : 'equipment-active'}
          assess={(kind) => {
            const finding = engine.assessEquipment(kind);
            if (finding && kind === 'circuit') report?.(repaired.current ? 'recheck' : 'inspect');
            return finding;
          }}
          intervene={(action) => { engine.interveneOnEquipment(action); if (action === 'reconnect') { repaired.current = true; report?.('repair'); } refreshSession(); }}
          disabled={session.status === 'failed' || session.status === 'completed'} />
      ) : null}
      {session.preloadAssessment && (session.status === 'running' || session.status === 'paused') ? <PreloadBedsidePanel
        assessment={session.preloadAssessment} time={session.simulationTimeSeconds}
        check={(kind) => { const finding = engine.checkPreloadPatient(kind); refreshSession(); return finding; }}
        escalate={() => { engine.escalatePreload(); refreshSession(); }} /> : null}
      <LiveMonitor key={session.status === 'ready' ? 'monitor-ready' : 'monitor-started'} store={monitor} overlays={overlays} onOverlay={changeOverlay}
        compareArterialPressure={Boolean(scenario.preloadAssessment)} hidePatientMonitor={Boolean(demonstrator)}
        showBreathingMarkers={showBreathingMarkers} onShowBreathingMarkers={setShowBreathingMarkers} assessed={Boolean(assessedDyssynchrony)}
        gasExchangeEnabled={Boolean(scenario.gasExchange)} gas={session.gasExchange} hasRegions={Boolean(scenario.compartments)}
        hasPhysics={Boolean((session.sandboxMode || scenario.ventilatorEquipment) && (session.circuit ||
          scenario.compartments?.some((region) => region.viscoelasticity?.enabled)))} />
    </div>
  );

  const transport = {
    session, reducedPace, onStart: start, onPause: pause, onReset: reset,
    onInspiratoryHold: requestInspiratoryHold, onExpiratoryHold: requestExpiratoryHold,
    hideHolds: Boolean(assessedDyssynchrony),
    onViewBriefing: assessed || assessedDyssynchrony ? () => {
      report?.('brief-open');
      if (session.status === 'running') report?.('brief-paused');
      pause();
      setBriefingOpen(true);
    } : undefined,
  };
  const bloodGasDialog = openBloodGas
    ? <BloodGasDialog sample={openBloodGas} previous={bloodGases[openBloodGas.id - 2]} onClose={() => setOpenBloodGas(null)} /> : null;
  const Diagnostics = demonstrator ? 'details' : Fragment;

  return (
    <main className={demonstrator ? "app-shell demonstrator-workspace" : "app-shell"}>
      <header className="topbar workspace-topbar">
        <div className="workspace-brand-row">
          <button className="back-button" type="button" aria-label="Back to scenarios" onClick={onBack}>←</button>
          <a className="brand compact-brand" href="/learnvents" aria-label="LearnVents scenario library"><img className="brand-mark" src={brandIcon} alt="" /><span>LearnVents</span></a>
          <span className="topbar-divider" />
          <div className="crumb"><span>{demonstrator ? 'SANDBOX' : 'SIMULATIONS'}</span><span>›</span><strong>{scenario.title}</strong></div>
        </div>
        <div className="topbar-right"><span className={`learning-badge ${session.sandboxMode ? 'sandbox-badge' : ''}`}><span /> {session.sandboxMode ? 'Sandbox · outcomes off' : assessedDyssynchrony ? 'Assessed simulation' : 'Learning mode'}</span></div>
      </header>

      <section className="case-header">
        <div>
          {!demonstrator ? <div className="case-eyebrow">{scenario.level} scenario</div> : null}
          <h1>{scenario.title}</h1>
          <p className="case-subtitle">{scenario.subtitle.split(' · ')[0]}</p>
        </div>
        <div className="case-mode"><span className="mode-icon">{activeMode === 'PSV' ? 'PS' : activeMode === 'PCV' ? 'PC' : 'VC'}</span><div>
          <span className="section-kicker">VENTILATION MODE</span>
          <strong>{activeMode === 'PSV' ? 'Pressure support' : (activeMode === 'PCV' ? 'Pressure control' : 'Volume control') + (assistControl ? ' · A/C' : ' · CMV')}</strong>
        </div>
          {scenario.ventilatorEquipment && !modeLocked ? <>
            <span aria-hidden="true">⌄</span>
            <VentilationModeSelect scenario={scenario} settings={session.settings} onChange={updateSetting}
              disabled={false} label="Change ventilation mode" />
          </> : null}
        </div>
      </section>

      <SimulationToolbar {...transport} pauseButton={pauseButton} />

      <div className="workspace-grid">
        {demonstrator ? <>
          <SandboxPanels manager={demonstrator.windows} transport={<SimulationToolbar {...transport} />} content={{
            patient: demonstrator.renderPatientControls({ session, effort: <>{effortControls}
              {effortError ? <p className="settings-error" role="alert">{effortError}</p> : null}</> }),
            controls: <div className="demonstrator-controls">{ventilatorControls}</div>,
            ventilator: <div className="demonstrator-ventilator">{ventilatorView}</div>,
            monitor: <><PatientMonitor key={session.status === 'ready' ? 'monitor-ready' : 'monitor-started'}
              store={monitor} heartRate={scenario.cardiovascular?.heartRateBpm}
              bloodGasControls={arterialBloodGases} />{bloodGasDialog}</>,
          }} />
          {settingsError ? <p className="settings-error" role="alert">{settingsError}</p> : null}
        </> : <div className="monitor-layout">
          {ventilatorControls}
          {ventilatorView}
        </div>}

        <Diagnostics {...(report ? { onToggle: (event: React.SyntheticEvent<HTMLDetailsElement>) => { if (event.currentTarget.open && event.target === event.currentTarget) report('diagnostics'); } } : {})}>
          {demonstrator ? <summary className="sandbox-diagnostics-summary">Measurements, loops and model details</summary> : null}
          <MemoMeasurements
            measurements={session.measurements}
            patientProfile={scenario.patientProfile}
            vcvTiming={pressureMode || psv ? undefined : plannedTiming}
            measuredTiming={activeMode === 'PSV'}
            maneuverEvents={session.maneuverEvents}
            gasExchangeEnabled={Boolean(session.gasExchange)}
            squareFlow={(session.activeSettings.flowPattern ?? 'square') === 'square'}
            parallel={Boolean((session.regions && session.regions.length > 1) || session.circuit ||
              scenario.compartments?.some((region) => region.viscoelasticity?.enabled))}
            circuit={session.circuit}
            minuteVentilationLpm={session.minuteVentilationLpm}
            showDeliveredVolumePerKg={Boolean(scenario.ardsAssessment || demonstrator)}
          />
          {panelDetails.ventilatorLoops && scenario.compartments ? (
            <div ref={loopPanel}>
              <MemoLoops history={panelDetails.ventilatorLoops} compartments={scenario.compartments}
                onFreeze={freezeLoop} onClear={clearLoop} />
            </div>
          ) : null}
          {overlays.physics && session.circuit ? <CircuitMechanicsPanel circuit={session.circuit} /> : null}
          {session.regionalPredictionLimits ? <p className="forecast-limit" role="status">
            {session.regionalPredictionLimits.reason === 'numerical-failure' ? 'Forecast unavailable because the solver could not resolve this configuration.'
              : session.regionalPredictionLimits.reason === 'no-effective-expiration' ? 'CO₂ forecast unavailable because the predicted breath had no effective expiration.'
              : session.regionalPredictionLimits.mechanicsSeconds !== undefined
              ? `Regional mechanics forecast did not settle after ${Math.round(session.regionalPredictionLimits.mechanicsSeconds)} simulated seconds.`
              : `A stable CO₂ forecast was unavailable after ${Math.round(session.regionalPredictionLimits.co2Seconds!)} simulated seconds.`}
          </p> : null}
          {panelDetails.regions && scenario.compartments ? (
            <div ref={regionalPanel}>
              <MemoRegionalMechanics regions={panelDetails.regions} compartments={scenario.compartments}
                perfusion={panelDetails.perfusion} oxygenation={panelDetails.oxygenation}
                totalTrappedVolumeL={panelDetails.totalTrappedVolumeL ?? 0} />
            </div>
          ) : null}
        </Diagnostics>
      </div>

      {alarmWindow ? createPortal(<main className="alarm-settings-window">
        <header className="equipment-alarm-heading">
          <h1>Alarm settings</h1>
          <button className="button button-secondary" type="button"
            onClick={() => windowManager.dock('alarms', alarmWindow.window, true)}>Close</button>
        </header>
        {alarmSettings}
      </main>, alarmWindow.root) : null}
      {!demonstrator ? bloodGasDialog : null}
      {briefingOpen && !session.error ? assessedDyssynchrony
        ? <DyssynchronyBriefing encounter={assessedDyssynchrony.encounter} onBegin={beginSimulation} onBack={onBack} paused={session.status === 'paused'} />
        : <ScenarioBriefingModal scenario={scenario} onBegin={beginSimulation} onBack={onBack} paused={session.status === 'paused'}
          preloadBaseline={session.preloadAssessment?.baseline} /> : null}
      {session.error ? <SimulationErrorModal error={session.error} onRetry={reset} /> : null}
      {session.status === 'completed' && session.success ? (
        <SimulationSuccessModal
          success={session.success}
          hasNextScenario={hasNextScenario}
          onContinueSandbox={continueSandbox}
          onReturnToMenu={onBack}
          onNextScenario={onNextScenario}
        />
      ) : null}
    </main>
  );
}

const LiveMonitor = memo(function LiveMonitor({ store, overlays, onOverlay, gasExchangeEnabled, gas, hasRegions, hasPhysics,
  showBreathingMarkers, onShowBreathingMarkers, assessed, compareArterialPressure, hidePatientMonitor = false }: {
  store: ReturnType<typeof createMonitorStore>;
  overlays: Overlays;
  onOverlay: (key: keyof Overlays, enabled: boolean) => void;
  gasExchangeEnabled: boolean;
  gas: SimulationState['gasExchange'];
  hasRegions: boolean;
  hasPhysics: boolean;
  showBreathingMarkers: boolean;
  assessed: boolean;
  compareArterialPressure: boolean;
  hidePatientMonitor?: boolean;
  onShowBreathingMarkers: (show: boolean) => void;
}) {
  const monitor = useSyncExternalStore(store.subscribe, store.read, store.read);
  const report = useTour()?.report;
  const [compareExpiration, setCompareExpiration] = useState(false);
  const pressureControl = monitor.activeSettings.ventilation && monitor.activeSettings.ventilation.mode !== 'VCV';
  const arterial = monitor.cardiovascular && !hidePatientMonitor ? <CirculationPanel circulation={monitor.cardiovascular}
    oxygenDeliveryMlPerMinute={monitor.oxygenation?.oxygenDeliveryMlPerMinute}
    paired={compareArterialPressure} spO2Percent={monitor.oxygenation?.spO2Percent}
    urgentLowMap={compareArterialPressure && monitor.activeEquipmentAlarms?.includes('low-map')} /> : null;
  return (
    <>
      <WaveformPanel
        holdActive={monitor.holdActive}
        holdRequest={monitor.holdRequest}
        waveforms={monitor.waveforms}
        measurements={monitor.measurements}
        pressureAlert={getPressureWaveformAlert(monitor)}
        highEtCo2Alarm={monitor.activeEquipmentAlarms?.includes('high-etco2')}
        autoPeepSafety={monitor.autoPeepSafety}
        activeTidalVolumeL={pressureControl ? monitor.measurements.deliveredTidalVolumeL?.value ?? 0.4 : monitor.activeSettings.tidalVolumeL}
        error={monitor.error}
        collapseOptions={hidePatientMonitor}
        sandboxMode={monitor.sandboxMode}
        gasExchangeEnabled={gasExchangeEnabled}
        co2Trend={gas ? <MemoCo2Trend gas={gas} arterial={Boolean(monitor.oxygenation)} /> : null}
        breathingEvents={monitor.spontaneousBreathing?.events}
        dyssynchrony={assessed ? undefined : monitor.spontaneousBreathing?.dyssynchrony}
        pressureScaleMax={assessed ? 40 : undefined}
        pressureCompanion={compareArterialPressure ? arterial : undefined}
        showBreathingMarkers={!assessed && showBreathingMarkers}
        onShowBreathingMarkers={assessed ? undefined : onShowBreathingMarkers}
        pressureBreakdown={hasRegions && !assessed ? {
          checked: overlays.pressureBreakdown,
          regions: monitor.regions ?? [],
          samples: monitor.pressureBreakdown ?? [],
          measurements: monitor.measurementHistory,
          onChange: (checked) => onOverlay('pressureBreakdown', checked),
        } : undefined}
        regionalOverlay={overlays.regions ? monitor.regions : undefined}
        physicsOverlay={overlays.physics ? { circuit: monitor.circuitTraces, regions: monitor.regions ?? [] } : undefined}
        physicsToggle={hasPhysics && !assessed ? { checked: overlays.physics, onChange: (checked) => onOverlay('physics', checked) } : undefined}
        regionalToggle={hasRegions && !assessed ? { checked: overlays.regions, onChange: (checked) => onOverlay('regions', checked) } : undefined}
        compareExpiration={overlays.regions ? { checked: compareExpiration, onChange: (checked) => { setCompareExpiration(checked); if (checked) report?.('compare'); } } : undefined}
      />
      {compareArterialPressure ? null : arterial}
      {monitor.oxygenation && !hidePatientMonitor ? <OxygenationPanel oxygenation={monitor.oxygenation} pleth={monitor.cardiovascular?.pleth ?? []} /> : null}
    </>
  );
});

function PatientMonitor({ store, heartRate, bloodGasControls }: {
  store: ReturnType<typeof createMonitorStore>;
  heartRate?: number;
  bloodGasControls: ReactNode;
}) {
  const { oxygenation, cardiovascular, measurements } = useSyncExternalStore(store.subscribe, store.read, store.read);
  const etCo2 = measurements.endTidalCo2MmHg?.value;
  return <section className="demonstrator-monitor" aria-labelledby="demonstrator-monitor-title">
    <h2 className="demonstrator-view-heading" id="demonstrator-monitor-title">Patient monitor</h2>
    <dl className="demonstrator-vitals">
      <div><dt>Heart rate</dt><dd>{heartRate ?? '—'} <small>/min</small></dd></div>
      <div><dt>SpO₂</dt><dd>{oxygenation?.spO2Percent?.toFixed(1) ?? '—'} <small>%</small></dd></div>
      <div><dt>EtCO₂</dt><dd>{etCo2?.toFixed(1) ?? '—'} <small>mmHg</small></dd></div>
      <div><dt>MAP</dt><dd>{cardiovascular?.meanArterialPressureMmHg.toFixed(0) ?? '—'} <small>mmHg</small></dd></div>
    </dl>
    {bloodGasControls ? <div className="demonstrator-panel">{bloodGasControls}</div> : null}
    {cardiovascular ? <CirculationPanel circulation={cardiovascular} oxygenDeliveryMlPerMinute={oxygenation?.oxygenDeliveryMlPerMinute} /> : null}
    {oxygenation ? <OxygenationPanel oxygenation={oxygenation} pleth={cardiovascular?.pleth ?? []} /> : null}
    {!oxygenation ? <p className="regional-note">SpO₂ and ABG are unavailable with this patient setup.</p> : null}
  </section>;
}
