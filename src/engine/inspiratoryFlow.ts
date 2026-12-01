import type { FlowPattern } from '../domain';

export const FLOW_PATTERNS = ['square', 'full-ramp', 'half-ramp', 'sine'] as const satisfies readonly FlowPattern[];

export const FLOW_PATTERN_LABELS: Record<FlowPattern, string> = {
  square: 'Square',
  'full-ramp': 'Full ramp',
  'half-ramp': 'Half ramp',
  sine: 'Sine',
};

export const MEAN_TO_PEAK_RATIO: Record<FlowPattern, number> = {
  square: 1,
  'full-ramp': 0.5,
  'half-ramp': 0.75,
  sine: 2 / Math.PI,
};

export function normalizedInspiratoryFlow(pattern: FlowPattern, fraction: number, riseFraction = 0): number {
  const x = Math.min(1, Math.max(0, fraction));
  if (riseFraction > 0 && pattern !== 'sine') {
    if (x < riseFraction) return x / riseFraction;
    return normalizedInspiratoryFlow(pattern, (x - riseFraction) / (1 - riseFraction));
  }
  switch (pattern) {
    case 'square': return 1;
    case 'full-ramp': return 1 - x;
    case 'half-ramp': return 1 - 0.5 * x;
    case 'sine': return x === 1 ? 0 : Math.sin(Math.PI * x);
  }
}

/** Integral of the normalized flow from the start of inspiration to fraction x. */
export function normalizedInspiredVolume(pattern: FlowPattern, fraction: number, riseFraction = 0): number {
  const x = Math.min(1, Math.max(0, fraction));
  if (riseFraction > 0 && pattern !== 'sine') {
    if (x < riseFraction) return x * x / (2 * riseFraction);
    return riseFraction / 2 + (1 - riseFraction) *
      normalizedInspiredVolume(pattern, (x - riseFraction) / (1 - riseFraction));
  }
  switch (pattern) {
    case 'square': return x;
    case 'full-ramp': return x * (1 - x / 2);
    case 'half-ramp': return x * (1 - x / 4);
    case 'sine': return 2 * Math.sin(Math.PI * x / 2) ** 2 / Math.PI;
  }
}

/** Maximize V(x)/C + R·Q(x) for the linear single-compartment model. */
export function peakPressureFraction(pattern: FlowPattern, inspiratorySeconds: number, inspiratoryRcSeconds: number, riseFraction = 0): number {
  if (riseFraction > 0 && pattern !== 'sine') {
    const coreFraction = 1 - riseFraction;
    return riseFraction + coreFraction * peakPressureFraction(pattern, inspiratorySeconds * coreFraction, inspiratoryRcSeconds);
  }
  switch (pattern) {
    case 'square': return 1;
    case 'full-ramp': return Math.max(0, 1 - inspiratoryRcSeconds / inspiratorySeconds);
    case 'half-ramp': return Math.min(1, Math.max(0, 2 - inspiratoryRcSeconds / inspiratorySeconds));
    case 'sine': return 1 - Math.atan2(Math.PI * inspiratoryRcSeconds, inspiratorySeconds) / Math.PI;
  }
}
