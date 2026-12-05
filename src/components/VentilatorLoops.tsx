import { useMemo, useState } from 'react';
import type { LungCompartment, VentilatorLoopBreath, VentilatorLoopHistory, VentilatorLoopSample } from '../domain';
import { displayLoopVolume } from '../engine/ventilatorLoopRecorder';
import { regionalColor } from './RegionalMechanicsPanel';

const chart = { left: 68, right: 558, top: 17, bottom: 202 };
const ticks = [0, 0.25, 0.5, 0.75, 1];
const axisColor = 'var(--muted, #a9b9cb)';
const gridColor = 'var(--line, #334558)';

type Metric = 'flow' | 'pressure';
type Point = { sequence: number; phase: VentilatorLoopSample['phase']; volume: number; flow: number; pressure: number };
type PlotLayer = { id: string; points: Point[]; color: string; dash?: string };
type Axis = { min: number; max: number; label: string };

function pointsFor(breath: VentilatorLoopBreath, absolute: boolean, region?: number, transpulmonary = false): Point[] {
  const samples = breath.entry ? [breath.entry, ...breath.samples] : breath.samples;
  return samples.flatMap((sample) => {
    const position = region === undefined ? sample : sample.regions[region];
    if (!position) return [];
    const pressure = transpulmonary && region !== undefined
      ? sample.regions[region].transpulmonaryPressureCmH2O : position.pressureCmH2O;
    if (pressure === undefined) return [];
    return [{
      sequence: sample.sequence, phase: sample.phase,
      volume: 1000 * (region === undefined && !absolute && sample.sensorVolumeL !== undefined
        ? sample.sensorVolumeL : displayLoopVolume(position, breath.startVolumeL, absolute)),
      flow: 60 * (region === undefined && absolute ? sample.lungFlowLps ?? position.flowLps : position.flowLps),
      pressure,
    }];
  });
}

function axesFor(current: VentilatorLoopBreath | null, previous: VentilatorLoopBreath | null, history: PlotLayer[], absolute: boolean, regional: boolean) {
  let minVolume = 0;
  let maxVolume = 200;
  let minFlow = -20;
  let maxFlow = 20;
  let minPressure = 0;
  let maxPressure = 30;
  if (current) {
    const start = absolute ? 1000 * current.startVolumeL : 0;
    const tidal = 1000 * current.tidalVolumeL;
    const passive = 1000 * (current.equilibriumVolumeL - (absolute ? 0 : current.startVolumeL));
    const settled = previous && Math.abs(previous.startVolumeL - current.startVolumeL) < 0.01 &&
      previous.tidalVolumeL === current.tidalVolumeL && previous.equilibriumVolumeL === current.equilibriumVolumeL;
    minVolume = regional ? 0 : Math.min(start, settled ? Math.max(passive, start - 0.15 * tidal) : passive);
    maxVolume = Math.max(minVolume + 200, start + tidal * 1.05);
    minFlow = -Math.max(20, current.peakFlowLps * 60 * 0.75);
    maxFlow = Math.max(20, current.peakFlowLps * 60);
    maxPressure = Math.max(30, current.pressureScaleHintCmH2O);
  }
  for (const layer of history) {
    for (const point of layer.points) {
      minVolume = Math.min(minVolume, point.volume);
      maxVolume = Math.max(maxVolume, point.volume);
      minFlow = Math.min(minFlow, point.flow);
      maxFlow = Math.max(maxFlow, point.flow);
      minPressure = Math.min(minPressure, point.pressure);
      maxPressure = Math.max(maxPressure, point.pressure);
    }
  }
  return {
    volume: {
      min: Math.floor(minVolume / 50) * 50, max: Math.ceil(maxVolume / 50) * 50,
      label: absolute ? 'Distending volume (mL)' : 'Volume from breath start (mL)',
    },
    flow: { min: Math.floor(minFlow / 10) * 10, max: Math.ceil(maxFlow / 10) * 10, label: 'Flow (L/min)' },
    pressure: {
      min: Math.floor(minPressure / 10) * 10, max: Math.ceil(maxPressure / 10) * 10,
      label: regional ? 'Airway or alveolar pressure (cmH₂O)' : 'Airway pressure (cmH₂O)',
    },
  };
}

