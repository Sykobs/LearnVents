import type { WaveformSeries } from '../domain';

export const SIMULATION_SAMPLE_RATE_HZ = 100;
export const SIMULATION_SAMPLE_INTERVAL_SECONDS = 1 / SIMULATION_SAMPLE_RATE_HZ;
export const WAVEFORM_WINDOW_SECONDS = 10;

export interface WaveformSample {
  timeSeconds: number;
  pressureCmH2O: number;
  flowLps: number;
  lungVolumeL: number;
  capnographyMmHg?: number | null;
}

export function createWaveformSeries(): WaveformSeries {
  return { pressureCmH2O: [], flowLps: [], lungVolumeL: [], capnographyMmHg: [] };
}

export function pushWaveformSample(series: WaveformSeries, sample: WaveformSample, windowSeconds = WAVEFORM_WINDOW_SECONDS): void {
  series.pressureCmH2O.push({ timeSeconds: sample.timeSeconds, value: sample.pressureCmH2O });
  series.flowLps.push({ timeSeconds: sample.timeSeconds, value: sample.flowLps });
  series.lungVolumeL.push({ timeSeconds: sample.timeSeconds, value: sample.lungVolumeL });
  if (sample.capnographyMmHg !== undefined) {
    series.capnographyMmHg.push({ timeSeconds: sample.timeSeconds, value: sample.capnographyMmHg });
  }
  trimSeries(series, sample.timeSeconds - windowSeconds);
}

export function cloneWaveformSeries(series: WaveformSeries, start = -Infinity, end = Infinity): WaveformSeries {
  return {
    pressureCmH2O: clonePoints(series.pressureCmH2O, start, end),
    flowLps: clonePoints(series.flowLps, start, end),
    lungVolumeL: clonePoints(series.lungVolumeL, start, end),
    capnographyMmHg: clonePoints(series.capnographyMmHg, start, end),
  };
}

function clonePoints<T extends { timeSeconds: number; value: number | null }>(points: T[], start: number, end: number): T[] {
  const result: T[] = [];
  for (let index = points.length - 1; index >= 0 && points[index].timeSeconds >= start; index--) {
    if (points[index].timeSeconds <= end) result.push({ ...points[index] });
  }
  return result.reverse();
}

function trimSeries(series: WaveformSeries, oldestTimeSeconds: number): void {
  for (const points of Object.values(series)) {
    let removeCount = 0;
    while (removeCount < points.length - 1 && points[removeCount].timeSeconds < oldestTimeSeconds) {
      removeCount += 1;
    }
    if (removeCount > 0) points.splice(0, removeCount);
  }
}
