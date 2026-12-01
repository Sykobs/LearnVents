import { describe, expect, it } from 'vitest';
import { createWaveformSeries, pushWaveformSample, WAVEFORM_WINDOW_SECONDS } from './waveformGenerator';

describe('waveform buffer', () => {
  it('retains a rolling ten-second trace in the internal units', () => {
    const series = createWaveformSeries();
    for (let index = 0; index <= 1200; index += 1) {
      const timeSeconds = index / 100;
      pushWaveformSample(series, {
        timeSeconds,
        pressureCmH2O: 5,
        flowLps: -0.1,
        lungVolumeL: 0.08,
      });
    }
    const first = series.lungVolumeL[0];
    const last = series.lungVolumeL[series.lungVolumeL.length - 1];
    expect(last.timeSeconds - first.timeSeconds).toBeLessThanOrEqual(WAVEFORM_WINDOW_SECONDS);
    expect(last.timeSeconds - first.timeSeconds).toBeCloseTo(WAVEFORM_WINDOW_SECONDS, 2);
    expect(series.flowLps.at(-1)?.value).toBe(-0.1);
  });
});
