import { WAVEFORM_WINDOW_SECONDS } from '../engine/waveformGenerator';

export type TracePoint = { timeSeconds: number; value: number | null };
export type TraceInterpolation = 'linear' | 'zero-step' | 'step';

function usesStep(mode: TraceInterpolation, previous: number, next: number): boolean {
  return mode === 'step' ? previous !== next : mode === 'zero-step' && ((previous === 0) !== (next === 0));
}

// Evaluate the plotted trace at this time without bridging missing data.
export function traceValueAt(
  points: readonly TracePoint[],
  timeSeconds: number,
  display: (value: number) => number,
  interpolation: TraceInterpolation = 'linear',
): number | null {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].timeSeconds <= timeSeconds) low = middle + 1;
    else high = middle;
  }
  const before = points[low - 1];
  if (!before || before.value === null) return null;
  const value = display(before.value);
  if (before.timeSeconds === timeSeconds) return value;
  const after = points[low];
  if (!after || after.value === null) return null;
  if (usesStep(interpolation, before.value, after.value)) return value;
  const fraction = (timeSeconds - before.timeSeconds) / (after.timeSeconds - before.timeSeconds);
  return value + fraction * (display(after.value) - value);
}

export function formatScale(value: number): string {
  return Math.abs(value) >= 10 ? String(Math.round(value)) : value.toFixed(1);
}

function scaleStep(value: number): number {
  if (value >= 1000) return 100;
  if (value >= 100) return 10;
  if (value >= 20) return 5;
  if (value >= 5) return 1;
  if (value >= 1) return 0.5;
  return 0.1;
}

export function chartBounds(
  points: readonly TracePoint[],
  display: (value: number) => number,
  min: number,
  initialMax: number,
  tightVolumeScale = false,
) {
  if (points.length === 0) return { min, max: initialMax };
  const peak = points.reduce((highest, point) => point.value === null ? highest : Math.max(highest, display(point.value)), 0);
  const trough = points.reduce((lowest, point) => point.value === null ? lowest : Math.min(lowest, display(point.value)), 0);
  if (tightVolumeScale) {
    const tightMin = Math.min(min, Math.floor(trough / 100) * 100);
    const max = peak > 0 ? (Math.floor(peak / 100) + 1) * 100 : trough >= 0 ? initialMax : 0;
    return { min: tightMin, max: Math.max(tightMin + 100, max) };
  }
  const paddedTrough = trough * 1.12;
  const lowerStep = scaleStep(-paddedTrough);
  const paddedPeak = peak * 1.12;
  const step = scaleStep(paddedPeak);
  const dynamicMax = Math.ceil(paddedPeak / step) * step;
  return { min: Math.min(min, Math.floor(paddedTrough / lowerStep) * lowerStep), max: Math.max(initialMax, dynamicMax) };
}

export function pathFor(
  points: readonly TracePoint[],
  display: (value: number) => number,
  min: number,
  max: number,
  windowEndSeconds: number,
  interpolation: TraceInterpolation = 'linear',
  windowSeconds = WAVEFORM_WINDOW_SECONDS,
): string {
  if (points.length === 0) return '';
  const windowStartSeconds = windowEndSeconds - windowSeconds;
  const valueSpan = Math.max(0.01, max - min);
  return points.map((point, index) => {
    if (point.value === null) return '';
    const x = ((point.timeSeconds - windowStartSeconds) / windowSeconds) * 540;
    const y = 110 - ((display(point.value) - min) / valueSpan) * 110;
    const previous = points[index - 1]?.value;
    const hasPrevious = previous !== undefined && previous !== null;
    const transition = hasPrevious && usesStep(interpolation, previous, point.value);
    const previousY = transition ? 110 - ((display(previous) - min) / valueSpan) * 110 : 0;
    const step = transition ? `L ${x.toFixed(2)} ${previousY.toFixed(2)} ` : '';
    return `${step}${hasPrevious ? 'L' : 'M'} ${x.toFixed(2)} ${y.toFixed(2)}`;
  }).join(' ');
}