function tracePath(points: Point[], x: (p: Point) => number, y: (p: Point) => number): string {
  return points.map((point, index) =>
    `${points[index - 1]?.sequence === point.sequence - 1 ? 'L' : 'M'} ${x(point).toFixed(2)} ${y(point).toFixed(2)}`).join(' ');
}

function directionArrow(points: Point[], phase: 'inspiration' | 'expiration', x: (p: Point) => number, y: (p: Point) => number) {
  const segment = points.filter((p) => p.phase === phase);
  const middle = Math.floor(segment.length / 2);
  // Use a contiguous span so slowly moving traces can still show direction.
  let anchor = segment[0];
  let best: { from: Point; to: Point; score: number } | undefined;
  for (let i = 1; i < segment.length; i++) {
    const to = segment[i];
    if (to.sequence !== segment[i - 1].sequence + 1) {
      anchor = to;
      continue;
    }
    if (Math.hypot(x(to) - x(anchor), y(to) - y(anchor)) < 2) continue;
    const score = Math.abs(i - middle);
    if (!best || score < best.score) best = { from: anchor, to, score };
    anchor = to;
  }
  if (!best) return null;
  const { from, to } = best;
  const rotation = Math.atan2(y(to) - y(from), x(to) - x(from)) * 180 / Math.PI;
  return (
    <path d="M 5 0 L -4 -3.5 L -4 3.5 Z" fill={phase === 'inspiration' ? '#adf8e3' : '#ffc88f'}
      stroke="#142031" strokeWidth="0.8" transform={`translate(${x(to)} ${y(to)}) rotate(${rotation})`}>
      <title>{phase === 'inspiration' ? 'Inspiration' : 'Expiration'}</title>
    </path>
  );
}

