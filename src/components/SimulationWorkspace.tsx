import { useEffect, useState } from 'react';
import brandIcon from '../assets/learnvents.svg';
import type { SimulationScenario, SimulationState, VentilatorSettings } from '../domain';
import { SimulationEngine } from '../engine/simulationEngine';
import { calculateBreathTiming } from '../engine/volumeControl';
import { Co2Trend } from './Co2Panel';
import { FlowPatternControl } from './FlowPatternControl';
import { EquipmentAlarmPanel, getPressureWaveformAlert } from './EquipmentAlarmPanel';
import { EquipmentAssessment } from './EquipmentAssessment';
import { MeasurementsPanel } from './MeasurementsPanel';
import { RegionalMechanicsPanel } from './RegionalMechanicsPanel';
import { ScenarioBriefingModal, SimulationErrorModal, SimulationSuccessModal } from './ScenarioDialogs';
import { SettingControl } from './SettingControl';
import { SimulationStatusPanel } from './SimulationStatusPanel';
import { SimulationToolbar } from './SimulationToolbar';
import { VentilatorLoops } from './VentilatorLoops';
import { VentilatorControllerControls } from './VentilatorControllerControls';
import { WaveformPanel } from './WaveformPanel';
import { defaultEtCo2AlarmMmHg } from '../engine/ventilatorController';

interface Props {
  scenario: SimulationScenario;
  onBack: () => void;
  hasNextScenario: boolean;
  onNextScenario: () => void;
  teachingMode?: boolean;
}

