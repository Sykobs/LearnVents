import { Fragment, useState, type ReactNode } from 'react';
import type {
  AutoPeepSafetyState,
  BreathingEvent,
  DyssynchronyState,
  HoldMode,
  RegionalMechanicsState,
  SimulationError,
  SimulationMeasurements,
  SimulationState,
  WaveformSeries,
} from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';
import type { PressureWaveformAlert } from './EquipmentAlarmPanel';
import { PressureComponents, PressureHoldLabels, PressureLegend, PressureTrackPath,
  pressureHoldMarkers, pressureOverview, type PressureBreakdownOptions } from './PressureBreakdown';
import { regionalColor } from './RegionalMechanicsPanel';
import { chartBounds, formatScale, pathFor, type TracePoint } from './waveformChart';
import { WaveformCursor } from './WaveformCursor';

interface Props {
  holdActive: HoldMode | null;
  holdRequest: HoldMode | null;
  waveforms: WaveformSeries;
  measurements: SimulationMeasurements;
  pressureAlert?: PressureWaveformAlert;
  highEtCo2Alarm?: boolean;
  autoPeepSafety: AutoPeepSafetyState;
  activeTidalVolumeL: number;
  error: SimulationError | null;
  sandboxMode: boolean;
  gasExchangeEnabled: boolean;
  regionalOverlay?: readonly RegionalMechanicsState[];
  regionalToggle?: { checked: boolean; onChange: (checked: boolean) => void };
  compareExpiration?: { checked: boolean; onChange: (checked: boolean) => void };
  physicsToggle?: { checked: boolean; onChange: (checked: boolean) => void };
  physicsOverlay?: { circuit: SimulationState['circuitTraces']; regions: readonly RegionalMechanicsState[] };
  pressureBreakdown?: PressureBreakdownOptions;
  breathingEvents?: readonly BreathingEvent[];
  dyssynchrony?: DyssynchronyState;
  showBreathingMarkers?: boolean;
  assessmentReplay?: boolean;
  collapseOptions?: boolean;
  replayWindow?: { start: number; end: number };
  pressureScaleMax?: number;
  pressureCompanion?: ReactNode;
  co2Trend?: ReactNode;
  onShowBreathingMarkers?: (show: boolean) => void;
}

interface WaveDefinition {
  key: keyof WaveformSeries;
  title: string;
  unit: string;
  referenceLabel: string;
  referenceName: string;
  referenceMeasurementKey: keyof SimulationMeasurements;
  color: string;
  display: (value: number) => number;
  min: number;
  initialMax: number;
  showZeroLine?: boolean;
  tightVolumeScale?: boolean;
}

const breathingMarkers = {
  heartbeat: { label: 'Heartbeat', color: '#f28c97', dash: '2 4' },
  effort: { label: 'Patient effort', color: '#74dfb7', dash: '3 3' },
  'patient-trigger': { label: 'Trigger during patient effort', color: '#80b9ff', dash: undefined },
  'auto-trigger': { label: 'Auto-trigger', color: '#ffbb65', dash: undefined },
  backup: { label: 'Backup begins', color: '#df9bff', dash: '6 3' },
} as const;

const definitions: WaveDefinition[] = [
  { key: 'pressureCmH2O', title: 'Pressure', unit: 'cmH₂O', referenceLabel: 'PIP', referenceName: 'Peak inspiratory pressure', referenceMeasurementKey: 'peakInspiratoryPressureCmH2O', color: 'var(--pressure-color)', display: (value) => value, min: 0, initialMax: 110 },
  { key: 'flowLps', title: 'Flow', unit: 'L/min', referenceLabel: 'Peak flow', referenceName: 'Peak inspiratory flow', referenceMeasurementKey: 'peakInspiratoryFlowLps', color: 'var(--flow-color)', display: (value) => value * 60, min: -30, initialMax: 70, showZeroLine: true },
  { key: 'lungVolumeL', title: 'Volume', unit: 'mL', referenceLabel: 'Vt', referenceName: 'Exhaled tidal volume', referenceMeasurementKey: 'exhaledTidalVolumeL', color: '#8fe3a2', display: (value) => value * 1000, min: 0, initialMax: 500, tightVolumeScale: true, showZeroLine: true },
  { key: 'capnographyMmHg', title: 'Capnography', unit: 'mmHg', referenceLabel: 'EtCO₂', referenceName: 'End-tidal CO₂', referenceMeasurementKey: 'endTidalCo2MmHg', color: '#ffffff', display: (value) => value, min: 0, initialMax: 65 },
];