function LoopChart({ metric, axes, current, layers, traceColor, title, chartId = metric }: {
  metric: Metric; axes: ReturnType<typeof axesFor>; current: Point[]; layers: PlotLayer[]; traceColor: string; title: string; chartId?: string;
}) {
  const isFlow = metric === 'flow';
  const horizontal: Axis = isFlow ? axes.volume : axes.pressure;
  const vertical: Axis = isFlow ? axes.flow : axes.volume;
  const scaleX = (value: number) => chart.left + (value - horizontal.min) / (horizontal.max - horizontal.min) * (chart.right - chart.left);
  const scaleY = (value: number) => chart.bottom - (value - vertical.min) / (vertical.max - vertical.min) * (chart.bottom - chart.top);
  const x = (point: Point) => scaleX(isFlow ? point.volume : point.pressure);
  const y = (point: Point) => scaleY(isFlow ? point.flow : point.volume);
  const outside = (point: Point) => x(point) < chart.left - 0.01 || x(point) > chart.right + 0.01 ||
    y(point) < chart.top - 0.01 || y(point) > chart.bottom + 0.01;
  const boundsExceeded = current.some(outside) || layers.some(({ points }) => points.some(outside));
  const latest = current.at(-1);
  const clipId = `${chartId}-loop-bounds`;
  const id = `${chartId}-volume-title`;

  return (
    <section className="measurements-panel loop-panel" aria-labelledby={id}>
      <div className="section-heading"><h2 id={id}>{title}</h2></div>
      {latest || layers.some((layer) => layer.points.length) ? (
        <svg className="ventilator-loop-chart" viewBox="0 0 580 246" width="100%" fill={axisColor}
          fontFamily="monospace" fontSize="14" role="img" aria-label={`${title}. ${vertical.label} versus ${horizontal.label}.`}>
          <defs><clipPath id={clipId}><rect x={chart.left} y={chart.top} width={chart.right - chart.left} height={chart.bottom - chart.top} /></clipPath></defs>
          {ticks.map((tick) => {
            const h = horizontal.min + tick * (horizontal.max - horizontal.min);
            const v = vertical.min + tick * (vertical.max - vertical.min);
            return (
              <g key={tick}>
                <line x1={scaleX(h)} x2={scaleX(h)} y1={chart.top} y2={chart.bottom} stroke={gridColor} />
                <line x1={chart.left} x2={chart.right} y1={scaleY(v)} y2={scaleY(v)} stroke={gridColor} />
                <text x={scaleX(h)} y={chart.bottom + 17} textAnchor="middle">{Math.round(h)}</text>
                {!isFlow || Math.abs(scaleY(v) - scaleY(0)) > 10
                  ? <text x={chart.left - 8} y={scaleY(v) + 4} textAnchor="end">{Math.round(v)}</text> : null}
              </g>
            );
          })}
          {isFlow ? (
            <>
              <line className="loop-zero" x1={chart.left} x2={chart.right} y1={scaleY(0)} y2={scaleY(0)} stroke={axisColor} strokeDasharray="4 4" />
              <text x={chart.left - 8} y={scaleY(0) + 4} textAnchor="end">0</text>
            </>
          ) : null}
          <text x={(chart.left + chart.right) / 2} y="240" textAnchor="middle">{horizontal.label}</text>
          <text x="15" y="108" transform="rotate(-90 15 108)" textAnchor="middle">{vertical.label}</text>
          <g clipPath={`url(#${clipId})`}>
            {layers.map((layer) => (
              <path key={layer.id} className="loop-overlay" d={tracePath(layer.points, x, y)} fill="none"
                stroke={layer.color} strokeDasharray={layer.dash} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            ))}
            <path className="loop-trace" d={tracePath(current, x, y)} fill="none" stroke={traceColor} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
            {directionArrow(current, 'inspiration', x, y)}
            {directionArrow(current, 'expiration', x, y)}
            {latest ? <circle className="loop-cursor" cx={x(latest)} cy={y(latest)} r="3.5" fill={traceColor} stroke="#172333" strokeWidth="1.5" /> : null}
          </g>
        </svg>
      ) : <p className="loop-empty">Start the simulation to draw the loop.</p>}
      {boundsExceeded ? <p className="loop-scale-note">Part of a trace is outside this breath’s fixed scale.</p> : null}
    </section>
  );
}

import { useTour } from './tourContext';

