import type { MeasurementHistoryEntry, PressureBreakdownSample, RegionalMechanicsState } from '../domain';
import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';
import { regionalColor } from './RegionalMechanicsPanel';
import { chartBounds, formatScale, pathFor, type TracePoint } from './waveformChart';
import { WaveformCursor } from './WaveformCursor';

export interface PressureTrack {
  label: string;
  color: string;
  samples: readonly TracePoint[];
  dash?: string;
  step?: boolean;
}

export interface PressureBreakdownOptions {
  checked: boolean;
  onChange: (checked: boolean) => void;
  regions: readonly Pick<RegionalMechanicsState, 'id' | 'name' | 'aeration'>[];
  samples: readonly PressureBreakdownSample[];
  measurements: readonly MeasurementHistoryEntry[];
}

const asPressure = (value: number) => value;
const airwayColor = 'var(--pressure-color)';
const peepColor = '#b7c8da';
const trachealColor = '#85d5ff';
const isolatedDash = '3 4';

function trace(samples: readonly PressureBreakdownSample[], read: (sample: PressureBreakdownSample) => number | null): TracePoint[] {
  return samples.map((sample) => ({ timeSeconds: sample.timeSeconds, value: read(sample) }));
}

export function pressureOverview({ samples, regions }: PressureBreakdownOptions, selected: number) {
  const tracks: PressureTrack[] = [{
    label: 'Set PEEP', color: peepColor, dash: '5 5', step: true, samples: trace(samples, (s) => s.setPeepCmH2O),
  }];
  if (selected >= 0) tracks.push({
    label: 'Tracheal pressure', color: trachealColor, dash: '8 3', samples: trace(samples, (s) => s.trachealPressureCmH2O),
  });
  regions.forEach((region, i) => {
    if (selected >= 0 && selected !== i) return;
    const isolated = samples.some((s) => s.regions[i].isolated);
    const color = regionalColor(i);
    tracks.push({
      label: `${region.name} alveolar`, color,
      samples: trace(samples, (s) => isolated && s.regions[i].isolated ? null : s.regions[i].alveolarPressureCmH2O),
    });
    if (isolated) tracks.push({
      label: `${region.name} alveolar · isolated`, color, dash: isolatedDash,
      samples: trace(samples, (s) => s.regions[i].isolated ? s.regions[i].alveolarPressureCmH2O : null),
    });
  });
  return tracks;
}

export function PressureLegend({ tracks, proximal }: { tracks: readonly PressureTrack[]; proximal?: number | null }) {
  const entries: readonly PressureTrack[] = proximal === undefined ? tracks : [
    { label: 'Proximal airway (Paw)', color: airwayColor, samples: [{ timeSeconds: 0, value: proximal }] },
    ...tracks,
  ];
  return (
    <ul className="pressure-legend" aria-label="Pressure traces in centimetres of water">
      {entries.map(({ label, color, dash, samples }) => {
        const current = samples.at(-1)?.value;
        return (
          <li key={label}>
            <svg viewBox="0 0 24 6" aria-hidden="true"><line x2="24" y1="3" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash} /></svg>
            <span>{label}</span>
            {current != null ? <strong>{current.toFixed(1)}</strong> : null}
          </li>
        );
      })}
    </ul>
  );
}

export function PressureTrackPath({ track, min, max, end }: { track: PressureTrack; min: number; max: number; end: number }) {
  return <path className="pressure-track" stroke={track.color} strokeDasharray={track.dash}
    d={pathFor(track.samples, asPressure, min, max, end, track.step ? 'step' : 'linear')} />;
}

export function pressureHoldMarkers(measurements: readonly MeasurementHistoryEntry[], end: number) {
  return measurements.flatMap(({ metric, record }) => {
    const label = metric === 'plateauPressureCmH2O' ? 'Plateau pressure' : metric === 'totalPeepCmH2O' ? 'Total PEEP' : null;
    if (!label || record.timestampSeconds < end - WAVEFORM_WINDOW_SECONDS || record.timestampSeconds > end) return [];
    return [{ ...record, label, key: `${metric}-${record.timestampSeconds}`,
      position: 100 * (1 - (end - record.timestampSeconds) / WAVEFORM_WINDOW_SECONDS) }];
  });
}

type PressureHoldMarker = ReturnType<typeof pressureHoldMarkers>[number];

export function PressureHoldLabels({ markers }: { markers: readonly PressureHoldMarker[] }) {
  if (!markers.length) return null;
  return (
    <ul className="pressure-hold-labels" aria-label="Hold measurements in view">
      {markers.map(({ key, label, value, timestampSeconds, incompleteEquilibration }) => (
        <li key={key} className={incompleteEquilibration ? 'hold-reading-incomplete' : undefined}>
          <span className="pressure-hold-symbol" aria-hidden="true" />
          <span><strong>{label} {value.toFixed(1)} cmH₂O</strong> · {timestampSeconds.toFixed(2)} s
            {incompleteEquilibration ? ' · Incomplete equilibration' : ''}</span>
        </li>
      ))}
    </ul>
  );
}