function formatWaveValue(wave: WaveDefinition, sourceValue: number | null | undefined): string {
  if (sourceValue == null) return '—';
  const value = wave.display(sourceValue);
  return wave.unit === 'mL' ? String(Math.round(value)) : value.toFixed(1);
}

export function WaveformPanel({
  holdActive,
  holdRequest,
  waveforms,
  measurements,
  pressureAlert,
  highEtCo2Alarm,
  autoPeepSafety,
  activeTidalVolumeL,
  error,
  sandboxMode,
  gasExchangeEnabled,
  regionalOverlay,
  regionalToggle,
  compareExpiration,
  physicsToggle,
  physicsOverlay,
  pressureBreakdown,
  breathingEvents,
  dyssynchrony,
  showBreathingMarkers,
  onShowBreathingMarkers,
  assessmentReplay = false,
  collapseOptions = false,
  replayWindow,
  pressureScaleMax,
  pressureCompanion,
  co2Trend,
}: Props) {
  const [selectedPressureRegion, setSelectedPressureRegion] = useState('');
  const missedEffortOnsets = showBreathingMarkers && dyssynchrony
    ? new Set(dyssynchrony.events.filter((event) => event.kind === 'ineffective-trigger')
      .map((event) => dyssynchrony.efforts.find((effort) => effort.id === event.effortId)?.startSeconds))
    : undefined;
  const shownBreakdown = pressureBreakdown?.checked ? pressureBreakdown : undefined;
  const selectedPressureIndex = shownBreakdown?.regions.findIndex((region) => region.id === selectedPressureRegion) ?? -1;
  const overviewTracks = shownBreakdown ? pressureOverview(shownBreakdown, selectedPressureIndex) : [];
  const visibleWaves = gasExchangeEnabled ? definitions : definitions.slice(0, 3);
  const safetyClass = !sandboxMode && autoPeepSafety.hyperinflationStatus === 'critical'
    ? 'safety-critical'
    : !sandboxMode && autoPeepSafety.hyperinflationStatus === 'recovering'
      ? 'safety-success'
      : !sandboxMode && autoPeepSafety.criticalErrorActive
        ? 'safety-excessive'
        : '';
  const hasWaveformData = Object.values(waveforms).some((series) => series.length > 0);
  const monitorStatus = assessmentReplay ? 'RECORDED TRACE' : error
    ? 'Simulation Failed'
    : holdActive
      ? `${holdActive.toUpperCase()} HOLD`
      : holdRequest
        ? `${holdRequest.toUpperCase()} HOLD QUEUED`
        : hasWaveformData
          ? 'LIVE TRACE'
          : 'AWAITING DATA';

  const DisplayOptions = collapseOptions ? 'details' : Fragment;

  return (
    <section className="waveforms-panel" aria-label="Waveforms">
      <div className="section-heading wave-heading">
        <h2>Waveforms</h2>
        <span className="monitor-status"><span /> {monitorStatus}</span>
      </div>
      <DisplayOptions>
        {collapseOptions ? <summary>Waveform options</summary> : null}
        {regionalToggle ? (
          <label className="regional-toggle">
            <input type="checkbox" checked={regionalToggle.checked} onChange={(event) => regionalToggle.onChange(event.currentTarget.checked)} />
            Show regional lung mechanics
          </label>
        ) : null}
        {regionalOverlay ? (
          <div className="regional-legend">
            {regionalOverlay.map((region, index) => <span key={region.id} style={{ color: regionalColor(index) }}>{region.name}</span>)}
          </div>
        ) : null}
        {compareExpiration || physicsToggle ? (
          <div className="diagnostic-toggles">
            {compareExpiration ? (
              <label className="regional-toggle">
                <input type="checkbox" checked={compareExpiration.checked} onChange={(event) => compareExpiration.onChange(event.currentTarget.checked)} />
                Compare expiratory flows
              </label>
            ) : null}
            {physicsToggle ? (
              <label className="regional-toggle">
                <input type="checkbox" checked={physicsToggle.checked} onChange={(event) => physicsToggle.onChange(event.currentTarget.checked)} />
                Show circuit and tissue traces
              </label>
            ) : null}
          </div>
        ) : null}
        {breathingEvents ? <>
          {!assessmentReplay && onShowBreathingMarkers ? <label className="regional-toggle">
            <input type="checkbox" checked={showBreathingMarkers} onChange={(event) => onShowBreathingMarkers(event.currentTarget.checked)} />
            Show breathing event markers
          </label> : null}
          {showBreathingMarkers ? <div className="regional-legend">
            {Object.values(breathingMarkers).map(({ label, color }) => <span key={label} style={{ color }}>{label}</span>)}
            {assessmentReplay ? <span className="dyssynchrony-effort-key">Shading shows the duration of patient effort</span> : null}
            {missedEffortOnsets?.size ? <span style={{ color: '#f5ae71' }}>Ineffective effort</span> : null}
          </div> : null}
        </> : null}
      </DisplayOptions>
      {showBreathingMarkers && dyssynchrony ? <DyssynchronyFeedback events={dyssynchrony.events} breathingEvents={breathingEvents} /> : null}
      <div className="waveform-stack">
        {visibleWaves.map((wave) => {
          const isCapnography = wave.key === 'capnographyMmHg';
          const points = waveforms[wave.key];
          const key = wave.key;
          const isPressure = key === 'pressureCmH2O';
          const breakdown = isPressure ? shownBreakdown : undefined;
          const pressureTracks = breakdown ? overviewTracks : [];
          const overlays = key === 'capnographyMmHg' || breakdown ? [] : (regionalOverlay ?? []).map((region) => region.traces[key]);
          const compareFlows = key === 'flowLps' && compareExpiration?.checked;
          const potentialFlows = compareFlows ? regionalOverlay?.map((region) => region.traces.unrestrictedExpirationLps) ?? [] : [];
          const extra: { label: string; samples: readonly TracePoint[]; color: string; dash?: string }[] = [];
          if (key === 'flowLps' && showBreathingMarkers && dyssynchrony?.flowDemandLps.some((point) => point.value !== null)) {
            extra.push({ label: 'Estimated flow demand at PEEP', samples: dyssynchrony.flowDemandLps, color: '#f8c46c', dash: '5 3' });
          }
          const circuit = physicsOverlay?.circuit;
          if (key === 'flowLps' && circuit) {
            extra.push({ label: 'Source', samples: circuit.sourceFlowLps, color: '#9fe3ff', dash: '6 3' },
              { label: 'Valve • outward positive', samples: circuit.valveFlowLps, color: '#ffc38e', dash: '2 4' });
            if (circuit.makeupFlowLps) extra.push({ label: 'Makeup gas', samples: circuit.makeupFlowLps, color: '#a7edc8', dash: '7 5' });
          }
          if (key === 'lungVolumeL' && circuit) {
            extra.push({ label: 'Compressed gas', samples: circuit.storedVolumeL, color: '#9fe3ff', dash: '6 3' });
          }
          if (key === 'pressureCmH2O' && physicsOverlay) {
            if (circuit?.targetPressureCmH2O?.some((point) => point.value !== null)) extra.push({
              label: 'Target airway pressure', samples: circuit.targetPressureCmH2O, color: '#c0a6fb', dash: '7 4',
            });
            if (!breakdown && circuit?.trachealPressureCmH2O) extra.push({
              label: 'Tracheal pressure', samples: circuit.trachealPressureCmH2O, color: '#9fe3ff', dash: '3 4',
            });
            if (!breakdown) physicsOverlay.regions.forEach((region, i) => {
              const color = regionalColor(i);
              if (!regionalOverlay) extra.push({ label: `${region.name} alveolar`, samples: region.traces.pressureCmH2O, color });
              if (region.traces.elasticPressureCmH2O) extra.push({
                label: `${region.name} elastic`, samples: region.traces.elasticPressureCmH2O, color, dash: '6 3',
              });
              if (region.traces.viscoelasticPressureCmH2O) extra.push({
                label: `${region.name} tissue stress`, samples: region.traces.viscoelasticPressureCmH2O, color, dash: '2 4',
              });
            });
          }
          const initialMax = wave.tightVolumeScale
            ? (Math.floor(activeTidalVolumeL * 1000 / 100) + 1) * 100
            : key === 'pressureCmH2O' ? pressureScaleMax ?? (regionalToggle || assessmentReplay ? 40 : wave.initialMax) : wave.initialMax;
          const currentPoint = points.at(-1);
          const windowEndSeconds = replayWindow?.end ?? currentPoint?.timeSeconds ?? 0;
          const windowLength = replayWindow ? Math.max(0.01, replayWindow.end - replayWindow.start) : WAVEFORM_WINDOW_SECONDS;
          const holdMarkers = breakdown ? pressureHoldMarkers(breakdown.measurements, windowEndSeconds) : [];
          const bounds = chartBounds(overlays.length || extra.length || pressureTracks.length ? [
            ...points, ...overlays.flat(), ...potentialFlows.flat(), ...extra.flatMap((track) => track.samples),
            ...pressureTracks.flatMap((track) => track.samples),
            ...holdMarkers.map((marker) => ({ timeSeconds: marker.timestampSeconds, value: marker.value })),
          ] : points, wave.display, wave.min, initialMax, wave.tightVolumeScale);
          const path = pathFor(points, wave.display, bounds.min, bounds.max, windowEndSeconds, isCapnography ? 'zero-step' : 'linear', windowLength);
          const zeroPosition = (bounds.max / (bounds.max - bounds.min)) * 100;
          const showZeroLine = (wave.showZeroLine || breakdown) && bounds.min < 0;
          const isVolume = wave.key === 'lungVolumeL';
          const alert = isPressure ? pressureAlert : undefined;
          const capnographyAlert = isCapnography && highEtCo2Alarm;
          const windowStartSeconds = windowEndSeconds - windowLength;
          const errorPosition = error
            ? `${Math.max(0, Math.min(100, ((error.timeSeconds - windowStartSeconds) / windowLength) * 100))}%`
            : '0%';
          const card = (
            <article className={`wave-card${isVolume && safetyClass ? ` ${safetyClass}` : ''}${alert ? ` pressure-alert--${alert}` : ''}${capnographyAlert ? ' etco2-alert' : ''}`}
              key={wave.key} aria-label={`${wave.title} waveform`}>
              <div className="wave-card-head">
                <div className="wave-name"><span className="wave-legend" style={{ background: wave.color }} /><strong>{wave.title}</strong><span>{wave.unit}</span></div>
                <div className="wave-meta">
                  <div className="wave-readouts">
                    <output className="wave-readout wave-readout-current" aria-label={`Current ${wave.title.toLowerCase()}`}>
                      <span className="wave-readout-label">Current</span>
                      <strong className="wave-current-value" style={{ color: wave.color }}>{formatWaveValue(wave, currentPoint?.value)}</strong>
                    </output>
                    <output className="wave-readout wave-readout-reference" aria-label={wave.referenceName}>
                      <span className="wave-readout-label">{wave.referenceLabel}</span>
                      <strong className="wave-reference-value">{formatWaveValue(wave, measurements[wave.referenceMeasurementKey]?.value)}</strong>
                    </output>
                  </div>
                </div>
              </div>
              {isPressure && pressureBreakdown ? (
                <div className="pressure-controls">
                  <label className="regional-toggle">
                    <input type="checkbox" checked={pressureBreakdown.checked}
                      onChange={(event) => pressureBreakdown.onChange(event.currentTarget.checked)} />
                    Show pressure breakdown
                  </label>
                  {breakdown ? (
                    <label className="pressure-view">
                      <span>Pressure view</span>
                      <select value={selectedPressureIndex < 0 ? '' : selectedPressureRegion}
                        onChange={(event) => setSelectedPressureRegion(event.currentTarget.value)}>
                        <option value="">All regions</option>
                        {breakdown.regions.map((region) => <option key={region.id} value={region.id}>{region.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}
              {breakdown ? <PressureLegend tracks={pressureTracks} proximal={currentPoint?.value ?? null} /> : null}
              {compareFlows ? <div className="flow-comparison-key">Regional actual flow <span>Unrestricted expiratory flow</span></div> : null}
              {extra.length ? <div className="wave-physics-key">
                {extra.map(({ label, color, dash }) => <span key={label} style={{ color }}>
                  <svg viewBox="0 0 20 6" aria-hidden="true"><line x2="20" y1="3" y2="3" stroke="currentColor" strokeDasharray={dash} /></svg>{label}
                </span>)}
              </div> : null}
              <div className="wave-chart">
                <div className={`y-labels ${showZeroLine ? 'y-labels-with-zero' : ''}`}>
                  <span>{formatScale(bounds.max)}</span>
                  {showZeroLine ? <span className="zero-label" style={{ top: `${zeroPosition}%` }}>0</span> : null}
                  <span>{formatScale(bounds.min)}</span>
                </div>
                <WaveformCursor className="chart-grid" label={wave.title + ' trace'} unit={wave.unit}
                  start={windowStartSeconds} end={windowEndSeconds} min={bounds.min} max={bounds.max}
                  decimals={wave.tightVolumeScale ? 0 : 1}
                  traces={[
                    { samples: points, display: wave.display, interpolation: isCapnography ? 'zero-step' : 'linear',
                      label: isPressure && (breakdown || overlays.length || extra.length) ? 'Airway pressure' : undefined },
                    ...overlays.map((samples, index) => ({ samples, display: wave.display, label: regionalOverlay![index].name })),
                    ...potentialFlows.map((samples, index) => ({ samples, display: wave.display,
                      label: regionalOverlay![index].name + ' unrestricted' })),
                    ...extra.map(({ samples, label }) => ({ samples, label, display: wave.display })),
                    ...pressureTracks.map(({ samples, label, step }) => ({ samples, label, interpolation: step ? 'step' as const : 'linear' as const })),
                  ]}>
                  {showZeroLine ? <div className="zero-baseline" style={{ top: `${zeroPosition}%` }} /> : null}
                  {path ? (
                    <svg viewBox="0 0 540 110" preserveAspectRatio="none" aria-hidden="true">
                      {assessmentReplay && isPressure ? dyssynchrony?.efforts.map((effort) => {
                        const from = Math.max(effort.startSeconds, windowStartSeconds);
                        const to = Math.min(effort.endSeconds ?? windowEndSeconds, windowEndSeconds);
                        if (from >= to) return null;
                        return <rect key={effort.id} x={540 * (from - windowStartSeconds) / windowLength}
                          width={540 * (to - from) / windowLength} height="110" fill="#74dfb7" opacity=".12" />;
                      }) : null}
                      {potentialFlows.map((samples, index) => (
                        <path key={regionalOverlay![index].id} className="regional-overlay potential-flow"
                          d={pathFor(samples, wave.display, bounds.min, bounds.max, windowEndSeconds)} stroke={regionalColor(index)} />
                      ))}
                      {overlays.map((samples, index) => (
                        <path key={regionalOverlay![index].id} className={compareFlows ? 'regional-overlay actual-flow' : 'regional-overlay'}
                          d={pathFor(samples, wave.display, bounds.min, bounds.max, windowEndSeconds)} stroke={regionalColor(index)} />
                      ))}
                      {extra.map(({ label, samples, color, dash }) => <path key={label} className="regional-overlay"
                        d={pathFor(samples, wave.display, bounds.min, bounds.max, windowEndSeconds)} stroke={color}
                        style={{ strokeDasharray: dash ?? 'none' }} />)}
                      {pressureTracks.map((track) => <PressureTrackPath track={track} key={track.label}
                        min={bounds.min} max={bounds.max} end={windowEndSeconds} />)}
                      {showBreathingMarkers && (isPressure || key === 'flowLps') ? breathingEvents?.map((event) => {
                        if (event.kind === 'cycle' || event.timeSeconds < windowStartSeconds || event.timeSeconds > windowEndSeconds) return null;
                        const x = 540 * (event.timeSeconds - windowStartSeconds) / windowLength;
                        const marker = event.kind === 'effort' && missedEffortOnsets?.has(event.timeSeconds)
                          ? { label: 'Ineffective effort', color: '#f5ae71', dash: '3 3' } : breathingMarkers[event.kind];
                        return <line key={event.kind + event.timeSeconds} x1={x} x2={x} y1={0} y2={110}
                          stroke={marker.color} strokeDasharray={marker.dash} opacity={0.7} vectorEffect="non-scaling-stroke">
                          <title>{marker.label} · {event.timeSeconds.toFixed(2)} s</title>
                        </line>;
                      }) : null}
                      <path d={path} stroke={wave.color} />
                    </svg>
                  ) : null}
                  {holdMarkers.map((marker) => <span className={`pressure-hold-dot${marker.incompleteEquilibration ? ' hold-reading-incomplete' : ''}`}
                    key={marker.key} style={{ left: `${marker.position}%`, top: `${100 * (bounds.max - marker.value) / (bounds.max - bounds.min)}%` }} />)}
                  {error && error.type !== 'co2' && error.type !== 'circulatory-collapse' && error.type !== 'failure-to-escalate' && isVolume ? <div className="failure-marker" style={{ left: errorPosition }}><span>Simulation Failed · {error.timeSeconds.toFixed(2)} s</span></div> : null}
                  {!path ? <div className="chart-empty"><span className="empty-wave-icon">∿</span><span>Start simulation to generate this trace</span></div> : null}
                </WaveformCursor>
              </div>
              {isPressure && breathingEvents ? (
                <div className="pressure-trigger-markers" role="group" aria-label="Inspiratory trigger markers">
                  {breathingEvents.map((event) => {
                    if (event.kind !== 'patient-trigger' && event.kind !== 'auto-trigger') return null;
                    if (event.timeSeconds < windowStartSeconds || event.timeSeconds > windowEndSeconds) return null;
                    const position = 100 * (event.timeSeconds - windowStartSeconds) / windowLength;
                    const label = (event.triggerKind === 'flow' ? 'Flow trigger' : 'Pressure trigger')
                      + ' · ' + event.timeSeconds.toFixed(2) + ' s';
                    return <span key={event.timeSeconds} className={'pressure-trigger-marker pressure-trigger-marker--' + event.triggerKind}
                      style={{ left: position + '%' }} role="img" aria-label={label} title={label} />;
                  })}
                </div>
              ) : null}
              {isCapnography && !measurements.endTidalCo2MmHg ? (
                <p className="capnography-note">EtCO₂ unavailable until a valid alveolar expiration is detected.</p>
              ) : null}
              <div className="x-labels">
                <span>{replayWindow ? replayWindow.start.toFixed(2) + ' s' : 'oldest'}</span>
                <span>
                  {isPressure ? <span className="pressure-alert-status" role="status">
                    {alert === 'cutoff' ? 'Pressure cutoff' : alert === 'alarm' ? 'High airway pressure' : null}
                  </span> : null}
                  {isCapnography ? <span className="etco2-alert-status" role="status">{capnographyAlert ? 'High EtCO₂' : null}</span> : null}
                  {!alert && !capnographyAlert ? (replayWindow ? windowLength.toFixed(1) + ' s recorded interval'
                    : assessmentReplay ? '10 s recording' : '10 s rolling window') : null}
                </span>
                <span>{replayWindow ? replayWindow.end.toFixed(2) + ' s' : assessmentReplay ? 'end' : 'now'}</span>
              </div>
              {isCapnography && co2Trend ? <div className="capnography-note">{co2Trend}</div> : null}
              <PressureHoldLabels markers={holdMarkers} />
              {breakdown ? <PressureComponents breakdown={breakdown} index={selectedPressureIndex} end={windowEndSeconds} /> : null}
            </article>
          );
          return isPressure && pressureCompanion ? <div className="preload-pressure-pair" key={wave.key}>{pressureCompanion}{card}</div> : card;
        })}
        {physicsOverlay?.circuit?.valveOpening && <ValveOpening samples={physicsOverlay.circuit.valveOpening} />}
      </div>
    </section>
  );
}

function ValveOpening({ samples }: { samples: readonly TracePoint[] }) {
  const end = samples.at(-1)?.timeSeconds ?? 0;
  const percent = (value: number) => value * 100;
  return <article className="wave-card" aria-label="Expiratory valve opening">
    <div className="wave-card-head"><div className="wave-name"><strong>Expiratory valve opening</strong><span>%</span></div>
      <strong>{Math.round(percent(samples.at(-1)?.value ?? 0))}%</strong></div>
    <div className="wave-chart"><div className="y-labels"><span>100</span><span>0</span></div>
      <WaveformCursor className="chart-grid" label="Expiratory valve opening trace" unit="%" traces={[{ samples, display: percent }]}
        start={end - WAVEFORM_WINDOW_SECONDS} end={end} min={0} max={100}>
        <svg viewBox="0 0 540 110" preserveAspectRatio="none" aria-hidden="true">
          <path stroke="#ffc38e" d={pathFor(samples, percent, 0, 100, end)} />
        </svg>
      </WaveformCursor>
    </div>
  </article>;
}

const missedTriggerText = {
  'below-threshold': 'The signal stayed below the trigger threshold.',
  'too-brief': 'The signal crossed the threshold too briefly.',
  rearming: 'The signal crossed while the trigger was re-arming.',
};

function DyssynchronyFeedback({ events, breathingEvents }: {
  events: DyssynchronyState['events']; breathingEvents?: readonly BreathingEvent[];
}) {
  type FeedbackEvent = DyssynchronyState['events'][number] | { kind: 'auto-trigger'; timeSeconds: number };
  const latest = new Map<FeedbackEvent['kind'], FeedbackEvent>();
  for (const event of events) latest.set(event.kind, event);
  for (const event of breathingEvents ?? []) {
    if (event.kind === 'auto-trigger') latest.set(event.kind, { kind: event.kind, timeSeconds: event.timeSeconds });
  }
  const recent = [...latest.values()].sort((left, right) => right.timeSeconds - left.timeSeconds);
  return <section className="dyssynchrony-feedback" aria-label="Dyssynchrony feedback">
    <h3>Dyssynchrony feedback</h3>
    {recent.length === 0 ? <p>No events in the current waveform window.</p> : <ul>
      {recent.map((event) => <li key={event.kind + event.timeSeconds}>
        <time>{event.timeSeconds.toFixed(2)} s</time>
        {event.kind === 'flow-starvation' ? <><strong>Flow starvation.</strong> Peak shortfall {(event.peakShortfallLps * 60).toFixed(1)} L/min.</>
          : event.kind === 'double-trigger' ? <><strong>Double triggering.</strong> Breaths {event.firstBreath} and {event.secondBreath} shared one effort.
            {' '}{Math.round(event.retainedVolumeL * 1000)} mL remained above the first breath’s starting volume. Peak excursion {Math.round(event.maximumExcursionL * 1000)} mL.</>
            : event.kind === 'ineffective-trigger' ? <><strong>Ineffective triggering.</strong> {missedTriggerText[event.reason]}</>
              : <><strong>Auto-triggering.</strong> The ventilator started a breath without a patient effort.</>}
      </li>)}
    </ul>}
  </section>;
}