export function VentilatorLoops({ history, compartments, onFreeze, onClear }: {
  history: VentilatorLoopHistory; compartments: readonly LungCompartment[]; onFreeze: () => void; onClear: () => void;
}) {
  const tour = useTour();
  const [absolute, setAbsolute] = useState(false);
  const [showPrevious, setShowPrevious] = useState(false);
  const [showRegions, setShowRegions] = useState(false);
  const regional = absolute && showRegions;
  const { current, previous, reference } = history;
  const previousPoints = useMemo(() => previous ? pointsFor(previous, absolute) : [], [absolute, previous]);
  const referencePoints = useMemo(() => reference ? pointsFor(reference, absolute) : [], [absolute, reference]);
  const scaleHistory: PlotLayer[] = [
    { id: 'previous-scale', points: previousPoints, color: '' },
    { id: 'reference-scale', points: referencePoints, color: '' },
  ];
  const regionHistory: PlotLayer[] = useMemo(() => regional ? [previous, reference].flatMap((breath) =>
    breath ? compartments.map((region, i) => ({ id: region.id, points: pointsFor(breath, true, i), color: '' })) : [])
    : [], [compartments, previous, reference, regional]);
  const axes = axesFor(current, previous, scaleHistory, absolute, false);
  const currentPoints = current ? pointsFor(current, absolute) : [];
  const overlays: PlotLayer[] = [];
  if (showPrevious && previous && previous.breathNumber !== reference?.breathNumber) {
    overlays.push({ id: 'previous', points: previousPoints, color: '#92a9c0', dash: '4 4' });
  }
  if (reference) overlays.push({ id: 'reference', points: referencePoints, color: '#f3f6fb', dash: '8 4' });
  const regionalLayers = regional && current ? compartments.map((region, i) => ({
    id: region.id, points: pointsFor(current, true, i), color: regionalColor(i), dash: '3 3',
  })) : [];
  const regionalAxes = regional ? axesFor(current, previous, [...scaleHistory, ...regionHistory], true, true) : axes;
  const alveolarAxes = { ...regionalAxes, pressure: { ...regionalAxes.pressure, label: 'Alveolar pressure (cmH₂O)' } };
  const transpulmonaryLayers = regional && current ? compartments.map((region, i) => ({
    id: region.id, points: pointsFor(current, true, i, true), color: regionalColor(i),
  })).filter(({ points }) => points.length) : [];
  const transpulmonaryAxes = axesFor(null, null, transpulmonaryLayers, true, true);
  transpulmonaryAxes.pressure.label = 'Transpulmonary pressure (cmH₂O)';

  return (
    <section className="ventilator-loop-section" aria-label="Ventilator loops">
      <div className="loop-controls">
        <label>Loop volume reference
          <select value={absolute ? 'absolute' : 'relative'} onChange={(event) => setAbsolute(event.currentTarget.value === 'absolute')}>
            <option value="relative">Clinical · breath-relative</option>
            <option value="absolute">Educational · absolute</option>
          </select>
        </label>
        <label className="regional-toggle"><input type="checkbox" checked={showPrevious} onChange={(event) => setShowPrevious(event.currentTarget.checked)} /> Show previous breath</label>
        {absolute ? <label className="regional-toggle"><input type="checkbox" checked={showRegions} onChange={(event) => { setShowRegions(event.currentTarget.checked); if (event.currentTarget.checked) tour?.report('loop-regions'); }} /> Show regional loop overlays</label> : null}
        <button className="button button-secondary" type="button" disabled={!previous} onClick={onFreeze}>Freeze reference loop</button>
        <button className="button button-secondary" type="button" disabled={!reference} onClick={onClear}>Clear reference loop</button>
      </div>
      <div className="loop-legend">
        {current ? <span>Current breath {current.breathNumber}</span> : null}
        {showPrevious && previous ? <span className="loop-legend-previous">Previous breath {previous.breathNumber}</span> : null}
        {reference ? <span className="loop-legend-reference">Frozen breath {reference.breathNumber}</span> : null}
        <span className="loop-legend-inspiration">Inspiration</span>
        <span className="loop-legend-expiration">Expiration</span>
        {regional ? compartments.map((region, i) => <span key={region.id} style={{ color: regionalColor(i) }}>{region.name}</span>) : null}
      </div>
      <div className="ventilator-loops">
        <LoopChart metric="flow" title="Flow–volume loop" traceColor="var(--flow-color, #e65ad9)" axes={regionalAxes} current={currentPoints} layers={[...overlays, ...regionalLayers]} />
        <LoopChart metric="pressure" title="Pressure–volume loop" traceColor="var(--pressure-color, #f2c94c)" axes={axes} current={currentPoints} layers={overlays} />
      </div>
      {regional ? <LoopChart metric="pressure" chartId="alveolar" title="Regional alveolar pressure–volume loops"
        traceColor="var(--pressure-color, #f2c94c)" axes={alveolarAxes} current={[]} layers={regionalLayers} /> : null}
      {transpulmonaryLayers.length ? <LoopChart metric="pressure" chartId="transpulmonary" title="Regional transpulmonary pressure–volume loops"
        traceColor="var(--pressure-color, #f2c94c)" axes={transpulmonaryAxes} current={[]} layers={transpulmonaryLayers} /> : null}
      <p className="regional-note">{absolute ? 'Volume is relative to the fixed zero-pressure reference.' : 'Volume is relative to the start of each breath.'} The dot marks the latest patient-side sample.</p>
    </section>
  );
}
