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

export function pushWaveformSample(series: WaveformSeries, sample: WaveformSample): void {
  series.pressureCmH2O.push({ timeSeconds: sample.timeSeconds, value: sample.pressureCmH2O });
  series.flowLps.push({ timeSeconds: sample.timeSeconds, value: sample.flowLps });
  series.lungVolumeL.push({ timeSeconds: sample.timeSeconds, value: sample.lungVolumeL });
  if (sample.capnographyMmHg !== undefined) {
    series.capnographyMmHg.push({ timeSeconds: sample.timeSeconds, value: sample.capnographyMmHg });
  }
  trimSeries(series, sample.timeSeconds - WAVEFORM_WINDOW_SECONDS);
}

export function cloneWaveformSeries(series: WaveformSeries): WaveformSeries {
  return {
    pressureCmH2O: clonePoints(series.pressureCmH2O),
    flowLps: clonePoints(series.flowLps),
    lungVolumeL: clonePoints(series.lungVolumeL),
    capnographyMmHg: clonePoints(series.capnographyMmHg),
  };
}

function clonePoints<T extends { timeSeconds: number; value: number | null }>(points: T[]): T[] {
  return points.map((point) => ({ ...point }));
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