export function PressureComponents({ breakdown, index, end }: { breakdown: PressureBreakdownOptions; index: number; end: number }) {
  const { regions, samples } = breakdown;
  if (index < 0) return null;
  const region = regions[index];
  const current = samples.at(-1);
  const selected = current?.regions[index];
  const partitioned = selected?.pleuralPressureCmH2O !== undefined || Boolean(region.aeration?.chestWallComplianceLPerCmH2O);
  const tracks: PressureTrack[] = [];
  if (!samples.length || samples.some((s) => s.ettState === 'patent')) tracks.push({
    label: 'ETT pressure drop', color: '#a8ddf7',
    samples: trace(samples, (s) => s.ettState === 'patent' && s.trachealPressureCmH2O !== null
      ? s.proximalPressureCmH2O - s.trachealPressureCmH2O : null),
  });
  const airwayGradient = (s: PressureBreakdownSample) => s.trachealPressureCmH2O === null ? null
    : s.trachealPressureCmH2O - s.regions[index].alveolarPressureCmH2O;
  if (!samples.length || samples.some((s) => !s.regions[index].isolated)) tracks.push({
    label: 'Regional airway drop', color: '#f0ba83', dash: '6 3',
    samples: trace(samples, (s) => !s.regions[index].isolated ? airwayGradient(s) : null),
  });
  if (samples.some((s) => s.regions[index].isolated)) tracks.push({
    label: 'Pressure difference across isolated airway', color: '#ff9ca7', dash: isolatedDash,
    samples: trace(samples, (s) => s.regions[index].isolated ? airwayGradient(s) : null),
  });
  if (partitioned) tracks.push({
    label: 'Pleural pressure', color: '#c5a9fb',
    samples: trace(samples, (s) => s.regions[index].pleuralPressureCmH2O ?? null),
  });
  tracks.push({
    label: partitioned ? 'Elastic lung recoil' : 'Elastic respiratory recoil', color: '#93e4ac',
    samples: trace(samples, (s) => s.regions[index].elasticRecoilCmH2O),
  }, {
    label: 'Viscoelastic tissue stress', color: '#ef9ed4', dash: '2 4',
    samples: trace(samples, (s) => s.regions[index].tissueStressCmH2O),
  });
  if (partitioned) tracks.push({
    label: 'Transpulmonary pressure', color: '#f6e4a5', dash: '9 4 2 4',
    samples: trace(samples, (s) => {
      const { alveolarPressureCmH2O, pleuralPressureCmH2O } = s.regions[index];
      return pleuralPressureCmH2O === undefined ? null : alveolarPressureCmH2O - pleuralPressureCmH2O;
    }),
  });
  const { min, max } = chartBounds(tracks.flatMap((track) => track.samples), asPressure, 0, 10);
  const zero = 100 * max / (max - min);
  return (
    <section className="pressure-components" aria-label={`Pressure components for ${region.name}`}>
      <div className="pressure-components-heading">
        <h3>{region.name} pressure components <small>cmH₂O</small></h3>
        {selected?.isolated || (!current && region.aeration?.airwayClosed) ? <span className="pressure-isolated">Airway isolated</span> : null}
        {current?.ettState === 'disconnected' ? <span className="pressure-isolated">Circuit disconnected</span> : null}
        {current?.ettState === 'occluded' ? <span className="pressure-isolated">ETT occluded</span> : null}
      </div>
      <PressureLegend tracks={tracks} />
      {samples.length ? (
        <div className="wave-chart">
          <div className="y-labels"><span>{formatScale(max)}</span>
            {min < 0 ? <span className="zero-label" style={{ top: `${zero}%` }}>0</span> : null}
            <span>{formatScale(min)}</span>
          </div>
          <WaveformCursor key={region.id} className="chart-grid" label={region.name + ' pressure components'}
            unit="cmH₂O" start={end - WAVEFORM_WINDOW_SECONDS} end={end} min={min} max={max}
            traces={tracks.map(({ label, samples, step }) => ({ label, samples, interpolation: step ? 'step' : 'linear' }))}>
            {min < 0 ? <div className="zero-baseline" style={{ top: `${zero}%` }} /> : null}
            <svg viewBox="0 0 540 110" preserveAspectRatio="none" aria-hidden="true">
              {tracks.map((track) => <PressureTrackPath key={track.label} track={track} min={min} max={max} end={end} />)}
            </svg>
          </WaveformCursor>
        </div>
      ) : null}
      <p className="pressure-explanation">For a connected, patent path, Paw is the sum of the ETT drop, regional airway drop
        {partitioned ? ', pleural pressure, elastic lung recoil and tissue stress. Transpulmonary pressure is recoil plus tissue stress.' :
          ', elastic recoil and tissue stress.'}
      </p>
      {selected?.isolated ? <p className="pressure-explanation">The isolated region retains alveolar pressure at zero regional flow.</p> : null}
    </section>
  );
}