export function SimulationWorkspace({ scenario, onBack, hasNextScenario, onNextScenario, teachingMode = false }: Props) {
  const [engine] = useState(() => new SimulationEngine(scenario, teachingMode));
  const [session, setSession] = useState<SimulationState>(() => engine.getSnapshot(teachingMode, true));
  const [showRegions, setShowRegions] = useState(false);
  const [compareExpiration, setCompareExpiration] = useState(false);
  const [showPhysics, setShowPhysics] = useState(teachingMode);
  const [showLoop, setShowLoop] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(!teachingMode);
  const plannedTiming = calculateBreathTiming(session.settings);
  const pressureMode = session.settings.ventilation?.mode === 'PCV';
  const activePressureMode = session.activeSettings.ventilation?.mode === 'PCV';

  useEffect(() => {
    if (session.status !== 'running') return;
    let previousFrameTime: number | null = null;
    let frameId = 0;
    const tick = (timestamp: number) => {
      if (previousFrameTime !== null) {
        try {
          const samples = engine.advance((timestamp - previousFrameTime) / 1000);
          if (samples > 0) setSession(engine.getSnapshot(showRegions || showPhysics, showLoop));
        } catch (error) {
          engine.pause();
          setSession(engine.getSnapshot(showRegions || showPhysics, showLoop));
          setSettingsError(error instanceof Error ? error.message : 'The mechanics solver could not continue.');
          return;
        }
      }
      previousFrameTime = timestamp;
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [engine, session.status, showRegions, showPhysics, showLoop]);

  const refreshSession = () => setSession(engine.getSnapshot(showRegions || showPhysics, showLoop));

  const updateSetting = (changes: Partial<VentilatorSettings>) => {
    try {
      engine.updateSettings(changes);
      refreshSession();
      setSettingsError(null);
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Those settings cannot form a valid breath.');
    }
  };

  const start = () => { engine.start(); refreshSession(); };
  const beginSimulation = () => {
    setBriefingOpen(false);
    engine.start();
    refreshSession();
  };
  const pause = () => { engine.pause(); refreshSession(); };
  const reset = () => {
    engine.reset();
    setShowRegions(false);
    setCompareExpiration(false);
    setShowPhysics(teachingMode);
    setShowLoop(true);
    setSession(engine.getSnapshot(teachingMode, true));
    setSettingsError(null);
    setBriefingOpen(!teachingMode);
  };
  const requestInspiratoryHold = () => { engine.requestInspiratoryHold(); refreshSession(); };
  const requestExpiratoryHold = () => { engine.requestExpiratoryHold(); refreshSession(); };
  const continueSandbox = () => {
    engine.continueInSandbox();
    refreshSession();
  };

  return (
    <main className="app-shell">
      <header className="topbar workspace-topbar">
        <div className="workspace-brand-row">
          <button className="back-button" type="button" aria-label="Back to scenarios" onClick={onBack}>←</button>
          <a className="brand compact-brand" href="#home" aria-label="LearnVents home"><img className="brand-mark" src={brandIcon} alt="" /><span>LearnVents</span></a>
          <span className="topbar-divider" />
          <div className="crumb"><span>SIMULATIONS</span><span>›</span><strong>{scenario.title}</strong></div>
        </div>
        <div className="topbar-right"><span className={`learning-badge ${session.sandboxMode ? 'sandbox-badge' : ''}`}><span /> {session.sandboxMode ? 'Sandbox · outcomes off' : 'Learning mode'}</span></div>
      </header>

      <section className="case-header">
        <div>
          <div className="case-eyebrow">{scenario.level} scenario</div>
          <h1>{scenario.title}</h1>
          <p className="case-subtitle">{scenario.subtitle.split(' · ')[0]}</p>
        </div>
        <div className="case-mode"><span className="mode-icon">{activePressureMode ? 'PC' : 'VC'}</span><div><span className="section-kicker">VENTILATION MODE</span><strong>{activePressureMode ? 'Pressure control' : 'Volume control'} <i>·</i> CMV</strong></div></div>
      </section>

      <SimulationToolbar
        session={session}
        onStart={start}
        onPause={pause}
        onReset={reset}
        onInspiratoryHold={requestInspiratoryHold}
        onExpiratoryHold={requestExpiratoryHold}
      />

      <div className="workspace-grid">
        <div className="monitor-layout">
          <aside className="settings-panel" aria-labelledby="ventilator-settings-title">
            <div className="section-heading settings-heading"><h2 id="ventilator-settings-title">Ventilator settings</h2></div>
            <div className={`settings-list ${pressureMode ? 'settings-list--pressure' : ''}`}>
              {!pressureMode ? <SettingControl label="Tidal volume" value={Math.round(session.settings.tidalVolumeL * 1000)} unit="mL" min={250} max={800} step={10} accent="blue" onChange={(value) => updateSetting({ tidalVolumeL: value / 1000 })} /> : null}
              <SettingControl label="Respiratory rate" value={session.settings.respiratoryRateBpm} unit="/min" min={6} max={35} step={1} accent="teal" onChange={(value) => updateSetting({ respiratoryRateBpm: value })} />
              <SettingControl label="PEEP" value={session.settings.peepCmH2O} unit="cmH₂O" min={0} max={20} step={1} accent="teal" onChange={(value) => updateSetting({ peepCmH2O: value })} />
              {!pressureMode ? <SettingControl label="Peak inspiratory flow" value={Math.round(session.settings.inspiratoryFlowLps * 60)} unit="L/min" min={20} max={120} step={5} accent="blue" onChange={(value) => updateSetting({ inspiratoryFlowLps: value / 60 })} /> : null}
            </div>
            {scenario.ventilatorEquipment ? <VentilatorControllerControls settings={session.settings} onChange={updateSetting}
              etCo2AlarmLimit={scenario.gasExchange ? session.settings.highEtCo2AlarmMmHg ??
                scenario.ventilatorEquipment.alarmRules?.['high-etco2']?.activationThreshold ?? defaultEtCo2AlarmMmHg : undefined} /> : null}
            {!pressureMode ? <FlowPatternControl
              selected={session.settings.flowPattern ?? 'square'}
              active={session.activeSettings.flowPattern ?? 'square'}
              riseTimeMs={(session.settings.inspiratoryRiseTimeSeconds ?? 0) * 1000}
              onChange={(flowPattern) => updateSetting({ flowPattern })}
              onRiseTimeChange={(milliseconds) => updateSetting({ inspiratoryRiseTimeSeconds: milliseconds / 1000 })}
            /> : null}
            {session.pendingSettings ? <div className="pending-settings-note">These changes take effect at the next breath boundary.</div> : null}
            {settingsError ? <div className="settings-error" role="alert">{settingsError}</div> : null}
          </aside>
          <div className="monitor-stack">
            <SimulationStatusPanel session={session} scenario={scenario} />
            {scenario.ventilatorEquipment || scenario.gasExchange ? (
              <EquipmentAlarmPanel key={session.status === 'ready' ? 'ready' : 'started'} session={session}
                gasSafety={scenario.gasExchange?.safety}
                onAcknowledge={() => { engine.acknowledgeEquipmentAlarms(); refreshSession(); }} />
            ) : null}
            <WaveformPanel
              holdActive={session.holdActive}
              holdRequest={session.holdRequest}
              waveforms={session.waveforms}
              measurements={session.measurements}
              pressureAlert={getPressureWaveformAlert(session)}
              highEtCo2Alarm={session.activeEquipmentAlarms?.includes('high-etco2')}
              autoPeepSafety={session.autoPeepSafety}
              activeTidalVolumeL={activePressureMode ? session.measurements.deliveredTidalVolumeL?.value ?? 0.4 : session.activeSettings.tidalVolumeL}
              error={session.error}
              sandboxMode={session.sandboxMode}
              gasExchangeEnabled={Boolean(scenario.gasExchange)}
              regionalOverlay={showRegions ? session.regions : undefined}
              physicsOverlay={showPhysics ? { circuit: session.circuitTraces, regions: session.regions ?? [] } : undefined}
              physicsToggle={(session.sandboxMode || scenario.ventilatorEquipment) && (session.circuit || scenario.compartments?.some((region) => region.viscoelasticity?.enabled)) ? {
                checked: showPhysics,
                onChange: (checked) => {
                  setShowPhysics(checked);
                  setSession(engine.getSnapshot(showRegions || checked, showLoop));
                },
              } : undefined}
              regionalToggle={session.regions ? {
                checked: showRegions,
                onChange: (checked) => {
                  setShowRegions(checked);
                  setSession(engine.getSnapshot(checked || showPhysics, showLoop));
                },
              } : undefined}
              compareExpiration={showRegions ? { checked: compareExpiration, onChange: setCompareExpiration } : undefined}
              loopToggle={session.regions ? {
                checked: showLoop,
                onChange: (checked) => {
                  setShowLoop(checked);
                  setSession(engine.getSnapshot(showRegions || showPhysics, checked));
                },
              } : undefined}
            />
            {session.gasExchange ? <Co2Trend gas={session.gasExchange} /> : null}
          </div>
        </div>

        <MeasurementsPanel
          measurements={session.measurements}
          patientProfile={scenario.patientProfile}
          vcvTiming={pressureMode ? undefined : plannedTiming}
          maneuverEvents={session.maneuverEvents}
          gasExchangeEnabled={Boolean(session.gasExchange)}
          squareFlow={(session.activeSettings.flowPattern ?? 'square') === 'square'}
          parallel={Boolean((session.regions && session.regions.length > 1) || session.circuit ||
            scenario.compartments?.some((region) => region.viscoelasticity?.enabled))}
          circuit={session.circuit}
          minuteVentilationLpm={session.minuteVentilationLpm}
        />
        {scenario.equipmentFaults ? (
          <EquipmentAssessment key={session.status === 'ready' ? 'ready' : 'active'}
            assess={(kind) => engine.assessEquipment(kind)}
            intervene={(action) => { engine.interveneOnEquipment(action); refreshSession(); }}
            disabled={session.status === 'failed' || session.status === 'completed'} />
        ) : null}
        {showPhysics && session.circuit ? (
          <section className="measurements-panel circuit-readouts" aria-label="Circuit mechanics">
            <h2>Circuit mechanics</h2>
            <dl className="circuit-values">
              <div><dt>{session.circuit.patientConnected === undefined ? 'Compressed gas' : 'Circuit gas reservoir'}</dt><dd>{(1000 * session.circuit.storedVolumeL).toFixed(1)} mL</dd></div>
              {session.circuit.ettFlowLps !== undefined ? <>
                <div><dt>ETT flow</dt><dd>{(60 * session.circuit.ettFlowLps).toFixed(1)} L/min</dd></div>
                <div><dt>True lung flow</dt><dd>{(60 * (session.circuit.lungFlowLps ?? 0)).toFixed(1)} L/min</dd></div>
                <div><dt>True inspired lung volume</dt><dd>{session.circuit.patientTidalVolumeL == null ? '—' : `${Math.round(1000 * session.circuit.patientTidalVolumeL)} mL`}</dd></div>
                <div><dt>Circuit leak</dt><dd>{(60 * (session.circuit.circuitLeakFlowLps ?? 0)).toFixed(1)} L/min</dd></div>
                <div><dt>Cuff leak</dt><dd>{(60 * (session.circuit.cuffLeakFlowLps ?? 0)).toFixed(1)} L/min</dd></div>
                <div><dt>Ventilator outlet flow</dt><dd>{(60 * (session.circuit.outletFlowLps ?? 0)).toFixed(1)} L/min</dd></div>
                {([['ETT inspired volume', session.circuit.ettInspiredVolumeL], ['ETT expired volume', session.circuit.ettExpiredVolumeL],
                  ['True expired lung volume', session.circuit.lungExpiredVolumeL]] as const).map(([label, value]) =>
                  <div key={label}><dt>{label}</dt><dd>{value == null ? '—' : `${Math.round(value * 1000)} mL`}</dd></div>)}
              </> : null}
              {session.circuit.grossPatientInspiredVolumeL != null ? <>
                <div><dt>Gross inspired patient gas</dt><dd>{(1000 * session.circuit.grossPatientInspiredVolumeL).toFixed(1)} mL</dd></div>
                <div><dt>Inspiratory storage change</dt><dd>{(1000 * (session.circuit.storageChangeL ?? 0)).toFixed(1)} mL</dd></div>
              </> : null}
              <div><dt>Relaxed patient-only pressure</dt><dd>{session.circuit.patientOnlyEquilibriumCmH2O.toFixed(1)} cmH₂O</dd></div>
              <div><dt>Relaxed circuit–patient pressure</dt><dd>{session.circuit.closedSystemEquilibriumCmH2O.toFixed(1)} cmH₂O</dd></div>
            </dl>
          </section>
        ) : null}
        {session.regionalPredictionLimits ? <p className="forecast-limit" role="status">
          {session.regionalPredictionLimits.reason === 'numerical-failure' ? 'Forecast unavailable because the solver could not resolve this configuration.'
            : session.regionalPredictionLimits.reason === 'no-effective-expiration' ? 'CO₂ forecast unavailable because the predicted breath had no effective expiration.'
            : session.regionalPredictionLimits.mechanicsSeconds !== undefined
            ? `Regional mechanics forecast did not settle after ${Math.round(session.regionalPredictionLimits.mechanicsSeconds)} simulated seconds.`
            : `A stable CO₂ forecast was unavailable after ${Math.round(session.regionalPredictionLimits.co2Seconds!)} simulated seconds.`}
        </p> : null}
        {showRegions && session.regions && scenario.compartments ? (
          <RegionalMechanicsPanel regions={session.regions} compartments={scenario.compartments} totalTrappedVolumeL={session.totalTrappedVolumeL ?? 0} />
        ) : null}
        {showLoop && session.ventilatorLoops && scenario.compartments ? (
          <VentilatorLoops history={session.ventilatorLoops} compartments={scenario.compartments}
            onFreeze={() => { engine.freezeLoopReference(); refreshSession(); }}
            onClear={() => { engine.clearLoopReference(); refreshSession(); }} />
        ) : null}
      </div>

      {briefingOpen && !session.error ? <ScenarioBriefingModal scenario={scenario} onBegin={beginSimulation} /> : null}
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
